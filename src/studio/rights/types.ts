export type Grant = {
  /** Unique ID of this version of the grant terms. */
  id: string
  /** Exact immutable ingredient revision. */
  assetId: string
  holder: string
  evidence: string
  terms: string
  actor: string
  recordedAt: string
  channels: string[]
  publishers: string[]
  purposes: string[]
  audiences: string[]
  territories: string[]
  edits: string[]
  /** Exact destination and recipient pairs allowed to receive a copy. */
  handoffs?: string[]
  /** Optional placement restrictions for this installation's managed links. */
  placements?: string[]
  /** Inclusive start. Date-only values stand for UTC midnight. */
  startsAt?: string
  /** Exclusive expiry. Date-only values stand for UTC midnight. */
  endsAt?: string
  disclosure?: string
  attribution?: string
  /** Additional restriction to a particular deliverable revision or explicit wildcard. */
  revision?: string
  /** Append-only events. A new version of the terms needs a new ID and evidence. */
  withdrawals?: { at: string; channel: string; reason: string }[]
}

export type Use = {
  assetIds: string[]
  channel: string
  publisher: string
  purpose: string
  audience: string
  territory: string
  edits: string[]
  revision: string
}
