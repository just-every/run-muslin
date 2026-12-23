import type { Placement } from './cuts.ts'
import type { DeliveryRecord, ExternalPlacement, Predecessor } from './delivery/types.ts'
import { eligibleGrants, notRefused, type Restriction } from './permissions.ts'
import { instant, scopeFailures, type GrantScope } from './rights/grant.ts'
import type { Store } from './store.ts'

type Withdrawal = Pick<Restriction, 'grantId' | 'at' | 'channel'>

type Copy = {
  id: string; placement: string; recordedAt: string; madeAt: string; exact: number
  format: string | null; width: number | null; height: number | null
  requested: string | null; confirmed: string | null; restricted: number | null
  manifestSha256: string | null; validUntil: number | null; recipient: string | null
  campaignId: string | null; utm: string | null
  handoff: DeliveryRecord['handoff']['status'] | null; issue: DeliveryRecord['issue']
  placed: string | null; removal: NonNullable<DeliveryRecord['removal']>['status'] | null
  predecessor: string | null; replacement: string | null; removed: number
}

// Start at the sponsor's recorded copies. Preparation alone creates no copy.
// Never expand a cut, delivery manifest, custody file, request or receipt into
// the result. A PUT can return a placement before readback establishes it.
const copies = `WITH followup AS (
  SELECT json_extract(body,'$.placementId') AS placement_id,
    max(CASE WHEN kind='removal-request' THEN created_at END) AS requested,
    min(CASE WHEN kind='removal' THEN created_at END) AS confirmed
  FROM studio_records WHERE kind IN ('removal-request','removal') GROUP BY placement_id
)
SELECT p.id, p.body AS placement, p.created_at AS recordedAt, c.created_at AS madeAt, f.requested, f.confirmed,
  (SELECT min(w.created_at) FROM proof_withdrawals w
    WHERE w.answer_id IN (json_extract(c.body,'$.custody.receiptId'),json_extract(c.body,'$.custody.reviewReceiptId'))
      AND w.choice IN ('private_intake',json_extract(c.body,'$.custody.choiceId'))) AS restricted,
  json_extract(c.body,'$.format') AS format,
  coalesce(json_extract(c.body,'$.width'),json_extract(c.body,'$.manifest.size.width')) AS width,
  coalesce(json_extract(c.body,'$.height'),json_extract(c.body,'$.manifest.size.height')) AS height,
  json_extract(c.body,'$.digest')=json_extract(p.body,'$.digest')
    AND json_extract(c.body,'$.use')=json_extract(p.body,'$.use')
    AND json_extract(c.body,'$.grantIds')=json_extract(p.body,'$.grantIds')
    AND (json_extract(c.body,'$.manifest') IS NULL OR
         json_extract(c.body,'$.provenance.outputSha256')=json_extract(c.body,'$.digest')) AS exact,
  json_extract(d.body,'$.manifestSha256') AS manifestSha256,
  json_extract(d.body,'$.permission.validUntil') AS validUntil,
  json_extract(d.body,'$.recipientId') AS recipient,
  json_extract(d.body,'$.manifest.campaignId') AS campaignId, json_extract(d.body,'$.manifest.utm') AS utm,
  json_extract(d.body,'$.handoff.status') AS handoff, json_extract(d.body,'$.issue') AS issue,
  CASE WHEN json_extract(d.body,'$.handoff.status')='placed'
    THEN json_extract(d.body,'$.handoff.receipt.placement') END AS placed,
  json_extract(d.body,'$.manifest.predecessor') AS predecessor,
  json_extract(d.body,'$.removal.replacement.deliveryId') AS replacement,
  json_extract(d.body,'$.removal.status') AS removal,
  json_extract(d.body,'$.removal.receipt.status')='removed' AS removed
FROM studio_records p
JOIN studio_records c ON c.id=json_extract(p.body,'$.cutId') AND c.kind='cut' AND c.actor=p.actor
LEFT JOIN followup f ON f.placement_id=p.id
LEFT JOIN studio_delivery d ON d.id=json_extract(p.body,'$.deliveryId') AND d.cut_id=c.id
WHERE p.kind='placement' AND p.actor=? AND json_extract(p.body,'$.kind') IN ('external','download')
  AND (json_extract(c.body,'$.custody') IS NULL OR EXISTS (
    SELECT 1 FROM proof_requests WHERE id=json_extract(c.body,'$.custody.requestId') AND owner=p.actor))
  AND NOT EXISTS (SELECT 1 FROM studio_custody_erasure_records WHERE record_id=p.id)
ORDER BY p.id`

// The three reads share a D1 snapshot. Check that evidence is present without
// selecting its text. Participant grants need private originals and reviews,
// so report unverified coverage instead of reconstructing them here.
const selected = `SELECT DISTINCT version.value FROM studio_records p, json_each(p.body,'$.grantIds') version
  WHERE p.actor=? AND p.kind='placement' AND json_extract(p.body,'$.kind') IN ('external','download')`

async function snapshot(store: Store) {
  const [rows, grants, events] = await store.db.batch([
    store.db.prepare(copies).bind(store.actor),
    store.db.prepare(`SELECT g.id, a.source, json_remove(g.body,'$.holder','$.actor','$.evidence','$.terms',
        '$.attribution','$.disclosure','$.withdrawals') AS scope
      ${eligibleGrants} AND g.id IN (${selected})
      AND coalesce(json_array_length(g.body,'$.withdrawals'),0)=0
      AND trim(g.actor) NOT IN ('','*') AND trim(json_extract(g.body,'$.holder')) NOT IN ('','*')
      AND trim(json_extract(g.body,'$.evidence')) NOT IN ('','*')
      AND trim(json_extract(g.body,'$.terms')) NOT IN ('','*')`).bind(store.actor),
    store.db.prepare(`SELECT json_extract(body,'$.grantId') AS grantId, json_extract(body,'$.channel') AS channel,
      json_extract(body,'$.at') AS at FROM studio_records WHERE kind='withdrawal'
      AND json_extract(body,'$.grantId') IN (${selected})`).bind(store.actor),
  ])
  const byId = new Map<string, GrantScope>()
  for (const { id, scope } of await notRefused(store, grants.results as { id: string; scope: string; source: string }[]))
    byId.set(id, { ...JSON.parse(scope), id })
  const withdrawals = new Map<string, Withdrawal[]>()
  for (const event of events.results as Withdrawal[]) {
    const history = withdrawals.get(event.grantId) ?? []
    history.push(event)
    withdrawals.set(event.grantId, history)
  }
  const records = (rows.results as Copy[]).map(row => ({ row, p: JSON.parse(row.placement) as Placement }))
  return { records, byId, withdrawals }
}

function coverage(row: Copy, p: Placement, rights: Awaited<ReturnType<typeof snapshot>>, now: string, end: number) {
  const { grantIds, use } = p
  const unverified = { status: 'unverified', allowedNow: null, from: null, until: null }
  if (!row.exact || use.revision !== p.cutId || !use.assetIds.length) return unverified
  const bound = grantIds.flatMap(id => rights.byId.get(id) ?? [])
  const events = grantIds.flatMap(id => rights.withdrawals.get(id) ?? [])
    .filter(w => w.channel === '*' || w.channel === use.channel)
  // A direct restriction is conclusive even when the underlying private
  // choice cannot be inspected. It does not prove a prior coverage interval.
  if (bound.length !== grantIds.length) {
    const restricted = row.restricted !== null || (grantIds.length === 1 && events.some(w => instant(w.at) <= instant(now)))
    return restricted ? { ...unverified, status: 'withdrawn', allowedNow: false } : unverified
  }
  const recipient = p.deliveryId ? row.recipient : p.kind === 'download' ? p.controller : null
  if ((p.deliveryId || p.kind === 'download') &&
      (!recipient || !bound.every(g => g.handoffs?.includes(p.destination + '/' + recipient)))) return unverified

  // Every bound grant was active when the cut was made. Among alternatives
  // still covering one ingredient at issuance take the last end, then take
  // the first loss across ingredients and the packet's own permission fence.
  // A copy can be found and recorded after permission ended.
  const start = instant(row.madeAt)
  const ends = new Map<string, number>()
  for (const grant of bound) {
    if (scopeFailures(grant, use, start).length) continue
    const withdrawals = events.filter(w => w.grantId === grant.id).map(w => instant(w.at))
    const loss = Math.min(grant.endsAt ? instant(grant.endsAt) : Infinity, ...withdrawals)
    ends.set(grant.assetId, Math.max(ends.get(grant.assetId) ?? 0, loss))
  }
  const boundary = Math.min(...use.assetIds.map(id => ends.get(id) ?? NaN), row.validUntil ?? Infinity)
  if (Number.isNaN(boundary) || boundary < start) return unverified
  const until = Number.isFinite(boundary) ? new Date(boundary).toISOString() : null
  const allowedNow = instant(now) < boundary
  const withdrawn = events.some(w => instant(w.at) === boundary)
  const status = allowedNow
    ? !until ? 'unknown' : boundary <= end ? 'upcoming' : 'later'
    : withdrawn ? 'withdrawn' : 'expired'
  return { status, allowedNow, from: boundary < instant(row.recordedAt) ? null : row.recordedAt, until }
}

export async function externalCopies(store: Store, asOf: string, end: number) {
  const rights = await snapshot(store)
  const { records } = rights
  const deliveries = new Map(records.flatMap(({ row, p }) => p.deliveryId ? [[p.deliveryId, row] as const] : []))
  const replacements = new Map<string, string[]>()
  for (const [id, row] of deliveries) {
    if (!row.predecessor || row.handoff === 'prepared') continue
    const prior: Predecessor = JSON.parse(row.predecessor)
    const group = replacements.get(prior.deliveryId) ?? []
    group.push(id)
    replacements.set(prior.deliveryId, group)
  }
  const items = []
  let retired = 0, absent = 0
  for (const { row, p } of records) {
    const { deliveryId, cutId, digest, grantIds, channel, destination, controller } = p
    const { id, handoff, issue, manifestSha256, format, width, height } = row
    if (deliveryId ? confirmed(row) : row.confirmed) { retired++; continue }
    if (deliveryId && handoff === 'prepared') continue
    if (deliveryId && handoff === 'absent' && !row.removal && !issue) { absent++; continue }
    const removal = deliveryId ? row.removal : row.requested ? 'requested' : null
    const unresolved = !!(removal || issue || deliveryId && handoff !== 'placed')
    const rightsNow = coverage(row, p, rights, asOf, end)
    if (rightsNow.status === 'later' && !unresolved) continue
    const placed: ExternalPlacement | null = row.placed ? JSON.parse(row.placed) : null
    const predecessor: Predecessor | null = row.predecessor ? JSON.parse(row.predecessor) : null
    const prior = predecessor && deliveries.get(predecessor.deliveryId)
    items.push({
      id, kind: deliveryId ? 'controller' : p.kind === 'download' ? 'download' : 'custodian',
      destination, controller, channel, campaignId: row.campaignId ?? p.campaignId,
      utm: row.utm ? JSON.parse(row.utm) : p.utm, url: deliveryId ? placed?.url ?? null : p.url ?? null,
      cutId, digest, grantIds, assetIds: p.use.assetIds, format, width, height,
      ...rightsNow, unresolved, removal,
      ...(deliveryId ? {
        deliveryId, manifestSha256, handoff, issue,
        controllerPlacement: placed ? { id: placed.id, version: placed.version } : null,
        predecessor: prior ? predecessor : null, replacements: replacements.get(deliveryId) ?? [],
        replacementDeliveryId: row.replacement && deliveries.has(row.replacement) ? row.replacement : null,
        supersedes: prior && confirmed(prior) && prior.replacement === deliveryId ? predecessor.deliveryId : null,
      } : { requestedAt: row.requested }),
    })
  }
  const rank = (item: ReturnType<typeof coverage> & { unresolved: boolean }) =>
    item.allowedNow === false ? 0 : item.unresolved ? 1 : item.allowedNow && item.until ? 2 : 3
  items.sort((a, b) => rank(a) - rank(b) || (a.until ?? '').localeCompare(b.until ?? '') || a.id.localeCompare(b.id))
  return { items, retired, absent }
}

function confirmed(row: Copy) {
  return row.removed && (row.removal === 'provider_confirmed' || row.removal === 'custodian_confirmed')
}
