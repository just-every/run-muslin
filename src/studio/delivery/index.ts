import { Authorization, DeliveryError } from "./authority.ts"
import { ExternalDelivery } from "./external.ts"
import { HttpDeliveryTransport } from "./http.ts"
import { encodeManifest, manifestName, projectManifest, verifiedFile, verifiedManifest } from "./manifest.ts"
import { checkPair } from "./replacement.ts"
import { DeliverySession, noRemovalAction } from "./state.ts"
import type {
  DeliveryAction, DeliveryAuthority, DeliveryLedger, DeliveryManifest, DeliveryManifestInput,
  DeliveryPersistence, DeliveryRecord, HttpDeliveryOptions,
} from "./types.ts"
import { isId, sha256 } from "./validation.ts"

export { DeliveryError } from "./authority.ts"
export type { DeliveryErrorCode } from "./authority.ts"
export type * from "./types.ts"

export interface DeliveryServiceOptions extends HttpDeliveryOptions {
  /** The authenticated, server-selected actor. */
  readonly actorId: string
  readonly authority: DeliveryAuthority
  readonly persistence: DeliveryPersistence
}

export interface PrepareDelivery {
  readonly manifest: DeliveryManifestInput
  /** Private recipient reference, including for a file-only delivery. */
  readonly recipientId: string
}

export class DeliveryService {
  private readonly actorId: string
  private readonly persistence: DeliveryPersistence
  private readonly authority: Authorization
  private readonly transport: HttpDeliveryTransport

  constructor(options: DeliveryServiceOptions) {
    if (!isId(options.actorId)) throw new DeliveryError("forbidden")
    this.actorId = options.actorId
    this.persistence = options.persistence
    this.authority = new Authorization(options.authority, options.actorId)
    this.transport = new HttpDeliveryTransport(options)
  }

  private async run<T>(action: DeliveryAction, id: string, work: (ledger: DeliveryLedger) => Promise<T>): Promise<T> {
    if (!isId(id)) throw new DeliveryError("invalid_packet")
    await this.authority.requireAccess(action, id)
    try {
      return await this.persistence.withDelivery(id, async (ledger) => {
        await this.authority.requireAccess(action, id)
        return work(ledger)
      })
    } catch (error) {
      if (error instanceof DeliveryError) throw error
      throw new DeliveryError("persistence_unavailable")
    }
  }

  async prepare(input: PrepareDelivery): Promise<DeliveryRecord> {
    const { manifest: candidate, recipientId } = input
    // Snapshot the recipient projection before waiting on injected integrations.
    let manifest: DeliveryManifest
    let digest: string
    try {
      if (!isId(recipientId)) throw new DeliveryError("invalid_packet")
      manifest = projectManifest(candidate)
      digest = await sha256(encodeManifest(manifest))
    } catch {
      throw new DeliveryError("invalid_packet")
    }

    return this.run("prepare", manifest.deliveryId, async (ledger) => {
      const previous = await ledger.load()
      if (previous && previous.manifest.deliveryId !== manifest.deliveryId) throw new DeliveryError("conflict")
      if (previous && (previous.manifestSha256 !== digest || previous.recipientId !== recipientId)) {
        throw new DeliveryError("conflict")
      }
      if (previous?.removal) throw new DeliveryError("removal_started")

      const destination = manifest.destination.kind === "http" ? this.transport.destination(manifest.destination.id) : null
      if (manifest.destination.kind === "http" && !destination) throw new DeliveryError("destination_unavailable")
      if (previous?.destination && (previous.destination.baseUrl !== destination?.baseUrl ||
          previous.destination.controllerId !== destination.controllerId || previous.destination.mode !== destination.mode)) {
        throw new DeliveryError("destination_unavailable")
      }

      const decision = await this.authority.content("prepare", {
        manifest, recipientId, destination, preparedPermission: previous?.permission ?? null, removal: null,
      })
      if ("issue" in decision) throw new DeliveryError(decision.issue)
      if (previous) return previous

      const record: DeliveryRecord = {
        manifest, manifestSha256: digest, recipientId, destination, permission: decision.permission,
        preparedAt: Date.now(), handoff: { status: "prepared", receipt: null }, removal: null,
        exportedAt: null, issue: null,
      }
      await this.withPredecessor(record, () => ledger.save(record, {
        action: "prepare", actorId: this.actorId, at: record.preparedAt,
        issue: record.issue, handoff: record.handoff, removal: record.removal,
      }))
      return record
    })
  }

  private async withPredecessor(record: DeliveryRecord, work: () => Promise<void>) {
    const id = record.manifest.predecessor?.deliveryId
    if (!id) return work()
    await this.run("readback", id, async (ledger) => {
      const { record: old } = await this.session(ledger, id)
      checkPair(old, record)
      if (old.removal || old.issue) throw new DeliveryError("predecessor_mismatch")
      await work()
    })
  }

  private async session(ledger: DeliveryLedger, id: string): Promise<DeliverySession> {
    const record = await ledger.load()
    if (!record) throw new DeliveryError("not_found")
    if (record.manifest.deliveryId !== id) throw new DeliveryError("conflict")
    return new DeliverySession(ledger, this.actorId, record)
  }

  async download(id: string, name: string): Promise<Response> {
    return this.run("download", id, async (ledger) => {
      const session = await this.session(ledger, id)
      if (session.record.removal) throw new DeliveryError("removal_started")
      const before = await this.authority.content("download", session.subject)
      if ("issue" in before) throw new DeliveryError(before.issue)
      const file = session.record.manifest.files.find((file) => file.name === name)
      if (!file && name !== manifestName) throw new DeliveryError("file_unavailable")

      let bytes: Uint8Array<ArrayBuffer>
      try {
        const manifest = await verifiedManifest(session.record)
        bytes = file ? await verifiedFile(this.persistence, session.record, file) : manifest
      } catch {
        await session.write("download", { issue: "invalid_packet" }, name)
        throw new DeliveryError("invalid_packet")
      }
      const previous = session.record.exportedAt
      await session.write("download", { issue: "in_flight" }, name)
      const after = await this.authority.content("download", session.subject)
      if ("issue" in after) {
        await session.write("download", { issue: after.issue }, name)
        throw new DeliveryError(after.issue)
      }
      await session.write("download", { exportedAt: Date.now(), issue: null }, name)
      const release = await this.authority.content("download", session.subject)
      if ("issue" in release) {
        await session.write("download", { exportedAt: previous, issue: release.issue }, name)
        throw new DeliveryError(release.issue)
      }
      return new Response(bytes, {
        headers: {
          "cache-control": "private, no-store",
          "content-disposition": `attachment; filename="${name}"`,
          "content-type": file?.type ?? "application/json",
          "x-content-type-options": "nosniff",
        },
      })
    })
  }

  private async external(action: "send" | "readback" | "remove", id: string, replacementId?: string): Promise<DeliveryRecord> {
    return this.run(action, id, async (ledger) => {
      const session = await this.session(ledger, id)
      const { removal, handoff } = session.record
      const chosen = removal?.replacement?.deliveryId
      if (replacementId !== undefined && (!isId(replacementId) || replacementId === id ||
          (removal ? replacementId !== chosen : session.record.issue))) {
        throw new DeliveryError("predecessor_mismatch")
      }
      const next = replacementId ?? chosen
      const delivery = new ExternalDelivery(session, this.authority, this.transport, this.persistence)
      // Hold the replacement's own lock through the removal write, including
      // recovery of an interrupted request. A confirmed tombstone needs no work.
      if (next && !noRemovalAction(removal) && removal?.status !== "requested") {
        await this.run("readback", next, async (ledger) => {
          const replacement = await this.session(ledger, next)
          checkPair(session.record, replacement.record)
          await delivery.remove(new ExternalDelivery(replacement, this.authority, this.transport, this.persistence))
        })
      } else if (action === "send" && !removal && handoff.status !== "placed") {
        await this.withPredecessor(session.record, () => delivery.send())
      } else if (action === "send") {
        await delivery.send()
      } else if (action === "readback") {
        await delivery.reconcile()
      } else {
        await delivery.remove()
      }
      await this.authority.requireAccess(action, id)
      return session.record
    })
  }

  send(id: string): Promise<DeliveryRecord> {
    return this.external("send", id)
  }

  reconcile(id: string): Promise<DeliveryRecord> {
    return this.external("readback", id)
  }

  remove(id: string, replacementDeliveryId?: string): Promise<DeliveryRecord> {
    return this.external("remove", id, replacementDeliveryId)
  }
}
