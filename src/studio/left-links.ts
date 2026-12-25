import { isOwner } from './access.ts'
import { agentAdmission } from './agent/native.ts'
import { cancellation, closeCancelled, mailOf, unanswered, written, type Mail } from './proof/cancellation.ts'
import { now, sqlNow } from './proof/data.ts'
import { Refusal, Store, type Input } from './store.ts'

/** How long a customer who already opened the page can still finish once the owner ended its link. */
const FINISH = 86_400_000

/** Whether whoever made request `r` cannot open this studio any more. Their requests stay under their name. */
export const left = `NOT EXISTS (SELECT 1 FROM oa_operators o WHERE o.id=r.owner AND o.status='active' AND o.role IN ('owner','admin'))`
/** Whether link `l` still waits for the answer it was made for. Where a yes by mail or in a call is written down, the first
 *  page is where its customer takes that back, so it stays like one that was answered. */
const waits = `l.revoked_at IS NULL AND l.expires_at>${sqlNow} AND (l.review_id IS NOT NULL OR NOT ${written('l.request_id')})
  AND NOT EXISTS (SELECT 1 FROM proof_answers a WHERE a.request_id=l.request_id AND a.review_id IS l.review_id)`
const theirs = `l.request_id IN (SELECT r.id FROM proof_requests r WHERE ${left} AND r.id IN (SELECT value FROM json_each(?)))`

/** When each opened link of these requests closes, for a stop list: an older backup knows the later day from before the owner ended it. */
export const linkEnds = `SELECT l.id, l.expires_at AS at FROM proof_links l JOIN proof_requests r ON r.id=l.request_id
  WHERE l.revoked_at IS NULL AND l.opened_at IS NOT NULL AND ${left}`

/** What the owner sees of requests whose maker has gone: who was asked, whether a link still takes an answer, and what can be read. */
export async function leftLinks(store: Store) {
  if (!await isOwner(store)) return []
  const { results } = await store.db.prepare(`SELECT r.id, json_extract(r.specification,'$.participant.name') AS name,
      (SELECT display_name FROM oa_operators WHERE id=r.owner) AS askedBy, ${mailOf} AS mail,
      (EXISTS (SELECT 1 FROM proof_answers a WHERE a.request_id=r.id) OR EXISTS (SELECT 1 FROM proof_grants g WHERE g.request_id=r.id)) AS answered,
      max(l.expires_at) AS until, max(l.opened_at IS NOT NULL) AS opened, max(l.opened_at IS NULL OR l.expires_at>?) AS ends
    FROM proof_requests r LEFT JOIN proof_links l ON l.request_id=r.id AND ${waits} WHERE ${left}
    GROUP BY r.id HAVING until IS NOT NULL OR answered ORDER BY r.created_at DESC, r.rowid DESC`).bind(now() + FINISH)
    .all<{ id: string; name: string; askedBy: string | null; mail: Mail; answered: number; until: number | null; opened: number | null; ends: number | null }>()
  return results.map(({ until, answered, opened, ends, ...row }) => ({ ...row, answered: !!answered,
    // `ends` is false for a link that the owner already ended and that only lets its customer finish.
    link: until === null ? null : { until: new Date(until).toISOString(), opened: !!opened, ends: !!ends } }))
}

/** Ends the private links of these requests that wait for an answer and whose maker has gone. A customer who already opened
 *  the page can finish within a day. A page that was answered stays, because its customer takes permission back there. */
async function end(store: Store, requestIds: string[]) {
  const at = now(), ids = JSON.stringify(requestIds)
  await store.db.batch([
    // Cancelled as if whoever asked had done it: the customer reads that nothing is asked of them, and a restore keeps it.
    store.db.prepare(`INSERT INTO studio_records (id, kind, actor, created_at, body)
      SELECT 'cancelled_' || r.id, 'cancellation', ?, ?, json_object('requestId', r.id, 'at', ?) FROM proof_requests r
      WHERE ${left} AND r.id IN (SELECT value FROM json_each(?)) AND ${unanswered('r.id')} AND EXISTS (SELECT 1 FROM proof_links l WHERE l.request_id=r.id AND ${waits})
        AND NOT EXISTS (SELECT 1 FROM proof_links l WHERE l.request_id=r.id AND ${waits} AND l.opened_at IS NOT NULL) ON CONFLICT DO NOTHING`)
      .bind(store.actor, new Date(at).toISOString(), at, ids),
    store.db.prepare(`${closeCancelled} AND ${theirs}`).bind(ids),
    store.db.prepare(`UPDATE proof_links AS l SET revoked_at=? WHERE ${waits} AND l.opened_at IS NULL AND ${theirs}`).bind(at, ids),
    store.db.prepare(`UPDATE proof_links AS l SET expires_at=? WHERE ${waits} AND l.opened_at IS NOT NULL AND l.expires_at>? AND ${theirs}`).bind(at + FINISH, at + FINISH, ids),
  ])
}

/** Every such link in one act, as the owner does it in the studio. */
export async function endLeftLinks(store: Store, input: Input) {
  if (agentAdmission(input) || !await isOwner(store)) throw new Refusal('Only the installation owner can end the links of somebody who left', 403)
  await end(store, (await leftLinks(store)).flatMap(({ id, link }) => link ? [id] : []))
  return leftLinks(store)
}

/** One of them, for the owner or their agent, who name it as they name a request of their own. Null where nothing is open. */
export async function cancelLeft(store: Store, input: Input) {
  const open = (await leftLinks(store)).find(({ id, link }) => link && id === input.requestId)
  if (!open) return null
  await end(store, [open.id])
  const done = await cancellation(store.db, open.id)
  if (done) return { requestId: open.id, outcome: 'cancelled', state: 'cancelled', ...done }
  const until = (await leftLinks(store)).find(({ id }) => id === open.id)?.link?.until
  return until ? { requestId: open.id, outcome: 'ends_soon', until,
    means: 'The customer had opened the page and may be writing, so their link takes an answer until then and closes by itself. Nothing more is sent about this request.' }
    : { requestId: open.id, outcome: 'closed', means: 'The link that still waited is closed. What the customer answered before stays, and so does the page on which they can take it back.' }
}

/** What an agent of the owner reads of them each day. */
export async function leftOpen(store: Store, named: boolean) {
  const open = (await leftLinks(store)).filter(({ link }) => link?.ends)
  return open.length ? { leftOpen: {
    says: 'Whoever made these requests has no access here any more, and their private links still take an answer. Tell the owner, who ends all of them at the top of /app, or call proof.request.cancel with one requestId when they say so.',
    requests: open.map(({ id, name, askedBy, mail, link }) => ({ requestId: id, ...named && { participant: name }, askedBy, mail, opened: link!.opened, until: link!.until })),
  } } : {}
}

const reads = ['proof.request.status', 'proof.response.read', 'proof.response.original', 'rights.recorded']

/** The studio in which a request is read. The owner, or their agent within its scopes, reads one whose maker has gone where
 *  it was made, so that its answer is not lost with their access. Nothing is changed or sent there. */
export async function readFrom(store: Store, action: string, input: Input) {
  if (!reads.includes(action) || !await isOwner(store)) return store
  const row = await store.db.prepare(`SELECT r.owner FROM proof_requests r WHERE r.id=? AND r.owner<>? AND ${left}`)
    .bind(String(input.requestId), store.actor).first<{ owner: string }>()
  return row ? new Store(store.db, row.owner) : store
}
