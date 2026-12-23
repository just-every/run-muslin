import type {
  AuthorityContext, DeliveryAction, DeliveryAuthority, DeliveryIssue, Denial, PermissionSnapshot,
} from "./types.ts"
import { isId, requireValue } from "./validation.ts"

type Subject = Omit<AuthorityContext, "actorId" | "action" | "deliveryId">

type ContentResult = { permission: PermissionSnapshot } | { issue: DeliveryIssue }

export type DeliveryErrorCode = DeliveryIssue | "not_found" | "conflict" | "file_unavailable"
  | "file_only" | "removal_started" | "persistence_unavailable"
  | "predecessor_mismatch" | "replacement_pending" | "replacement_unconfirmed" | "retirement_pending"

const reasons: Partial<Record<DeliveryErrorCode, string>> = {
  conflict: "This delivery ID already identifies another packet or recipient. Use its original fields or a new delivery ID.",
  removal_started: "Removal has started for this delivery ID. Use a new delivery ID to release an authorized cut.",
  predecessor_mismatch: "Choose the confirmed predecessor delivery for this controller, recipient, use, campaign and size. Check both delivery IDs with placement.find.",
  replacement_pending: "This copy already has an open replacement. Find it with placement.find and name its replacementDeliveryId when retiring the original.",
  replacement_unconfirmed: "Replacement placement is unconfirmed. Reconcile its delivery ID and check its rights before retiring the original.",
  retirement_pending: "Reconcile the predecessor's removal before reversing the change. Its replacement may be the only live copy.",
  not_found: "Unknown delivery ID. Check the original preparation receipt or placement.find.",
  destination_unavailable: "Check the controller configuration. A different controller needs a new delivery ID.",
  invalid_packet: "Check the delivery IDs, exact revision and packet fields. A changed binding needs a new delivery ID.",
  rights: "The recorded rights do not cover this delivery to the requested recipient.",
  in_flight: "Delivery in progress. Reconcile the same delivery ID before retrying.",
}

export class DeliveryError extends Error {
  readonly code: DeliveryErrorCode
  readonly field?: string

  constructor(code: DeliveryErrorCode, reason?: string, field?: string) {
    super(reason ?? reasons[code] ?? code)
    this.name = "DeliveryError"
    this.code = code
    this.field = field
  }
}

function snapshot(input: PermissionSnapshot): PermissionSnapshot {
  const { version, validUntil } = input
  requireValue(isId(version) && (validUntil === null || Number.isSafeInteger(validUntil)) &&
    Array.isArray(input.bindings) && input.bindings.length > 0 && input.bindings.length <= 256)
  const bindings = Array.from(input.bindings, ({ assetId, assetRevision, grantId, grantRevision, speakerId }) => {
    requireValue([assetId, assetRevision, grantId, grantRevision].every(isId) &&
      (speakerId === undefined || isId(speakerId)))
    const binding = { assetId, assetRevision, grantId, grantRevision }
    return speakerId === undefined ? binding : { ...binding, speakerId }
  })
  return { version, validUntil, bindings }
}

function samePermission(a: PermissionSnapshot, b: PermissionSnapshot): boolean {
  const keys = ({ bindings }: PermissionSnapshot) => bindings.map((binding) => JSON.stringify([
    binding.assetId, binding.assetRevision, binding.grantId, binding.grantRevision, binding.speakerId ?? null,
  ])).sort()
  const left = keys(a)
  const right = keys(b)
  return a.version === b.version && a.validUntil === b.validUntil &&
    left.length === right.length && left.every((key, index) => key === right[index])
}

function denial(reason: Denial): DeliveryIssue {
  return reason === "forbidden" || reason === "paused" || reason === "policy" || reason === "rights"
    ? reason : "authority_unavailable"
}

function unavailable(error: unknown): DeliveryIssue {
  return error instanceof DeliveryError && error.code === "forbidden" ? "forbidden" : "authority_unavailable"
}

export class Authorization {
  private readonly authority: DeliveryAuthority
  private readonly actorId: string

  constructor(authority: DeliveryAuthority, actorId: string) {
    this.authority = authority
    this.actorId = actorId
  }

  async requireAccess(action: DeliveryAction, deliveryId: string): Promise<void> {
    let allowed: boolean
    try {
      allowed = await this.authority.access({ action, actorId: this.actorId, deliveryId })
    } catch {
      throw new DeliveryError("authority_unavailable")
    }
    if (allowed !== true) throw new DeliveryError("forbidden")
  }

  private context(action: AuthorityContext["action"], subject: Subject): AuthorityContext {
    return {
      ...subject, actorId: this.actorId, action, deliveryId: subject.manifest.deliveryId,
    }
  }

  async content(action: "prepare" | "send" | "download" | "verify_live", subject: Subject): Promise<ContentResult> {
    try {
      if (action !== "verify_live") await this.requireAccess(action, subject.manifest.deliveryId)
      const decision = await this.authority.content(this.context(action, subject))
      if (decision.allowed !== true) return { issue: denial(decision.reason) }
      const permission = snapshot(decision.permission)
      if (permission.validUntil !== null && Date.now() >= permission.validUntil) return { issue: "rights" }
      if (subject.preparedPermission && !samePermission(subject.preparedPermission, permission)) {
        return { issue: "permission_changed" }
      }
      return { permission }
    } catch (error) {
      return { issue: unavailable(error) }
    }
  }

  async control(action: "readback" | "remove", subject: Subject): Promise<DeliveryIssue | null> {
    try {
      await this.requireAccess(action, subject.manifest.deliveryId)
      const decision = await this.authority.control(this.context(action, subject))
      return decision.allowed === true ? null : denial(decision.reason)
    } catch (error) {
      return unavailable(error)
    }
  }
}
