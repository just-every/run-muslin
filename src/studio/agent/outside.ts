import { outsideTool, type OutsideEvent, type ToolDefinition } from '../../modules/agent-door/index.ts'
import { pageStops, pageStopsOfErased } from '../letters/stops.ts'
import type { Store } from '../store.ts'
import { leftByNo, NEWS, repeated, withdrawals } from '../withdrawals.ts'
import { executeAs, type Execute } from './native.ts'
import { outsideRecords } from './outside-records.ts'
import { first, once } from './paging.ts'

type Query = { since: string; limit: number }
type Answer = { id: string; requestId: string; reviewId: string | null; at: number; outcome: keyof typeof kinds }
type Withdrawal = { id: string; requestId: string; reviewId: string | null; at: number; type: 'withdraw' | 'narrow'; used: number; renewed: number }

const kinds = { returned: 'wrote', confirmed: 'confirmed', changes_requested: 'asked_for_changes', declined: 'declined' }

const event = (row: Answer | Withdrawal, kind: string, waits: boolean): OutsideEvent => ({
  id: row.id, kind, at: new Date(row.at).toISOString(), waits,
  // This one read shows the words of an answer and every withdrawal of it.
  open: { tool: 'muslin.proof.response.read', args: { requestId: row.requestId, ...row.reviewId && { reviewId: row.reviewId } } },
})

/** What customers did on their private pages since a time, and what was written down of them, without a word of theirs.
 *  CROSS JOIN keeps each query on its time index. Who takes everything back asks to stop too: that wakes an agent soonest. */
export async function outside(store: Store, { since, limit }: Query): Promise<OutsideEvent[]> {
  const from = Date.parse(since)
  // Where a copy stands now needs the whole ledger, so it is read only when a withdrawal can have ended one.
  const placed = once(async () => new Map((await withdrawals(store, { owner: store.actor })).map(row => [row.id, row])))
  const recent = new Date(Math.max(from, Date.now() - NEWS)).toISOString()
  const [stopped, given, recorded, noMail, noMailOfErased] = await Promise.all([
    first(limit, async (count, skip) => (await store.db.prepare(`SELECT w.id, a.request_id AS requestId, a.review_id AS reviewId, w.created_at AS at, json_extract(w.request,'$.type') AS type,
        w.choice='private_intake' OR EXISTS (SELECT 1 FROM studio_custody_assets c JOIN studio_ingredients i ON i.asset_id=c.asset_id
          JOIN studio_records p ON p.id=i.record_id AND p.kind='placement' WHERE c.request_id=a.request_id) AS used,
        EXISTS (SELECT 1 FROM proof_reviews v WHERE v.request_id=a.request_id AND v.created_at>w.created_at) AS renewed
      FROM proof_withdrawals w CROSS JOIN proof_answers a ON a.id=w.answer_id CROSS JOIN proof_requests r ON r.id=a.request_id
      WHERE w.created_at>=? AND r.owner=? AND NOT ${repeated} ORDER BY w.created_at, w.rowid LIMIT ? OFFSET ?`)
      .bind(from, store.actor, count, skip).all<Withdrawal>()).results, async rows => {
      const known = rows.some(row => row.used) ? await placed() : null
      return rows.flatMap(row => {
        const uses = row.used ? known?.get(row.id) : undefined, waits = !!uses?.left.length || row.type === 'narrow' && !row.renewed
        return waits || !uses?.down.length && row.at > Date.now() - NEWS ? [event(row, 'asked_to_stop', waits)] : []
      })
    }),
    // An answer leaves once it was used, or once everything it allowed was withdrawn.
    store.db.prepare(`SELECT a.id, a.request_id AS requestId, a.review_id AS reviewId, a.created_at AS at, a.outcome
      FROM proof_answers a CROSS JOIN proof_requests r ON r.id=a.request_id LEFT JOIN proof_reviews v ON v.id=a.review_id
      WHERE a.created_at>=? AND r.owner=?
        AND NOT EXISTS (SELECT 1 FROM proof_answers o JOIN proof_withdrawals w ON w.answer_id=o.id
          WHERE o.request_id=a.request_id AND w.choice='private_intake' AND json_extract(w.request,'$.type')='withdraw')
        AND CASE a.outcome
          WHEN 'returned' THEN NOT EXISTS (SELECT 1 FROM proof_sources s WHERE s.answer_id=a.id)
          WHEN 'confirmed' THEN NOT EXISTS (SELECT 1 FROM studio_custody_assets c
              WHERE c.request_id=a.request_id AND c.revision_id=v.revision_id AND c.revision_version=v.version)
            AND (json_array_length(a.evidence,'$.choices')=0 OR EXISTS (SELECT 1 FROM json_each(a.evidence,'$.choices') c
              WHERE NOT EXISTS (SELECT 1 FROM proof_withdrawals w WHERE w.answer_id=a.id AND w.choice=json_extract(c.value,'$.id'))))
          WHEN 'changes_requested' THEN NOT EXISTS (SELECT 1 FROM proof_revisions n
            WHERE n.request_id=a.request_id AND n.id=v.revision_id AND n.version>v.version)
          ELSE 1 END
      ORDER BY a.created_at, a.rowid LIMIT ?`).bind(from, store.actor, limit).all<Answer>(),
    outsideRecords(store, from, limit),
    pageStops(store.db, recent, limit),
    pageStopsOfErased(store.db, store.actor, recent, limit),
  ])
  // Who declines says no to every yes they gave by mail before, also for another request. Its copies wait to be taken down.
  const left = given.results.some(row => row.outcome === 'declined') ? await leftByNo(store) : null
  // The door sorts by time and keeps this order within one moment: a withdrawal comes before any answer.
  return [...stopped, ...given.results.map(row => event(row, kinds[row.outcome], row.outcome !== 'declined' || !!left?.(row.requestId, row.at))),
    ...recorded.map(row => ({ ...row, at: new Date(row.at).toISOString() })),
    // Muslin holds its own mail back at once, so this waits for nobody. The round of stops takes it to the other tools.
    ...noMail.map(({ seq, at }) => ({ id: `no_mail_${Date.parse(at)}_${seq}`, kind: 'asked_to_stop', at, waits: false, open: { tool: 'muslin.stops.read', args: {} } })),
    // The stops hold no address of somebody who was erased. Their request does.
    ...noMailOfErased.map(({ requestId, at }) => ({ id: `no_mail_${Date.parse(at)}_${requestId}`, kind: 'asked_to_stop', at, waits: false, open: { tool: 'muslin.proof.request.status', args: { requestId } } }))]
}

/** `muslin.outside.list`. The studio admits it like any other read: an active owner or administrator, and no Pause. */
export const outsideList = (execute: Execute): ToolDefinition =>
  outsideTool('muslin', ['MEDIA-010', 'PROOF-002', 'PROOF-007'], (query, ctx) =>
    executeAs(execute, 'agent.outside', query, ctx) as Promise<OutsideEvent[]>)
