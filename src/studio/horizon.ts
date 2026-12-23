import { availability, type Cut, type Placement } from './cuts.ts'
import { externalCopies } from './external-copies.ts'
import { firstLoss, type LinkChange } from './managed.ts'
import { permissions } from './permissions.ts'
import { evaluate, type Grant } from './rights/index.ts'
import { instant } from './rights/grant.ts'
import { hash, Refusal, type Input, type Store } from './store.ts'

type Link = {
  id: string; placement: string; change: string | null; selected: string
  cut: string | null; removed: string | null; tour: number
}

// Select the same revision as linkState. Read only the selected cut, without building
// histories, opening output bytes or loading any controller receipts.
const currentLinks = `WITH latest AS (
    SELECT json_extract(body,'$.placementId') AS placement_id, id AS selected, max(json_extract(body,'$.revision'))
    FROM studio_records WHERE kind='managed-revision' GROUP BY placement_id
  ), retired AS (
    SELECT json_extract(body,'$.placementId') AS placement_id, min(created_at) AS removed
    FROM studio_records WHERE kind='removal' GROUP BY placement_id
  ), steps AS (
    SELECT DISTINCT part.value AS placement_id FROM studio_records t, json_each(t.body,'$.parts') part
    WHERE t.kind='tour'
  )
  SELECT p.id, p.body AS placement, r.body AS change, coalesce(r.created_at,p.created_at) AS selected,
    c.body AS cut, retired.removed, steps.placement_id IS NOT NULL AS tour
  FROM studio_records p
  LEFT JOIN latest ON latest.placement_id=p.id
  LEFT JOIN studio_records r ON r.id=latest.selected
  LEFT JOIN studio_records c ON c.kind='cut' AND c.id=json_extract(coalesce(r.body,p.body),'$.cutId')
  LEFT JOIN retired ON retired.placement_id=p.id
  LEFT JOIN steps ON steps.placement_id=p.id
  WHERE p.kind='placement' AND json_extract(p.body,'$.kind')='managed'
    AND json_extract(p.body,'$.deliveryId') IS NULL`

function forecast(row: Link, grants: Map<string, Grant>, now: string, horizon: number) {
  const p: Placement = JSON.parse(row.placement)
  const release: LinkChange = row.change ? JSON.parse(row.change) : { ...p, placementId: row.id, revision: 1 }
  const { revision, cutId, digest, grantIds, use } = release
  const cut: Cut | null = row.cut ? JSON.parse(row.cut) : null
  const bound = grantIds.flatMap(id => grants.get(id) ?? [])
  const current = cut?.digest === digest ? availability(bound, cut, now) : null
  const from = evaluate(bound, use, row.selected).allowed ? row.selected : null
  const loss = from ? firstLoss(bound, use, instant(from), Infinity) : null
  const until = loss?.until ?? null
  const item = {
    id: row.id, url: '/share/' + row.id, destination: p.destination, controller: p.controller,
    campaignId: p.campaignId, utm: p.utm, channel: p.channel, walkthroughStep: !!row.tour,
    revision, cutId, digest, grantIds, assetIds: use.assetIds, format: cut?.format,
    width: cut?.width ?? cut?.manifest?.size.width, height: cut?.height ?? cut?.manifest?.size.height,
    from, until, allowedNow: !!current?.allowed,
  }
  if (!current?.allowed) {
    const at = until && instant(until) <= instant(now) ? instant(until) : null
    const withdrawn = at !== null && bound.some(g => g.withdrawals?.some(w =>
      (w.channel === '*' || w.channel === use.channel) && instant(w.at) === at))
    const status = at === null ? 'unavailable' : withdrawn ? 'withdrawn' : 'expired'
    return { ...item, status, reasons: current?.reasons ?? ['Missing or mismatched cut'] }
  }
  if (!loss) return { ...item, status: 'unknown', reasons: [from ? 'No recorded end' : 'Unverified start'] }
  if (instant(loss.until) > horizon) return null
  return { ...item, status: 'upcoming', reasons: loss.reasons }
}

export async function placementHorizon(store: Store, input: Input) {
  const { horizon, limit = 20, cursor } = input
  const external = input.copies === 'external'
  if ((input.copies !== undefined && !external) ||
      Object.keys(input).some(key => !['horizon', 'limit', 'cursor', 'copies'].includes(key)))
    throw new Refusal('Use horizon, limit and cursor alone for managed links or add copies="external" for outside copies')
  if (typeof horizon !== 'string' || !horizon.endsWith('Z') || !Number.isFinite(instant(horizon)))
    throw new Refusal('Supply a UTC horizon ending in Z')
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 50)
    throw new Refusal('Use a limit from 1 to 50')
  const cursorPattern = external ? /^[a-f0-9]{64}\.[1-9][0-9]*$/ : /^[a-f0-9]{64}\.[a-f0-9]{40}$/
  if (cursor !== undefined && (typeof cursor !== 'string' || !cursorPattern.test(cursor)))
    throw new Refusal('Use nextCursor from the preceding page')
  const end = instant(horizon)
  const asOf = new Date().toISOString()
  if (end < instant(asOf)) throw new Refusal('Supply a current or future horizon')
  if (external) {
    const { items, retired, absent } = await externalCopies(store, asOf, end)
    // Bind the page to this sponsor and the entire visible state, including
    // readbacks and removals that can change without a new studio record.
    const snapshot = await hash(new TextEncoder().encode(JSON.stringify(['external', store.actor, end, retired, absent, items])))
    const start = cursor === undefined ? 0 : Number(cursor.split('.')[1])
    if (cursor !== undefined && (cursor !== snapshot + '.' + start || start >= items.length))
      throw new Refusal('Invalid or stale cursor. Restart the external horizon without a cursor.')
    return { copies: 'external', asOf, horizon: new Date(end).toISOString(), retired, absent, total: items.length,
      items: items.slice(start, start + limit), nextCursor: start + limit < items.length ? snapshot + '.' + (start + limit) : null }
  }
  const [rows, grants] = await Promise.all([store.db.prepare(currentLinks).all<Link>(), permissions(store)])
  const byId = new Map(grants.map(g => [g.id, g]))
  const items = []
  let retired = 0
  for (const row of rows.results) {
    if (row.removed) { retired++; continue }
    const item = forecast(row, byId, asOf, end)
    if (item) items.push(item)
  }
  const rank = (status: string) => status === 'unknown' ? 2 : status === 'upcoming' ? 1 : 0
  items.sort((a, b) => rank(a.status) - rank(b.status)
    || (a.until ?? '').localeCompare(b.until ?? '') || a.id.localeCompare(b.id))

  // Refuse stale pages instead of skipping links when a refresh or expiry reorders the queue.
  const snapshot = await hash(new TextEncoder().encode(JSON.stringify([end, items.map(i => [i.id, i.revision, i.status, i.until])])))
  const start = cursor === undefined ? 0 : items.findIndex(i => cursor === snapshot + '.' + i.id)
  if (start < 0) throw new Refusal('Invalid or stale cursor. Restart with the horizon alone.')
  const next = items[start + limit]
  return { asOf, horizon: new Date(end).toISOString(), retired, total: items.length,
    items: items.slice(start, start + limit), nextCursor: next ? snapshot + '.' + next.id : null }
}
