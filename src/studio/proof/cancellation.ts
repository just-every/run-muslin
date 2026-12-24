import { conflict, missing, now, owned, ProofError, sqlNow, type Db } from "./data.ts"

/** A cancelled request keeps one record of it among the studio's own, where a backup, a stop list and a restore already
 *  look for what ended. Its links are closed in the same moment. */
const record = (request: string) => `SELECT json_extract(c.body, '$.at') FROM studio_records c WHERE c.id = 'cancelled_' || ${request} AND c.kind = 'cancellation'`
/** Whether somebody wrote down a yes that came by mail, on paper or in a call. The customer can end it on their page, so that page stays. */
const written = (request: string) => `EXISTS (SELECT 1 FROM proof_grants g WHERE g.request_id = ${request} AND g.subject LIKE 'source:%' AND json_extract(g.evidence, '$.outcome') = 'granted')`
/** Whether this request can be cancelled: its customer has neither answered on the page nor said yes in another way. */
export const unanswered = (request: string) => `NOT EXISTS (SELECT 1 FROM proof_answers a WHERE a.request_id = ${request} AND a.review_id IS NULL) AND NOT ${written(request)}`
/** Whether somebody cancelled a request. No link of it is made after that, so nothing about it can be sent or answered.
 *  An earlier version of Muslin can still take an answer. That answer counts, and its customer's page with it. */
export const isCancelled = (request: string) => `(EXISTS (${record(request)}) AND ${unanswered(request)})`
/** When a request was cancelled, or null. */
export const whenCancelled = (request: string) => `CASE WHEN ${isCancelled(request)} THEN (${record(request)}) END`

const answered = `EXISTS (SELECT 1 FROM proof_answers a WHERE a.request_id = l.request_id AND a.review_id IS l.review_id)`
/** Closes what a cancelled request still has open. The page of an answer stays, because its customer can withdraw there. */
export const closeCancelled = `UPDATE proof_links AS l SET revoked_at = (${record("l.request_id")})
  WHERE l.revoked_at IS NULL AND ${isCancelled("l.request_id")} AND NOT ${answered}`
/** When link `l` was closed by the cancellation and by nothing else. Until it would have run out, it says so to its customer. */
export const linkCancelled = `l.revoked_at = (${whenCancelled("l.request_id")}) AND l.expires_at > ${sqlNow} AND NOT ${answered}`

export type Mail = "sent" | "unknown" | "not_sent"
/** Whether a mail of request `r` left, may have left or never did. */
export const mailOf = `COALESCE((SELECT CASE max(CASE t.state WHEN 'sent' THEN 2 WHEN 'not_sent' THEN 0 ELSE 1 END) WHEN 2 THEN 'sent' WHEN 1 THEN 'unknown' END
  FROM proof_transport t WHERE t.request_id = r.id), 'not_sent')`

const closedLink = "Until the day it would have run out, whoever opens that link reads that the question was called off and that they need not do anything. It takes no answer."
const means: Record<Mail, string> = {
  sent: "A mail with the private link left, and nobody can take it back. " + closedLink,
  unknown: "A mail with the private link may have left, and then nobody can take it back. " + closedLink,
  not_sent: "No mail left. The private link is closed, also for somebody who got it by hand, and takes no answer.",
}
const nothingMore = " Muslin sends nothing more about this request, no reminder either. To ask after all, prepare a new request."

/** What became of a request that somebody cancelled, or null. */
export async function cancellation(db: Db, requestId: string) {
  const row = await db.prepare(`SELECT ${whenCancelled("r.id")} AS at, ${mailOf} AS mail,
      EXISTS (SELECT 1 FROM proof_links l WHERE l.request_id = r.id AND l.review_id IS NULL AND l.opened_at IS NOT NULL) AS opened
    FROM proof_requests r WHERE r.id = ? AND ${isCancelled("r.id")}`).bind(requestId).first<{ at: number; mail: Mail; opened: number }>()
  return row && { cancelledAt: new Date(row.at).toISOString(), mail: row.mail, opened: !!row.opened, means: means[row.mail] + nothingMore }
}

const nothingSent = "This request was cancelled, so nothing more is sent about it and it gets no new link. Nothing was sent. To ask after all, prepare a new request with a new key."
/** For somebody who writes down a yes under a request whose customer was told that nothing is asked of them any more. */
export const nothingRecorded = "This request was cancelled, and its customer reads on their page that they need not do anything. Nothing was recorded. Prepare a new request with a new key, do not send it, and keep their words and their yes under that one."
export async function refuseCancelled(db: Db, requestId: string, words = nothingSent) {
  if (await db.prepare(`SELECT 1 FROM proof_requests r WHERE r.id = ? AND ${isCancelled("r.id")}`).bind(requestId).first()) return conflict(words)
}

/** What a customer reads whose answer came after the cancellation. */
export function tooLate(): never {
  throw new ProofError(410, "cancelled", "This question was called off before your answer arrived. Your answer was not taken, and nothing you sent was kept. You need not do anything.")
}

/** Calls a request off for good, whether or not its mail left. In one step it is written down and its links close, so the
 *  customer's answer is either there before it and stands, or finds the link closed. */
export async function cancelRequest(db: Db, actor: string, input: Record<string, unknown>) {
  const { id: requestId } = await owned(db, actor, input.requestId)
  const at = now()
  const [saved] = await db.batch([
    db.prepare(`INSERT INTO studio_records (id, kind, actor, created_at, body)
      SELECT 'cancelled_' || r.id, 'cancellation', ?, ?, json_object('requestId', r.id, 'at', ?) FROM proof_requests r
      WHERE r.id = ? AND ${unanswered("r.id")} ON CONFLICT DO NOTHING`).bind(actor, new Date(at).toISOString(), at, requestId),
    db.prepare(closeCancelled + " AND l.request_id = ?").bind(requestId),
  ])
  const done = await cancellation(db, requestId)
  if (done) return { requestId, outcome: saved.meta.changes ? "cancelled" as const : "already_cancelled" as const, state: "cancelled", ...done }
  const answer = await db.prepare("SELECT outcome, created_at AS at FROM proof_answers WHERE request_id = ? AND review_id IS NULL")
    .bind(requestId).first<{ outcome: string; at: number }>()
  if (answer) return {
    requestId, outcome: "already_answered" as const, state: answer.outcome, answeredAt: new Date(answer.at).toISOString(),
    means: "The customer answered first, so nothing was cancelled. Their answer is kept, and their private page stays theirs, also to take back what they allowed. Read the answer with proof.response.read.",
  }
  if (await db.prepare(`SELECT 1 FROM proof_requests r WHERE r.id = ? AND ${written("r.id")}`).bind(requestId).first())
    return conflict("A yes by mail, on paper or in a call is written down for this request, so it was not cancelled. The customer can end that yes on their private page, and that page stays open. To write to them no more, send nothing.")
  return missing()
}
