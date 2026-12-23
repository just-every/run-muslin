import { custodyGrants } from './custody-rights.ts'
import { noElsewhere } from './no-elsewhere.ts'
import type { Restriction } from './permissions.ts'
import type { ClosedUse, Noes } from './proof/terms.ts'
import { Store } from './store.ts'

/** What this studio knows of a person's noes beyond one request's page, for the proof module. */
export const noesHere = (db: D1Database): Noes => ({ elsewhere: noElsewhere(db), closed: closedUses(db) })

/** The uses of one customer that somebody closed here with `rights.record_withdrawal`, mostly because the customer took them
 *  back in a mail or a call. The record names a permission, and this says whose words and which use that was. */
export const closedUses = (db: D1Database) => async (requestId: string): Promise<ClosedUse[]> => {
  const { results } = await db.prepare(`SELECT c.asset_id AS id FROM studio_custody_assets c WHERE c.request_id=? AND EXISTS (SELECT 1 FROM studio_custody_assets o
    JOIN studio_ingredients i ON i.asset_id=o.asset_id JOIN studio_records w ON w.id=i.record_id AND w.kind='withdrawal' WHERE o.request_id=c.request_id)`)
    .bind(requestId).all<{ id: string }>()
  if (!results.length) return []
  const store = new Store(db, 'closed-uses')
  const [grants, events] = await Promise.all([custodyGrants(store, results.map(row => row.id)), store.all<Restriction>('withdrawal')])
  return grants.flatMap(({ id, custody, channels: [channel], publishers: [publisher], purposes: [purpose], audiences: [audience], territories: [territory] }) =>
    events.filter(event => event.grantId === id).map(event => ({ sourceId: custody.sourceId, at: Date.parse(event.at),
      scope: { channel, publisher, purpose, audience, territory } })))
}
