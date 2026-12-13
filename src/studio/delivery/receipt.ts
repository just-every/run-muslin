import type { DestinationIdentity, ExternalPlacement, ExternalReceipt, ReceiptBinding } from "./types.ts"
import { isId, publicHttps, requireValue } from "./validation.ts"

export const receiptSchema = "muslin.receipt.v1"

export type Observation = ExternalReceipt | Readonly<{ status: "absent" }>

export type TransportResult =
  | { observation: Observation }
  | { issue: "destination_unavailable" | "network" | "protocol" | "receipt_mismatch" }

function object(value: unknown): Record<string, unknown> {
  requireValue(value && typeof value === "object" && !Array.isArray(value))
  return value as Record<string, unknown>
}

function placement(value: unknown): ExternalPlacement {
  const { id, version, url } = object(value)
  requireValue(isId(id) && isId(version))
  return { id, version, url: url === null ? null : publicHttps(url).href }
}

function utc(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
    return false
  }
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value
}

async function verifiedEvidence(key: CryptoKey, receipt: ExternalReceipt, signature: unknown): Promise<string> {
  requireValue(typeof signature === "string" && /^[A-Za-z0-9_-]{86}$/.test(signature))
  const bytes = Uint8Array.from(atob(signature.replaceAll("-", "+").replaceAll("_", "/")), (ch) => ch.charCodeAt(0))
  const { deliveryId, revisionId, destinationId, controllerId, manifestSha256, status, receiptId, observedAt, placement } = receipt
  const message = JSON.stringify([
    receiptSchema, deliveryId, revisionId, destinationId, controllerId, manifestSha256,
    status, receiptId, observedAt, placement?.id ?? null, placement?.version ?? null, placement?.url ?? null,
  ])
  requireValue(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, bytes, new TextEncoder().encode(message)))
  return signature
}

export async function parseReceipt(
  value: unknown, binding: ReceiptBinding, destination: DestinationIdentity, evidenceKey?: CryptoKey,
): Promise<TransportResult> {
  try {
    const response = object(value)
    requireValue(response.schema === receiptSchema)
    if (Object.entries(binding).some(([key, expected]) => response[key] !== expected)) {
      return { issue: "receipt_mismatch" }
    }

    const { status, receiptId, observedAt, evidence } = response
    if (status === "absent") return { observation: { status } }
    requireValue(isId(receiptId) && utc(observedAt))
    const common = { ...binding, receiptId, observedAt, evidence: null }
    let receipt: ExternalReceipt
    switch (status) {
      case "accepted":
        requireValue(response.placement === null)
        receipt = { ...common, status, placement: null }
        break
      case "placed":
        receipt = { ...common, status, placement: placement(response.placement) }
        break
      case "removal_requested":
      case "removed":
        receipt = { ...common, status, placement: response.placement === null ? null : placement(response.placement) }
        break
      default:
        return { issue: "protocol" }
    }
    if (destination.mode === "custodian") {
      requireValue(evidenceKey)
      return { observation: { ...receipt, evidence: await verifiedEvidence(evidenceKey, receipt, evidence) } }
    }
    return { observation: receipt }
  } catch {
    return { issue: "protocol" }
  }
}
