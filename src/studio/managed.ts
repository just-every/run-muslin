import { recordOrigin } from './origin.ts'
import { visitLink, type Cut, type Placement } from './cuts.ts'
import { evaluate, type Grant, type Use } from './rights/index.ts'
import { instant } from './rights/grant.ts'
import { permissions, requireUse } from './permissions.ts'
import { campaign } from './campaign.ts'
import { field, Refusal, type Input, type Row, type Store } from './store.ts'

type Release = Pick<Placement, 'cutId' | 'digest' | 'grantIds' | 'use'> & { revision: number }
export type LinkChange = Release & { placementId: string }

export class LinkConflict extends Refusal {
  constructor(readonly revision: number) {
    super('Managed link changed. Read placement.find before publishing another revision.', 409)
  }
}

// A selection can outlast its authority. Check only the grant versions bound to
// this release, including when a second grant still covers the same ingredient.
function authorization(grants: Grant[], use: Use, from: string, selectedUntil: string | null,
  superseded: boolean, now: string) {
  const atRelease = evaluate(grants, use, from)
  if (!atRelease.allowed) return null

  const loss = firstLoss(grants, use, instant(from), instant(selectedUntil ?? now))
  if (loss) return { from, until: loss.until, endedBy: 'rights', grantIdsAtStart: atRelease.grantIds }
  return { from, until: selectedUntil, endedBy: superseded ? 'superseded' : selectedUntil ? 'removed' : null,
    grantIdsAtStart: atRelease.grantIds }
}

// Coverage can only lapse at an end or withdrawal. Recheck the whole use
// there because another bound grant may still cover the same ingredient.
export function firstLoss(grants: Grant[], use: Use, start: number, limit: number) {
  const boundaries = new Set<number>()
  for (const grant of grants) {
    if (grant.endsAt) boundaries.add(instant(grant.endsAt))
    for (const event of grant.withdrawals ?? []) boundaries.add(instant(event.at))
  }
  for (const time of [...boundaries].sort((a, b) => a - b)) {
    if (!(time > start && time <= limit)) continue
    const until = new Date(time).toISOString()
    const check = evaluate(grants, use, until)
    if (!check.allowed) return { until, reasons: check.reasons }
  }
  return null
}

// The immutable placement is revision one, including for links issued before tracking changes.
export function managedReceipt(p: Row<Placement>, changes: Row<LinkChange>[], cuts: Map<string, Row<Cut>>,
  grants: Grant[], removedAt: string | null, now: string) {
  const releases = [{ ...p, revision: 1 }, ...changes]
  const history = releases.map(({ revision, cutId, digest, grantIds, createdAt, actor, use }, index) => {
    const cut = cuts.get(cutId)
    const next = releases[index + 1]
    const selectedUntil = next?.createdAt ?? removedAt
    const bound = grants.filter(g => grantIds.includes(g.id))
    const { allowed, grantIds: active } = evaluate(bound, use, now)
    return { revision, cutId, digest, grantIds, createdAt, actor, selectedUntil,
      format: cut?.format, width: cut?.width ?? cut?.manifest?.size.width,
      height: cut?.height ?? cut?.manifest?.size.height, briefId: cut?.briefId || undefined, editId: cut?.editId,
      authorization: authorization(bound, use, createdAt, selectedUntil, !!next, now),
      rightsNow: { allowed, grantIds: active } }
  })
  const { revision, cutId, digest, grantIds, use } = releases[releases.length - 1]
  return { ...p, revision, cutId, digest, grantIds, use, history, removedAt }
}

export async function linkState(store: Store, id: string) {
  const row = await store.db.prepare(`SELECT
    (SELECT body FROM studio_records WHERE kind='managed-revision' AND json_extract(body,'$.placementId')=?
      ORDER BY json_extract(body,'$.revision') DESC LIMIT 1) AS latest,
    EXISTS(SELECT 1 FROM studio_records WHERE kind='removal' AND json_extract(body,'$.placementId')=?) AS removed`).bind(id, id)
    .first<{ latest: string | null; removed: number }>()
  if (!row) throw new Refusal('Managed link unavailable', 410)
  const latest: LinkChange | null = row.latest ? JSON.parse(row.latest) : null
  return { latest, revision: latest?.revision ?? 1, removed: !!row.removed }
}

// A closed link cannot reopen. Concurrent operators and lost replies must all
// find the first receipt, including one written by an earlier Worker.
export async function removeManaged(store: Store, p: Row<Placement>) {
  const id = crypto.randomUUID(), createdAt = new Date().toISOString()
  const record = { placementId: p.id, evidence: 'Managed access disabled' }
  const match = "kind='removal' AND json_extract(body,'$.placementId')=?"
  const insert = store.db.prepare(`INSERT INTO studio_records(id,kind,actor,created_at,body)
    SELECT ?,'removal',?,?,? FROM studio_records WHERE kind='placement' AND id=?
    AND NOT EXISTS (SELECT 1 FROM studio_records WHERE ${match})`)
    .bind(id, store.actor, createdAt, JSON.stringify(record), p.id, p.id)
  const event = store.transition?.('removal', id, record, createdAt, true)
  const ingredients = store.db.prepare(`INSERT INTO studio_ingredients(record_id,asset_id)
    SELECT ?,asset_id FROM studio_ingredients WHERE record_id=? AND EXISTS(SELECT 1 FROM studio_records WHERE id=?)
    ON CONFLICT(record_id,asset_id) DO NOTHING`).bind(id, p.id, id)
  const [written] = await store.commit([insert, ...(event ? [event] : []), ingredients])
  if (written.meta.changes) return { ...record, id, actor: store.actor, createdAt }
  const first = await store.db.prepare(`SELECT id FROM studio_records WHERE ${match} ORDER BY created_at,rowid LIMIT 1`)
    .bind(p.id).first<string>('id')
  if (!first) throw new Refusal('The placement changed. Check placement.find before retrying.', 409)
  return store.get<typeof record>('removal', first)
}

export async function managedTarget(store: Store, input: Input) {
  const id = field(input, 'placementId')
  const p = await store.get<Placement>('placement', id)
  if (p.kind !== 'managed' || p.deliveryId) throw new Refusal('Select a managed link without an external controller')
  if (!Number.isSafeInteger(input.expectedRevision) || Number(input.expectedRevision) < 1) throw new Refusal('Supply expectedRevision from placement.find')
  const state = await linkState(store, id)
  if (state.removed) throw new Refusal('Managed link permanently removed', 410)
  if (state.revision !== input.expectedRevision) throw new LinkConflict(state.revision)
  const tags = campaign(input)
  if (input.destination !== undefined && input.destination !== p.destination ||
      input.controller !== undefined && input.controller !== p.controller ||
      tags.campaignId !== undefined && tags.campaignId !== p.campaignId ||
      tags.utm !== undefined && JSON.stringify(tags.utm) !== JSON.stringify(p.utm) ||
      input.href != null && input.href !== p.href ||
      input.url !== undefined || input.deliveryId !== undefined || input.grantId !== undefined)
    throw new Refusal('Keep the managed destination, controller, URL, href and campaign unchanged')
  if (await store.db.prepare(`SELECT 1 FROM studio_records t, json_each(t.body,'$.parts') part
    WHERE t.kind='tour' AND part.value=? LIMIT 1`).bind(id).first())
    throw new Refusal('Publish a new walkthrough to change its steps')
  return { p, ...state }
}

function linkScope(cut: Cut) {
  const { assetIds, channel, publisher, audience, purpose, territory } = cut.use
  return [assetIds, channel, publisher, audience, purpose, territory, cut.format, cut.mime ?? 'image/png',
    cut.width ?? cut.manifest?.size.width, cut.height ?? cut.manifest?.size.height]
}

export async function changeLink(store: Store, target: Awaited<ReturnType<typeof managedTarget>>,
  old: Row<Cut>, cut: Row<Cut>) {
  const { p, revision } = target
  if (JSON.stringify(linkScope(old)) !== JSON.stringify(linkScope(cut)))
    throw new Refusal('Keep the managed source, use, format and dimensions unchanged')
  if (old.id === cut.id) throw new Refusal('This cut is already current')
  await store.bytes(cut.id, cut.digest)
  const grants = await permissions(store)
  const active = [old, cut].flatMap(c => requireUse(grants.filter(g => c.grantIds.includes(g.id)), c.use).grantIds)
  const change: LinkChange = { placementId: p.id, revision: revision + 1, cutId: cut.id,
    digest: cut.digest, grantIds: cut.grantIds, use: cut.use }
  const id = crypto.randomUUID(), at = new Date().toISOString()
  // Compare and append in one write. A concurrent swap, removal or withdrawal wins
  // even if it happened after the agent inspection or while checking the output.
  const insert = store.db.prepare(`INSERT INTO studio_records(id,kind,actor,created_at,body)
    SELECT ?, 'managed-revision', ?, ?, ? FROM studio_records WHERE id=? AND kind='placement'
    AND (SELECT count(*) FROM studio_records WHERE kind='managed-revision' AND json_extract(body,'$.placementId')=?)=?
    AND NOT EXISTS (SELECT 1 FROM studio_records WHERE kind='removal' AND json_extract(body,'$.placementId')=?)
    AND NOT EXISTS (SELECT 1 FROM studio_records WHERE kind='withdrawal' AND json_extract(body,'$.channel') IN ('*',?)
      AND json_extract(body,'$.grantId') IN (SELECT value FROM json_each(?)))`)
    .bind(id, store.actor, at, JSON.stringify(change), p.id, p.id, revision - 1, p.id, p.channel, JSON.stringify(active))
  const event = store.transition?.('managed-revision', id, change, at)
  // A contribution adds its request to the index by itself, so the request goes in first, as in Store.save.
  const ingredients = store.db.prepare(`INSERT INTO studio_ingredients(record_id,asset_id)
    SELECT ?,asset_id FROM studio_ingredients WHERE record_id=? AND EXISTS(SELECT 1 FROM studio_records WHERE id=?)
    ORDER BY asset_id LIKE 'proof:%' DESC`)
    .bind(id, p.id, id)
  const [written] = await store.commit([insert, ...(event ? [event] : []), ingredients])
  if (!written.meta.changes) {
    const state = await linkState(store, p.id)
    if (state.revision !== revision) throw new LinkConflict(state.revision)
    throw new Refusal('The placement or its rights changed. Check placement.find before retrying.', 409)
  }
  await recordOrigin(store, p.id, change.revision, 'publish', at)
  return { ...p, ...change, url: '/share/' + p.id, ...visitLink(p), previousCutId: old.id, previousDigest: old.digest,
    changedAt: at, changedBy: store.actor }
}
