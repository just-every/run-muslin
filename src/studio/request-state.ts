import type { Db } from './proof/data.ts'
import { requestStatus } from './proof/requests.ts'
import { writtenYes } from './proof/rights.ts'
import type { Noes } from './proof/terms.ts'

/** The latest time the owner was asked to let this request's mail go, and what they said. */
async function lastAsked(db: Db, actor: string, requestId: string) {
  return db.prepare(`SELECT id, state, json_extract(saved,'$.expires_at') AS until, json_extract(saved,'$.declined.at') AS at, json_extract(saved,'$.declined.reason') AS reason
    FROM agent_door_approvals WHERE json_extract(saved,'$.tool')='muslin.proof.request.send' AND json_extract(saved,'$.summary.target.id')=?
    AND json_extract(saved,'$.principal.person.id')=? ORDER BY rowid DESC LIMIT 1`)
    .bind(requestId, actor).first<{ id: string; state: string; until: string | null; at: string | null; reason: string | null }>()
}

/** What the owner last said to each request's mail, for the list in the studio. */
export async function mailAnswers(db: Db, actor: string) {
  const { results } = await db.prepare(`SELECT json_extract(saved,'$.summary.target.id') AS id, state, json_extract(saved,'$.expires_at') AS until, MAX(rowid)
    FROM agent_door_approvals WHERE json_extract(saved,'$.tool')='muslin.proof.request.send' AND json_extract(saved,'$.principal.person.id')=? GROUP BY 1`)
    .bind(actor).all<{ id: string; state: string; until: string | null }>()
  return new Map(results.flatMap(({ id, state, until }): [string, 'refused' | 'waits'][] =>
    state === 'rejected' ? [[id, 'refused']] : state === 'pending' && until && Date.parse(until) > Date.now() ? [[id, 'waits']] : []))
}

/** A request the owner would not let go says so, and one that still waits for them names where they answer.
 *  Without this both would read `prepared`, as if nobody had tried to send them. An answer by mail or in a call leaves
 *  `state` as it is, so `writtenAnswer` names it, or a reminder would go to somebody who has answered. */
export async function requestState(db: Db, actor: string, input: Record<string, unknown>, known: Noes) {
  const page = await requestStatus(db, actor, input), writtenAnswer = (await writtenYes(db, actor, known, page.requestId)).get(page.requestId)
  const status = { ...page, ...writtenAnswer && { writtenAnswer } }
  const asked = ['prepared', 'cancelled'].includes(status.state) ? await lastAsked(db, actor, status.requestId) : null
  // Cancelling does not end the owner's no. The next agent has to find it, and the reason, before it asks this person again.
  if (asked?.state === 'rejected')
    return { ...status, state: status.state === 'cancelled' ? 'cancelled' : 'refused', refused: { ...asked.at && { at: asked.at }, ...asked.reason && { reason: asked.reason } } }
  if (status.state === 'prepared' && asked?.state === 'pending' && asked.until && Date.parse(asked.until) > Date.now())
    return { ...status, waitsForOwner: { approvalId: asked.id, open: '/agents/approvals/' + asked.id, until: asked.until } }
  return status
}
