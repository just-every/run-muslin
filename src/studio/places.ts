import { trace, type Cut } from './cuts.ts'
import { permissions } from './permissions.ts'
import { Store } from './store.ts'
import { plainPlace } from './place-name.ts'

/** What a customer reads about one place their words were put. `state` is a word for the page and never a guess. */
export interface Place {
  where: string
  channel: string
  since: string
  url: string | null
  state: 'shown' | 'recorded' | 'unknown' | 'closed' | 'to_remove' | 'asked' | 'removed'
}

const states: Record<string, Place['state']> = {
  available: 'shown', delivered: 'recorded', placed: 'recorded', blocked: 'closed',
  'removal required': 'to_remove', 'removal requested': 'asked', removed: 'removed',
}

/** Every place on record for the words, picture or recording this request brought in, newest first. It names no
 *  person who looks after a place and nothing about other customers. */
export async function customerPlaces(db: D1Database, origin: string, requestId: string): Promise<Place[]> {
  const store = new Store(db, 'customer-page')
  const [cuts, { results }] = await Promise.all([
    store.all<Cut & { custody?: { requestId: string } }>('cut'),
    db.prepare('SELECT asset_id AS id FROM studio_custody_assets WHERE request_id=?').bind(requestId).all<{ id: string }>(),
  ])
  const assets = new Set(results.map(({ id }) => id))
  // A use whose permission is gone no longer shows a grant. Its version still says whose words it holds.
  const theirs = new Set(cuts.filter(cut => cut.custody?.requestId === requestId).map(cut => cut.id))
  // Only the permissions of their own cards are read, with those of whatever else stands on the same card.
  const beside = cuts.filter(({ id, use }) => theirs.has(id) || use.assetIds.some(asset => assets.has(asset))).flatMap(cut => cut.use.assetIds)
  const grants = await permissions(store, [...new Set([...assets, ...beside])]), uses = await trace(store, undefined, grants)
  const given = new Set(grants.flatMap(grant => 'custody' in grant && grant.custody.requestId === requestId ? [grant.id] : []))
  return uses.filter(use => theirs.has(use.cutId) || use.grantIds.some(id => given.has(id))).map(use => ({
    where: plainPlace(use.destination), channel: use.channel, since: use.createdAt, url: use.url ? new URL(use.url, origin).href : null,
    state: states[use.status] ?? 'unknown',
  }))
}
