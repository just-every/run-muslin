export type DeliveryFile = Readonly<{
  name: string
  sha256: string
  bytes: number
} & (
  | {
    type: "video/mp4"
    width: number
    height: number
    durationMs: number
    audio: "present" | "none"
    captions: readonly string[]
  }
  | { type: "image/png" | "image/jpeg"; width: number; height: number; alt: string }
  | { type: "text/vtt"; language: string; label: string }
)>

export type DeliverySource = Readonly<{
  kind: "product_capture" | "customer_evidence" | "company_media" | "third_party" | "generated" | "unverified"
  reference: string
  revision: string
  range?: Readonly<{ startMs: number; endMs: number }>
}>

export interface Campaign {
  readonly campaignId?: string
  readonly utm?: Readonly<Record<string, string>>
}

/** The exact controller copy this packet proposes to replace. */
export interface Predecessor {
  readonly deliveryId: string
  readonly revisionId: string
  readonly manifestSha256: string
  readonly placementId: string
  readonly version: string
}

export interface DeliveryManifestInput extends Campaign {
  readonly deliveryId: string
  readonly revisionId: string
  readonly predecessor?: Predecessor
  readonly destination: Readonly<{ kind: "http" | "files"; id: string }>
  readonly use: Readonly<{
    publisher: string
    audience: string
    channel: string
    purpose: string
    territory: string
  }>
  readonly files: readonly DeliveryFile[]
  readonly sources: readonly DeliverySource[]
  readonly cta: Readonly<{ text: string; url: string }> | null
  readonly disclosures: readonly string[]
  readonly grant: Readonly<{ reference: string; statusUrl: string; terms: readonly string[] }>
}

export interface DeliveryManifest extends DeliveryManifestInput {
  readonly schema: "muslin.handoff.v1"
}

export interface DestinationIdentity {
  readonly id: string
  readonly baseUrl: string
  readonly controllerId: string
  readonly mode: "provider" | "custodian"
}

export type HttpDestination = Omit<DestinationIdentity, "mode"> & {
  readonly bearerToken: string
} & (
  | { readonly mode: "provider" }
  | { readonly mode: "custodian"; readonly evidenceKey: CryptoKey }
)

export interface HttpDeliveryOptions {
  /** Exact public HTTPS origins from trusted deployment configuration. */
  readonly allowedOrigins: readonly string[]
  readonly destinations: readonly HttpDestination[]
  readonly timeoutMs?: number
  /** Trusted Worker fetch implementation, with a network-edge seam for local tests. */
  readonly fetch?: typeof fetch
}

export interface PermissionSnapshot {
  /** Stable for this use until its effective rights, terms or disclosure basis changes. */
  readonly version: string
  readonly validUntil: number | null
  readonly bindings: readonly Readonly<{
    assetId: string
    assetRevision: string
    grantId: string
    grantRevision: string
    speakerId?: string
  }>[]
}

export type DeliveryAction = "prepare" | "download" | "send" | "readback" | "remove"
export type Denial = "forbidden" | "paused" | "policy" | "rights"
export type DeliveryIssue = Denial | "authority_unavailable" | "permission_changed"
  | "destination_unavailable" | "network" | "protocol" | "receipt_mismatch" | "in_flight" | "invalid_packet"

type Decision = Readonly<{ allowed: false; reason: Denial } | { allowed: true }>
type ContentDecision = Readonly<
  { allowed: false; reason: Denial } | { allowed: true; permission: PermissionSnapshot }
>

export interface AccessContext {
  readonly actorId: string
  readonly action: DeliveryAction
  readonly deliveryId: string
}

export interface AuthorityContext extends Omit<AccessContext, "action"> {
  readonly action: DeliveryAction | "verify_live"
  readonly manifest: DeliveryManifest
  readonly recipientId: string
  readonly destination: DestinationIdentity | null
  readonly preparedPermission: PermissionSnapshot | null
  readonly removal: RemovalState | null
}

export interface DeliveryAuthority {
  /** Check current session, workspace ownership and role before exposing records. */
  access(context: AccessContext): Promise<boolean>
  /** Check current access, policy, Pause, exact use, rights and disclosures for release actions.
   * For verify_live, check the continuing rights/disclosures for the bound use independently
   * of the reconciling actor's send entitlement. */
  content(context: AuthorityContext): Promise<ContentDecision>
  /** Check current access, policy and Pause for readback or removal, including after withdrawal. */
  control(context: AuthorityContext): Promise<Decision>
}

export interface ReceiptBinding {
  readonly deliveryId: string
  readonly revisionId: string
  readonly destinationId: string
  readonly controllerId: string
  readonly manifestSha256: string
}

export interface ExternalPlacement {
  readonly id: string
  readonly version: string
  readonly url: string | null
}

export type ExternalReceipt = ReceiptBinding & Readonly<{
  receiptId: string
  observedAt: string
  evidence: string | null
} & (
  | { status: "accepted"; placement: null }
  | { status: "placed"; placement: ExternalPlacement }
  | { status: "removal_requested" | "removed"; placement: ExternalPlacement | null }
)>

export interface HandoffState {
  readonly status: "prepared" | "unknown" | "absent" | "acknowledged" | "placed"
  readonly receipt: ExternalReceipt | null
}

export interface RemovalState {
  readonly reason: "requested" | "authority_changed" | "destination"
  /** Placed readback that authorized this particular retirement. */
  readonly replacement?: ExternalReceipt
  readonly status: "pending" | "unknown" | "requested" | "provider_confirmed"
    | "custodian_confirmed" | "closed_locally" | "unconfirmed_copy"
  readonly receipt: ExternalReceipt | null
}

export interface DeliveryRecord {
  readonly manifest: DeliveryManifest
  readonly manifestSha256: string
  /** Private routing/audit fields. */
  readonly recipientId: string
  readonly destination: DestinationIdentity | null
  readonly permission: PermissionSnapshot
  readonly preparedAt: number
  readonly handoff: HandoffState
  readonly removal: RemovalState | null
  readonly exportedAt: number | null
  readonly issue: DeliveryIssue | null
}

export interface DeliveryEvent {
  readonly action: DeliveryAction
  readonly actorId: string
  readonly at: number
  readonly file?: string
  readonly issue: DeliveryIssue | null
  readonly handoff: HandoffState
  readonly removal: RemovalState | null
}

export interface DeliveryLedger {
  load(): Promise<DeliveryRecord | null>
  /** Persist the record and append its audit event atomically before returning. */
  save(record: DeliveryRecord, event: DeliveryEvent): Promise<void>
}

export interface DeliveryPersistence {
  /** Serialize work across Worker instances for this ID. Saves survive callback failure. */
  withDelivery<T>(id: string, work: (ledger: DeliveryLedger) => Promise<T>): Promise<T>
  /** Read the selected rendition from private storage, using the exact revision and file. */
  readFile(revisionId: string, name: string): Promise<Uint8Array | null>
}
