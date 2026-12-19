import { DeliveryError } from "./authority.ts"
import type { Authorization } from "./authority.ts"
import type { HttpDeliveryTransport } from "./http.ts"
import { buildPacket } from "./manifest.ts"
import { noRemovalAction, observed, pendingRemoval } from "./state.ts"
import type { DeliverySession } from "./state.ts"
import type { DeliveryIssue, DeliveryPersistence } from "./types.ts"

export class ExternalDelivery {
  private readonly session: DeliverySession
  private readonly authority: Authorization
  private readonly transport: HttpDeliveryTransport
  private readonly store: DeliveryPersistence

  constructor(
    session: DeliverySession, authority: Authorization, transport: HttpDeliveryTransport, store: DeliveryPersistence,
  ) {
    this.session = session
    this.authority = authority
    this.transport = transport
    this.store = store
  }

  private get record() {
    return this.session.record
  }

  private async liveIssue(): Promise<DeliveryIssue | null> {
    if (this.record.removal || (!this.session.possiblySent && this.record.exportedAt === null)) return null
    const decision = await this.authority.content("verify_live", this.session.subject)
    return "issue" in decision ? decision.issue : null
  }

  private async containIfInvalid(action: "send" | "readback"): Promise<boolean> {
    const issue = await this.liveIssue()
    if (!issue) return false
    await this.session.write(action, { issue, removal: pendingRemoval("authority_changed") })
    await this.continueRemoval()
    return true
  }

  private async readback(): Promise<boolean> {
    const before = await this.authority.control("readback", this.session.subject)
    if (before) {
      const liveIssue = await this.liveIssue()
      await this.session.write("readback", {
        issue: liveIssue ?? before,
        removal: liveIssue ? pendingRemoval("authority_changed") : this.record.removal,
      })
      return false
    }
    const result = await this.transport.request("readback", this.record)
    const after = await this.authority.control("readback", this.session.subject)
    const containment = await this.liveIssue()
    await this.session.write("readback", observed(this.record, "readback", result, after, containment))
    return this.record.issue === null
  }

  async send(): Promise<void> {
    if (!this.record.destination) throw new DeliveryError("file_only")
    if (this.record.removal) {
      await this.continueRemoval()
      return
    }
    if (this.session.possiblySent) {
      if (await this.containIfInvalid("send")) return
      if (this.record.handoff.status === "placed") return
      const verified = await this.readback()
      if (this.record.removal) await this.continueRemoval()
      if (!verified || this.record.handoff.status !== "absent" || this.record.removal) return
    }

    const before = await this.authority.content("send", this.session.subject)
    if ("issue" in before) {
      await this.session.write("send", { issue: before.issue })
      await this.containIfInvalid("send")
      return
    }
    let packet: FormData
    try {
      packet = await buildPacket(this.store, this.record)
    } catch {
      await this.session.write("send", { issue: "invalid_packet" })
      throw new DeliveryError("invalid_packet")
    }

    const previous = this.record.handoff
    await this.session.write("send", { issue: "in_flight", handoff: { status: "unknown", receipt: null } })
    const dispatch = await this.authority.content("send", this.session.subject)
    if ("issue" in dispatch) {
      await this.session.write("send", { issue: dispatch.issue, handoff: previous })
      await this.containIfInvalid("send")
      return
    }
    const result = await this.transport.request("send", this.record, packet)
    const after = await this.authority.content("send", this.session.subject)
    if ("issue" in result && result.issue === "destination_unavailable") {
      await this.session.write("send", { issue: result.issue, handoff: previous })
      await this.containIfInvalid("send")
      return
    }
    const containment = "issue" in after ? await this.liveIssue() : null
    await this.session.write("send", observed(this.record, "send", result, "issue" in after ? after.issue : null, containment))
    if (!this.record.removal) await this.readback()
    if (this.record.removal) await this.continueRemoval()
  }

  async reconcile(): Promise<void> {
    if (this.record.removal) {
      await this.continueRemoval()
      return
    }
    if (await this.containIfInvalid("readback")) return
    if (!this.session.possiblySent) return
    await this.readback()
    if (this.record.removal) await this.continueRemoval()
  }

  private async verifyReplacement(old: DeliverySession) {
    const { handoff, removal, issue } = this.record
    if (removal || issue || handoff.status !== "placed" || !await this.readback()) {
      throw new DeliveryError("replacement_unconfirmed")
    }
    const receipt = this.record.handoff.receipt
    const prior = old.record.handoff.receipt?.placement
    if (this.record.removal || receipt?.status !== "placed" || !prior ||
        (receipt.placement.id === prior.id && receipt.placement.version === prior.version)) {
      throw new DeliveryError("replacement_unconfirmed")
    }
    return receipt
  }

  async remove(replacement?: ExternalDelivery): Promise<void> {
    if (!this.record.removal) {
      const issue = await this.authority.control("remove", this.session.subject)
      const basis = await this.liveIssue()
      if (replacement && basis) throw new DeliveryError(basis)
      const invalid = issue || basis === "rights" || basis === "permission_changed" ? basis : null
      const requested = pendingRemoval("requested")
      const intent = replacement && !issue
        ? { ...requested, replacement: await replacement.verifyReplacement(this.session) }
        : requested
      await this.session.write("remove", {
        issue: invalid ?? issue,
        removal: invalid ? pendingRemoval("authority_changed") : issue ? null : intent,
      })
      if (issue) return
      return this.continueRemoval()
    }
    await this.continueRemoval(replacement)
  }

  private async continueRemoval(replacement?: ExternalDelivery): Promise<void> {
    let removal = this.record.removal
    if (!removal || noRemovalAction(removal)) return
    if (!this.session.possiblySent) {
      // Closing a private packet does not establish what happened to an already exported file.
      const status = this.record.exportedAt === null ? "closed_locally" : "unconfirmed_copy"
      await this.session.write("remove", { issue: null, removal: { ...removal, status } })
      return
    }
    if (removal.status === "unknown" || removal.status === "requested") {
      const verified = await this.readback()
      if (!verified || this.record.removal?.status === "requested" || noRemovalAction(this.record.removal)) return
    }

    if (replacement) {
      // An interrupted write may outlive the grants for both copies. A required
      // takedown must still proceed independently of the proposed replacement.
      const basis = await this.authority.content("verify_live", this.session.subject)
      if ("issue" in basis && (basis.issue === "rights" || basis.issue === "permission_changed")) {
        removal = pendingRemoval("authority_changed")
      } else {
        removal = { ...removal, replacement: await replacement.verifyReplacement(this.session) }
      }
    }
    await this.session.write("remove", { issue: "in_flight", removal: { ...removal, status: "unknown" } })
    const before = await this.authority.control("remove", this.session.subject)
    if (before) {
      await this.session.write("remove", { issue: before, removal })
      return
    }
    const result = await this.transport.request("remove", this.record)
    const after = await this.authority.control("remove", this.session.subject)
    await this.session.write("remove", observed(this.record, "remove", result, after))
    await this.readback()
  }
}
