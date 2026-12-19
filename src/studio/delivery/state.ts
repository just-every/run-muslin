import type { Observation, TransportResult } from "./receipt.ts"
import type { DeliveryAction, DeliveryIssue, DeliveryLedger, DeliveryRecord, ExternalReceipt, RemovalState } from "./types.ts"

type Change = Partial<Pick<DeliveryRecord, "handoff" | "removal" | "exportedAt" | "issue">>

export class DeliverySession {
  private readonly ledger: DeliveryLedger
  private readonly actorId: string
  record: DeliveryRecord

  constructor(ledger: DeliveryLedger, actorId: string, record: DeliveryRecord) {
    this.ledger = ledger
    this.actorId = actorId
    this.record = record
  }

  get subject() {
    const { manifest, destination, permission, recipientId, removal } = this.record
    return { manifest, destination, preparedPermission: permission, recipientId, removal }
  }

  get possiblySent(): boolean {
    return this.record.handoff.status !== "prepared"
  }

  async write(action: DeliveryAction, change: Change, file?: string): Promise<void> {
    const record = { ...this.record, ...change }
    const { issue, handoff, removal } = record
    const event = { action, actorId: this.actorId, at: Date.now(), issue, handoff, removal }
    await this.ledger.save(record, file === undefined ? event : { ...event, file })
    this.record = record
  }
}

export function pendingRemoval(reason: RemovalState["reason"]): RemovalState {
  return { reason, status: "pending", receipt: null }
}

export function noRemovalAction(removal: RemovalState | null): boolean {
  return removal?.status === "provider_confirmed" || removal?.status === "custodian_confirmed" ||
    removal?.status === "closed_locally" || removal?.status === "unconfirmed_copy"
}

function compatiblePlacement(record: DeliveryRecord, observed: ExternalReceipt): boolean {
  const known = record.handoff.receipt?.placement ?? record.removal?.receipt?.placement
  if (!known) return true
  if (!observed.placement) return observed.status === "accepted"
  return known.id === observed.placement.id && known.version === observed.placement.version
}

function apply(record: DeliveryRecord, action: "send" | "readback" | "remove", receipt: Observation): Change {
  const { handoff, removal } = record
  if (receipt.status === "absent") {
    if (action !== "readback") return { issue: "protocol" }
    if (handoff.receipt || removal?.receipt) return { issue: "receipt_mismatch" }
    return { handoff: { status: "absent", receipt: null }, issue: null }
  }
  if (!compatiblePlacement(record, receipt)) return { issue: "receipt_mismatch" }
  if (receipt.status === "removal_requested" || receipt.status === "removed") {
    const status = action === "readback" && receipt.status === "removed"
      ? record.destination?.mode === "custodian" ? "custodian_confirmed" : "provider_confirmed"
      : "requested"
    return { removal: { ...removal, reason: removal?.reason ?? "destination", status, receipt }, issue: null }
  }
  if (action === "remove") return { issue: "protocol" }
  if (removal?.receipt || (handoff.receipt?.status === "placed" && receipt.status === "accepted")) {
    return { issue: "receipt_mismatch" }
  }
  const status = receipt.status === "placed" && action === "readback" ? "placed" : "acknowledged"
  return { handoff: { status, receipt }, issue: null }
}

export function observed(
  record: DeliveryRecord, action: "send" | "readback" | "remove", result: TransportResult,
  callbackIssue: DeliveryIssue | null, containmentIssue: DeliveryIssue | null = null,
): Change {
  const change: Change = "issue" in result ? { issue: result.issue } : apply(record, action, result.observation)
  if (containmentIssue) {
    const removal = change.removal ?? record.removal ?? pendingRemoval("authority_changed")
    return { ...change, removal, issue: containmentIssue }
  }
  const issue = callbackIssue ?? change.issue
  return { ...change, issue: issue ?? null }
}
