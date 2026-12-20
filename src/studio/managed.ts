import type { Cut, Placement } from './cuts.ts'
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

// The immutable placement is revision one, including for links issued before tracking changes.
export function managedReceipt(p: Row<Placement>, changes: Row<LinkChange>[]) {
  const releases = [{ ...p, revision: 1 }, ...changes]
  const history = releases.map(({ revision, cutId, digest, grantIds, createdAt, actor }) =>
    ({ revision, cutId, digest, grantIds, createdAt, actor }))
  const { revision, cutId, digest, grantIds, use } = releases[releases.length - 1]
  return { ...p, revision, cutId, digest, grantIds, use, history }
}

export async function linkState(store: Store, id: string) {
  const row = await store.db.prepare(`SELECT
    (SELECT body FROM studio_records WHERE kind='managed-revision' AND json_extract(body,'$.placementId')=?
      ORDER BY rowid DESC LIMIT 1) AS latest,
    EXISTS(SELECT 1 FROM studio_records WHERE kind='removal' AND json_extract(body,'$.placementId')=?) AS removed`).bind(id, id)
    .first<{ latest: string | null; removed: number }>()
  if (!row) throw new Refusal('Managed link unavailable', 410)
  const latest: LinkChange | null = row.latest ? JSON.parse(row.latest) : null
  return { latest, revision: latest?.revision ?? 1, removed: !!row.removed }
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
      input.url !== undefined || input.deliveryId !== undefined || input.grantId !== undefined)
    throw new Refusal('Keep the managed destination, controller, URL and campaign unchanged')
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
  const ingredients = store.db.prepare(`INSERT INTO studio_ingredients(record_id,asset_id)
    SELECT ?,asset_id FROM studio_ingredients WHERE record_id=? AND EXISTS(SELECT 1 FROM studio_records WHERE id=?)`)
    .bind(id, p.id, id)
  const [written] = await store.db.batch([insert, ...(event ? [event] : []), ingredients])
  if (!written.meta.changes) {
    const state = await linkState(store, p.id)
    if (state.revision !== revision) throw new LinkConflict(state.revision)
    throw new Refusal('The placement or its rights changed. Check placement.find before retrying.', 409)
  }
  return { ...p, ...change, url: '/share/' + p.id, previousCutId: old.id, previousDigest: old.digest,
    changedAt: at, changedBy: store.actor }
}
