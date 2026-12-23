import type { Db } from './proof/data.ts'
import { requestStatus } from './proof/requests.ts'

/** What the owner last said when they were asked to let this request's mail go. */
async function lastNo(db: Db, actor: string, requestId: string) {
  const last = await db.prepare(`SELECT state, json_extract(saved,'$.declined.at') AS at, json_extract(saved,'$.declined.reason') AS reason
    FROM agent_door_approvals WHERE json_extract(saved,'$.tool')='muslin.proof.request.send' AND json_extract(saved,'$.summary.target.id')=?
    AND json_extract(saved,'$.principal.person.id')=? ORDER BY rowid DESC LIMIT 1`)
    .bind(requestId, actor).first<{ state: string; at: string | null; reason: string | null }>()
  return last?.state === 'rejected' ? { ...last.at && { at: last.at }, ...last.reason && { reason: last.reason } } : null
}

/** A request the owner would not let go says so. Without this it would read `prepared` for ever. */
export async function requestState(db: Db, actor: string, input: Record<string, unknown>) {
  const status = await requestStatus(db, actor, input)
  const refused = status.state === 'prepared' ? await lastNo(db, actor, status.requestId) : null
  return refused ? { ...status, state: 'refused', refused } : status
}
