import { trace } from '../cuts.ts'
import { addresses, contactKeys, people } from '../import-consent.ts'
import type { ImportState } from '../move/apply.ts'
import { ended, NEWS } from '../withdrawals.ts'
import type { Store } from '../store.ts'

/** What somebody wrote down here since a time about a customer's no or yes. Each row is one event of `muslin.outside.list`. */
export type RecordedEvent = {
  id: string; kind: 'no_by_letter' | 'no_in_import' | 'yes_by_mail' | 'use_ended'; at: number; waits: boolean
  open: { tool: string; args: Record<string, string> }
}
type Written = { id: string; requestId: string; source: string; at: number; outcome: 'granted' | 'declined'; confirmed: number; used: number }
type Ended = { id: string; requestId: string; source: string; at: number; used: number }
type Restricted = { id: string; assetId: string; at: number; used: number }
type Refused = { id: string; at: number; body: string; assetId: string | null }

const placed = `EXISTS (SELECT 1 FROM studio_custody_assets c JOIN studio_ingredients i ON i.asset_id=c.asset_id
  JOIN studio_records p ON p.id=i.record_id AND p.kind='placement' WHERE c.request_id=g.request_id)`
// A later no, or a later yes that a person stands behind, takes the place of a record about the same use.
const replaced = `EXISTS (SELECT 1 FROM proof_grants n WHERE n.request_id=g.request_id AND n.subject=g.subject AND n.scope_key=g.scope_key
  AND n.version>g.version AND (json_extract(n.evidence,'$.outcome')='declined' OR EXISTS (SELECT 1 FROM proof_grant_confirmations WHERE grant_id=n.id)))`
const tookAllBack = `EXISTS (SELECT 1 FROM proof_answers o JOIN proof_withdrawals w ON w.answer_id=o.id
  WHERE o.request_id=g.request_id AND w.choice='private_intake' AND json_extract(w.request,'$.type')='withdraw')`
/** The words of the index `proof_grants_ends`. */
const endsAt = "json_extract(g.evidence,'$.scope.endsAt')"

/** What still has to be taken down, and what is down already, by request and by original. */
async function copies(store: Store) {
  const [uses, { results }] = await Promise.all([trace(store),
    store.db.prepare('SELECT asset_id AS id, request_id AS requestId FROM studio_custody_assets').all<{ id: string; requestId: string }>()])
  const requests = new Map(results.map(({ id, requestId }) => [id, requestId]))
  const about = (statuses: string[]) => new Set(uses.filter(use => statuses.includes(use.status))
    .flatMap(use => use.use.assetIds.flatMap(id => [id, requests.get(id) ?? []].flat())))
  return { left: about(ended), down: about(['removed']) }
}

/** The requests to the people an imported record names. Read only when something is left up. */
async function requestsTo(store: Store, body: string) {
  const named = new Set(people(JSON.parse(body) as ImportState).flatMap(addresses))
  const { results } = await store.db.prepare(`SELECT id, json_extract(specification,'$.participant.contact') AS contact FROM proof_requests WHERE owner=?`)
    .bind(store.actor).all<{ id: string; contact: string | null }>()
  return results.filter(({ contact }) => contactKeys(contact ?? '').some(address => named.has(address))).map(({ id }) => id)
}

/** A no by letter or in an import, a yes by mail and a use that ended. Each query starts at an index by time. */
export async function outsideRecords(store: Store, from: number, limit: number): Promise<RecordedEvent[]> {
  const now = Date.now()
  const [written, dated, restricted, refused] = await Promise.all([
    store.db.prepare(`SELECT g.id, g.request_id AS requestId, s.id AS source, g.created_at AS at, json_extract(g.evidence,'$.outcome') AS outcome,
        EXISTS (SELECT 1 FROM proof_grant_confirmations WHERE grant_id=g.id) AS confirmed, ${placed} AS used
      FROM proof_grants g CROSS JOIN proof_requests r ON r.id=g.request_id CROSS JOIN proof_sources s ON s.id=substr(g.subject,8)
      WHERE g.created_at>=? AND g.subject GLOB 'source:*' AND r.owner=? AND NOT ${replaced}
        AND (json_extract(g.evidence,'$.outcome')='declined' OR NOT ${tookAllBack} AND (s.answer_id IS NULL OR EXISTS (SELECT 1 FROM proof_grants n
          WHERE n.request_id=g.request_id AND n.subject=g.subject AND n.scope_key=g.scope_key AND n.version<g.version AND json_extract(n.evidence,'$.outcome')='declined')))
      ORDER BY g.created_at, g.rowid LIMIT ?`).bind(from, store.actor, limit).all<Written>(),
    store.db.prepare(`SELECT g.id, g.request_id AS requestId, s.id AS source, max(unixepoch(${endsAt},'subsec')*1000, g.created_at) AS at, ${placed} AS used
      FROM (SELECT id AS due FROM proof_grants g WHERE json_extract(g.evidence,'$.outcome')='granted' AND ${endsAt}>=?1 AND ${endsAt}<=?2
          UNION SELECT id FROM proof_grants g WHERE created_at>=?3 AND json_extract(g.evidence,'$.outcome')='granted' AND ${endsAt}<?1)
        CROSS JOIN proof_grants g ON g.id=due CROSS JOIN proof_requests r ON r.id=g.request_id CROSS JOIN proof_sources s ON s.id=substr(g.subject,8)
      WHERE g.subject GLOB 'source:*' AND r.owner=?4 AND NOT ${replaced} AND NOT ${tookAllBack}
        AND (s.answer_id IS NOT NULL OR EXISTS (SELECT 1 FROM proof_grant_confirmations WHERE grant_id=g.id))
      ORDER BY at LIMIT ?5`).bind(new Date(from).toISOString(), new Date(now).toISOString(), from, store.actor, limit).all<Ended>(),
    store.db.prepare(`SELECT w.id, json_extract(w.body,'$.assetId') AS assetId, unixepoch(w.created_at,'subsec')*1000 AS at,
        EXISTS (SELECT 1 FROM studio_ingredients i JOIN studio_records p ON p.id=i.record_id AND p.kind='placement'
          WHERE i.asset_id=json_extract(w.body,'$.assetId')) AS used
      FROM studio_records w WHERE w.kind='withdrawal' AND w.created_at>=? ORDER BY w.created_at LIMIT ?`)
      .bind(new Date(from).toISOString(), limit).all<Restricted>(),
    store.db.prepare(`SELECT n.id, n.at, i.body, a.id AS assetId FROM studio_import_noes n CROSS JOIN studio_import i ON i.id=n.record_id
      LEFT JOIN studio_library_assets a ON a.source='import:'||i.id WHERE n.at>=? ORDER BY n.at LIMIT ?`).bind(from, limit).all<Refused>(),
  ])
  // Where a copy stands now needs the whole ledger, so it is read only when something that ended was placed somewhere.
  const needed = refused.results.length > 0 || [written, dated, restricted].some(({ results }) => results.some(row => row.used))
  const { left, down } = needed ? await copies(store) : { left: new Set<string>(), down: new Set<string>() }
  /** Listed while a copy is still up, and otherwise for a week, unless everything is down already. */
  const over = (at: number, about: string[]) => {
    const waits = about.some(id => left.has(id))
    return waits || !about.some(id => down.has(id)) && at > now - NEWS ? { waits } : null
  }
  const read = (requestId: string, sourceId: string) => ({ tool: 'muslin.proof.rights.inspect', args: { requestId, sourceId } })
  const imported = await Promise.all(refused.results.map(async ({ id, at, body, assetId }): Promise<RecordedEvent[]> => {
    const listed = over(at, [...assetId ? [assetId] : [], ...left.size || down.size ? await requestsTo(store, body) : []])
    return listed ? [{ id, kind: 'no_in_import', at, ...listed,
      open: { tool: 'muslin.asset.search', args: { query: (JSON.parse(body) as ImportState).source.id } } }] : []
  }))
  return [
    ...written.results.flatMap(({ id, requestId, source, at, outcome, confirmed, used }): RecordedEvent[] => {
      const open = read(requestId, source)
      // Nobody but a person can say that a yes by mail is real, so it waits until one has.
      if (outcome === 'granted') return !confirmed || at > now - NEWS ? [{ id, kind: 'yes_by_mail', at, waits: !confirmed, open }] : []
      const listed = over(at, used ? [requestId] : [])
      return listed ? [{ id, kind: 'no_by_letter', at, ...listed, open }] : []
    }),
    ...dated.results.flatMap(({ id, requestId, source, at, used }): RecordedEvent[] => {
      const listed = over(at, used ? [requestId] : [])
      return listed ? [{ id: id + ':ended', kind: 'use_ended', at, ...listed, open: read(requestId, source) }] : []
    }),
    ...restricted.results.flatMap(({ id, assetId, at, used }): RecordedEvent[] => {
      const listed = over(at, used ? [assetId] : [])
      return listed ? [{ id, kind: 'use_ended', at, ...listed, open: { tool: 'muslin.grant.find', args: { assetId } } }] : []
    }),
    ...imported.flat(),
  ]
}
