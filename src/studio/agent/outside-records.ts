import { noesHere } from '../closed-uses.ts'
import { trace } from '../cuts.ts'
import { addresses, contactKeys, people } from '../import-consent.ts'
import type { ImportState } from '../move/apply.ts'
import { recordedFor, stands, waits } from '../proof/rights.ts'
import { ended, NEWS } from '../withdrawals.ts'
import type { Store } from '../store.ts'
import { first, once } from './paging.ts'

/** What somebody wrote down here since a time about a customer's no or yes. Each row is one event of `muslin.outside.list`. */
export type RecordedEvent = {
  id: string; kind: 'no_by_letter' | 'no_in_import' | 'yes_by_mail' | 'use_ended'; at: number; waits: boolean
  open: { tool: string; args: Record<string, string> }
}
type Written = { id: string; requestId: string; source: string | null; at: number }
type Placed = Written & { used: number }
type Restricted = { id: string; assetId: string; requestId: string | null; at: number; used: number }
type Refused = { id: string; at: number; body: string; assetId: string | null }

const placed = (request: string) => `EXISTS (SELECT 1 FROM studio_custody_assets c JOIN studio_ingredients i ON i.asset_id=c.asset_id
  JOIN studio_records p ON p.id=i.record_id AND p.kind='placement' WHERE c.request_id=${request})`
// A later no, or a later yes that a person stands behind, takes the place of a record about the same use.
const replaced = `EXISTS (SELECT 1 FROM proof_grants n WHERE n.request_id=g.request_id AND n.subject=g.subject AND n.scope_key=g.scope_key
  AND n.version>g.version AND (json_extract(n.evidence,'$.outcome')='declined' OR EXISTS (SELECT 1 FROM proof_grant_confirmations WHERE grant_id=n.id)))`
const tookAllBack = `EXISTS (SELECT 1 FROM proof_answers o JOIN proof_withdrawals w ON w.answer_id=o.id
  WHERE o.request_id=g.request_id AND w.choice='private_intake' AND json_extract(w.request,'$.type')='withdraw')`
const written = (columns: string, where: string) => `SELECT g.id, g.request_id AS requestId, s.id AS source, g.created_at AS at ${columns}
  FROM proof_grants g CROSS JOIN proof_requests r ON r.id=g.request_id LEFT JOIN proof_sources s ON s.id=substr(g.subject,8)
  WHERE g.created_at>=? AND g.subject GLOB 'source:*' AND r.owner=? AND NOT ${replaced} AND ${where}
  ORDER BY g.created_at, g.rowid LIMIT ? OFFSET ?`
/** The words of the index `proof_grants_ends`. */
const endsAt = "json_extract(g.evidence,'$.scope.endsAt')"
// An end counts for a yes that counts: one from the page, or one that a person stands behind, also in an earlier record of the same use.
const endings = `SELECT g.id, g.request_id AS requestId, s.id AS source, max(unixepoch(${endsAt},'subsec')*1000, g.created_at) AS at, ${placed('g.request_id')} AS used
  FROM (SELECT id AS due FROM proof_grants g WHERE json_extract(g.evidence,'$.outcome')='granted' AND ${endsAt}>=?1 AND ${endsAt}<=?2
      UNION SELECT id FROM proof_grants g WHERE created_at>=?3 AND json_extract(g.evidence,'$.outcome')='granted' AND ${endsAt}<?1)
    CROSS JOIN proof_grants g ON g.id=due CROSS JOIN proof_requests r ON r.id=g.request_id CROSS JOIN proof_sources s ON s.id=substr(g.subject,8)
  WHERE g.subject GLOB 'source:*' AND r.owner=?4 AND NOT ${replaced} AND NOT ${tookAllBack}
    AND (s.answer_id IS NOT NULL OR EXISTS (SELECT 1 FROM proof_grants n JOIN proof_grant_confirmations c ON c.grant_id=n.id
      WHERE n.request_id=g.request_id AND n.subject=g.subject AND n.scope_key=g.scope_key AND n.version<=g.version))
  ORDER BY at, g.rowid LIMIT ?5 OFFSET ?6`
// Closed for one card, a use is closed for every card with the same words, so all of theirs count.
const closed = `SELECT w.id, w.at, w.assetId, o.request_id AS requestId, ${placed('o.request_id')} OR EXISTS (SELECT 1 FROM studio_ingredients i
    JOIN studio_records p ON p.id=i.record_id AND p.kind='placement' WHERE i.asset_id=w.assetId) AS used
  FROM (SELECT id, rowid AS place, created_at, json_extract(body,'$.assetId') AS assetId, unixepoch(created_at,'subsec')*1000 AS at
      FROM studio_records WHERE kind='withdrawal' AND created_at>=?) w
    LEFT JOIN studio_custody_assets o ON o.asset_id=w.assetId ORDER BY w.created_at, w.place LIMIT ? OFFSET ?`
const importNoes = `SELECT n.id, n.at, i.body, a.id AS assetId FROM studio_import_noes n CROSS JOIN studio_import i ON i.id=n.record_id
  LEFT JOIN studio_library_assets a ON a.source='import:'||i.id WHERE n.at>=? ORDER BY n.at, n.id LIMIT ? OFFSET ?`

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
  const now = Date.now(), week = now - NEWS, known = noesHere(store.db)
  // Where a copy stands now needs the whole ledger, so it is read only when something that ended was placed somewhere.
  const ledger = once(() => copies(store))
  /** Listed while a copy is still up, and otherwise for a week, unless everything is down already. */
  const over = async (at: number, about: string[]) => {
    const { left, down } = about.length ? await ledger() : { left: new Set<string>(), down: new Set<string>() }
    const waits = about.some(id => left.has(id))
    return waits || !about.some(id => down.has(id)) && at > week ? { waits } : null
  }
  const rows = async <Row>(sql: string, ...values: (string | number)[]) => (await store.db.prepare(sql).bind(...values).all<Row>()).results
  const each = <Row>(tell: (row: Row) => Promise<RecordedEvent | null>) => async (found: Row[]) =>
    (await Promise.all(found.map(tell))).filter(event => event !== null)
  // A no that a stop list brought back can be about a letter that is not here. Its request still is.
  const read = (requestId: string, sourceId: string | null): RecordedEvent['open'] => sourceId === null
    ? { tool: 'muslin.proof.request.status', args: { requestId } } : { tool: 'muslin.proof.rights.inspect', args: { requestId, sourceId } }
  const since = new Date(from).toISOString(), today = new Date(now).toISOString()
  const confirmed = 'EXISTS (SELECT 1 FROM proof_grant_confirmations WHERE grant_id=g.id)'

  return (await Promise.all([
    first(limit, (count, skip) => rows<Placed>(written(`, ${placed('g.request_id')} AS used`, "json_extract(g.evidence,'$.outcome')='declined'"), from, store.actor, count, skip),
      each(async ({ id, requestId, source, at, used }) => {
        const listed = await over(at, used ? [requestId] : [])
        return listed && { id, kind: 'no_by_letter', at, ...listed, open: read(requestId, source) }
      })),
    // Nobody but a person can say that a yes by mail is real, so it waits until one has. The studio decides by the same rule.
    first(limit, (count, skip) => rows<Written>(written('', `json_extract(g.evidence,'$.outcome')='granted' AND NOT ${tookAllBack} AND (g.created_at>${week} OR NOT ${confirmed})`),
      from, store.actor, count, skip), async (found): Promise<RecordedEvent[]> => {
      const recorded = await recordedFor(store.db, store.actor, [...new Set(found.map(row => row.requestId))], known)
      return found.flatMap(({ id, requestId, source, at }) => {
        const record = recorded(requestId).find(({ recordId }) => recordId === id)
        return record && (waits(record) || stands(record) && record.confirmed && !record.shortens)
          ? [{ id, kind: 'yes_by_mail', at, waits: !record.confirmed, open: read(requestId, source) }] : []
      })
    }),
    first(limit, (count, skip) => rows<Placed>(endings, since, today, from, store.actor, count, skip), each(async ({ id, requestId, source, at, used }) => {
      const listed = await over(at, used ? [requestId] : [])
      return listed && { id: id + ':ended', kind: 'use_ended', at, ...listed, open: read(requestId, source) }
    })),
    first(limit, (count, skip) => rows<Restricted>(closed, since, count, skip), each(async ({ id, assetId, requestId, at, used }) => {
      const listed = await over(at, used ? [assetId, ...requestId ? [requestId] : []] : [])
      return listed && { id, kind: 'use_ended', at, ...listed, open: { tool: 'muslin.grant.find', args: { assetId } } }
    })),
    first(limit, (count, skip) => rows<Refused>(importNoes, from, count, skip), each(async ({ id, at, body, assetId }) => {
      const { left, down } = await ledger()
      const listed = await over(at, [...assetId ? [assetId] : [], ...left.size || down.size ? await requestsTo(store, body) : []])
      return listed && { id, kind: 'no_in_import', at, ...listed,
        open: { tool: 'muslin.asset.search', args: { query: (JSON.parse(body) as ImportState).source.id } } }
    })),
  ])).flat()
}
