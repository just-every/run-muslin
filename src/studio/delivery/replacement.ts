import { DeliveryError } from "./authority.ts"
import type { DeliveryRecord, Predecessor } from "./types.ts"

export function predecessorOf(record: DeliveryRecord | null): Predecessor {
  if (record?.handoff.status !== "placed" || record.handoff.receipt?.status !== "placed") {
    throw new DeliveryError("predecessor_mismatch")
  }
  const { placement } = record.handoff.receipt
  const { deliveryId, revisionId } = record.manifest
  return { deliveryId, revisionId, manifestSha256: record.manifestSha256, placementId: placement.id, version: placement.version }
}

/** Never select the old copy by campaign, URL, source or most recent timestamp. */
export function checkPair(old: DeliveryRecord, next: DeliveryRecord) {
  const expected = predecessorOf(old)
  const { predecessor, use, files } = next.manifest
  const previous = old.manifest
  const sameSize = files.length === previous.files.length && files.every((file, index) => {
    const prior = previous.files[index]
    return file.type === prior.type && (file.type === "text/vtt" ||
      prior.type !== "text/vtt" && file.width === prior.width && file.height === prior.height)
  })
  const sameCopy = predecessor && predecessor.deliveryId === expected.deliveryId && predecessor.revisionId === expected.revisionId &&
    predecessor.manifestSha256 === expected.manifestSha256 && predecessor.placementId === expected.placementId &&
    predecessor.version === expected.version
  const sameDestination = old.destination && next.destination && old.destination.id === next.destination.id &&
    old.destination.controllerId === next.destination.controllerId && old.destination.mode === next.destination.mode &&
    old.destination.baseUrl === next.destination.baseUrl && old.recipientId === next.recipientId
  const sameUse = use.channel === previous.use.channel && use.publisher === previous.use.publisher &&
    use.purpose === previous.use.purpose && use.audience === previous.use.audience && use.territory === previous.use.territory
  if (!sameCopy || !sameDestination || !sameUse || !sameSize || previous.campaignId !== next.manifest.campaignId) {
    throw new DeliveryError("predecessor_mismatch")
  }
}

export function supersededBy(record: DeliveryRecord) {
  const removal = record.removal
  if (removal?.replacement?.status === "placed" && removal.receipt?.status === "removed" &&
      (removal.status === "provider_confirmed" || removal.status === "custodian_confirmed")) {
    return removal.replacement.deliveryId
  }
}

/** A proposal is visible from either end before any external write. Only
 * confirmed removal of the selected predecessor establishes supersession. */
export function deliveryLinks(records: Iterable<DeliveryRecord>) {
  const proposals = new Map<string, DeliveryRecord[]>()
  for (const record of records) {
    const id = record.manifest.predecessor?.deliveryId
    if (!id) continue
    const group = proposals.get(id) ?? []
    group.push(record)
    proposals.set(id, group)
  }
  return (record: DeliveryRecord) => ({
    predecessor: record.manifest.predecessor,
    replacements: (proposals.get(record.manifest.deliveryId) ?? []).map(({ manifest, handoff, issue, removal }) => ({
      deliveryId: manifest.deliveryId, cutId: manifest.revisionId, issue,
      status: removal?.status === "provider_confirmed" || removal?.status === "custodian_confirmed" ? "removed" : handoff.status,
      placement: handoff.status === "placed" ? handoff.receipt?.placement : null, removal: removal?.status,
    })),
    replacementDeliveryId: record.removal?.replacement?.deliveryId,
    supersededBy: supersededBy(record),
  })
}
