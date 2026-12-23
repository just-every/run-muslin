import { custodyGrants, type CustodyGrant } from './custody-rights.ts'
import { noElsewhere } from './no-elsewhere.ts'
import type { Restriction } from './permissions.ts'
import { byRequest } from './proof/records.ts'
import { sameUse, type ClosedUse, type Noes, type Use } from './proof/terms.ts'
import { Store } from './store.ts'

/** What this studio knows of a person's noes beyond one request's page, for the proof module. */
export const noesHere = (db: D1Database): Noes => ({ elsewhere: noElsewhere(db), closed: closedUses(db) })

type Closed = ClosedUse & { requestId: string; receiptId: string }

const useOf = ({ channels: [channel], publishers: [publisher], purposes: [purpose], audiences: [audience], territories: [territory] }: CustodyGrant): Use =>
  ({ channel, publisher, purpose, audience, territory })

/** The use of a customer that one `rights.record_withdrawal` closed. It names a permission. A review of the finished piece
 *  gives that permission another ID, and then the card and the channel say which one it was. */
export function closedBy(event: Pick<Restriction, 'grantId' | 'assetId' | 'channel' | 'at'>, grants: CustodyGrant[]): Closed[] {
  const named = grants.filter(grant => grant.id === event.grantId)
  const about = named.length ? named : grants.filter(grant => grant.assetId === event.assetId && (event.channel === '*' || grant.channels.includes(event.channel)))
  return about.map(grant => {
    const { requestId, sourceId, receiptId } = grant.custody
    return { requestId, sourceId, receiptId, at: Date.parse(event.at), scope: useOf(grant) }
  })
}

/** Whether a use the customer took back ends this yes. It ends every yes to that use they gave before under the same
 *  request, on any card, on their page or in a mail. The same mail written down again is for a person to judge, so that
 *  one counts from the day it was written down. */
export function endsYes(closed: Closed, grant: CustodyGrant) {
  // Words from a mail have no receipt of their own, so their source stands in for it.
  const { requestId, sourceId, receiptId } = grant.custody, again = closed.sourceId === sourceId && receiptId === sourceId
  return closed.requestId === requestId && sameUse(closed.scope, useOf(grant)) &&
    closed.at >= Date.parse(again ? grant.recordedAt : grant.givenAt)
}

/** The uses of a customer that somebody closed here with `rights.record_withdrawal`, mostly because the customer took them
 *  back in a mail or a call. */
export const closedUses = (db: D1Database) => async (requestIds: string[]): Promise<(requestId: string) => ClosedUse[]> => {
  const { results } = await db.prepare(`SELECT DISTINCT c.asset_id AS id FROM studio_custody_assets c JOIN studio_ingredients i ON i.asset_id=c.asset_id
    JOIN studio_records w ON w.id=i.record_id AND w.kind='withdrawal' WHERE c.request_id IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(requestIds)).all<{ id: string }>()
  if (!results.length) return () => []
  const store = new Store(db, 'closed-uses')
  const [grants, events] = await Promise.all([custodyGrants(store, results.map(row => row.id)), store.all<Restriction>('withdrawal')])
  return byRequest(events.flatMap(event => closedBy(event, grants)).map(({ requestId, ...use }) => ({ request_id: requestId, ...use })))
}
