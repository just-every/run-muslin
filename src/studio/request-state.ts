import type { Db } from './proof/data.ts'
import { requestStatus } from './proof/requests.ts'

/** The latest time the owner was asked to let this request's mail go, and what they said. */
async function lastAsked(db: Db, actor: string, requestId: string) {
  return db.prepare(`SELECT id, state, json_extract(saved,'$.expires_at') AS until, json_extract(saved,'$.declined.at') AS at, json_extract(saved,'$.declined.reason') AS reason
    FROM agent_door_approvals WHERE json_extract(saved,'$.tool')='muslin.proof.request.send' AND json_extract(saved,'$.summary.target.id')=?
    AND json_extract(saved,'$.principal.person.id')=? ORDER BY rowid DESC LIMIT 1`)
    .bind(requestId, actor).first<{ id: string; state: string; until: string | null; at: string | null; reason: string | null }>()
}

/** A request the owner would not let go says so, and one that still waits for them names where they answer.
 *  Without this both would read `prepared`, as if nobody had tried to send them. */
export async function requestState(db: Db, actor: string, input: Record<string, unknown>) {
  const status = await requestStatus(db, actor, input)
  const asked = status.state === 'prepared' ? await lastAsked(db, actor, status.requestId) : null
  if (asked?.state === 'rejected')
    return { ...status, state: 'refused', refused: { ...asked.at && { at: asked.at }, ...asked.reason && { reason: asked.reason } } }
  if (asked?.state === 'pending' && asked.until && Date.parse(asked.until) > Date.now())
    return { ...status, waitsForOwner: { approvalId: asked.id, open: '/agents/approvals/' + asked.id, until: asked.until } }
  return status
}
