import { rows, unpack, type Db } from "./data.ts"
import { noesByLetter } from "./rights.ts"
import { sameUse, type Choice, type ClosedUse, type Scope, type Use } from "./terms.ts"

interface Yes {
  answerId: string
  reviewId: string | null
  choices: string
  ended: string
  at: number
}

/** A use the customer said no to in a letter or a call, and the yeses that ends: each one given until then. */
interface Refused { scope: Use; at: number }

/** The uses somebody declined in a letter or a call. A yes written down since ends the no once a person stands behind it.
 *  Only what holds for everything they gave: a no for one of several sources or for one exact piece leaves the use
 *  standing for the rest. */
async function noByLetter(db: Db, requestId: string, closed: ClosedUse[]): Promise<Refused[]> {
  const [given, records, letters] = await Promise.all([
    rows<{ id: string }>(db, "SELECT id FROM proof_sources WHERE request_id = ? AND answer_id IS NOT NULL", requestId),
    rows<{ id: string; subject: string; use: string; outcome: string; scope: string }>(db, `SELECT id, subject, scope_key AS use,
      json_extract(evidence, '$.outcome') AS outcome, json_extract(evidence, '$.scope') AS scope FROM proof_grants
      WHERE request_id = ? AND json_extract(evidence, '$.revision') IS NULL ORDER BY version DESC`, requestId),
    noesByLetter(db, requestId),
  ])
  const noes: (Refused & { sourceId: string })[] = [...closed]
  for (const { id } of given) for (const no of records.filter(record => record.subject === "source:" + id && record.outcome === "declined")) {
    const since = records.slice(0, records.indexOf(no)).filter(record => record.subject === no.subject && record.use === no.use)
    if (since.some(record => record.outcome === "declined")) continue
    if (since.length && (await rows(db, "SELECT 1 FROM proof_grant_confirmations WHERE grant_id IN (SELECT value FROM json_each(?)) LIMIT 1",
      JSON.stringify(since.map(record => record.id)))).length) continue
    noes.push({ sourceId: id, scope: unpack<Scope>(no.scope), at: Infinity })
  }
  const everywhere = noes.filter(({ scope }, at) => noes.findIndex(other => sameUse(other.scope, scope)) === at).flatMap(({ scope }) => {
    const latest = given.map(({ id }) => Math.max(...noes.filter(no => no.sourceId === id && sameUse(no.scope, scope)).map(no => no.at)))
    return latest.length && latest.every(at => at > -Infinity) ? [{ scope, at: Math.min(...latest) }] : []
  })
  return [...everywhere, ...letters]
}

/** Whether a use that ended keeps another yes to the same use closed too, as the permission check does. Where that
 *  depends on the finished piece, the use counts as still allowed. */
function closes(ended: Scope, scope: Scope, at: string): boolean {
  return sameUse(ended, scope)
    && !(ended.startsAt && at < ended.startsAt) && !(ended.endsAt && at >= ended.endsAt)
    && !ended.edits.includes("exact_confirmation")
    && scope.edits.every(edit => edit === "exact_confirmation" || ended.edits.includes(edit))
}

/** What a customer still allows under one request. They say yes on the first page and again on each review. What they
 *  take back on the first page counts for every piece, and on a review for the piece it showed. `closed` holds what they
 *  took back in a mail or a call. */
export async function allowedUses(db: Db, requestId: string, closed: ClosedUse[]) {
  const found = await rows<Yes>(db, `SELECT a.id AS answerId, a.review_id AS reviewId, a.created_at AS at,
      json_extract(a.evidence, '$.choices') AS choices,
      (SELECT json_group_array(choice) FROM proof_withdrawals WHERE answer_id = a.id) AS ended
    FROM proof_answers a WHERE a.request_id = ? ORDER BY a.created_at, a.rowid`, requestId)
  const answers = found.map(row => ({
    answerId: row.answerId, first: row.reviewId === null, at: row.at,
    choices: unpack<Choice[]>(row.choices), ended: new Set(unpack<string[]>(row.ended)),
  }))
  const everythingEnded = answers.some(answer => answer.first && answer.ended.has("private_intake"))
  const at = new Date().toISOString()
  const refused = await noByLetter(db, requestId, closed)
  const over = answers.flatMap(({ answerId, first, choices, ended }) => choices
    .filter(choice => ended.has(choice.id)).map(({ scope }) => ({ answerId, first, scope })))
  const given = answers.flatMap(answer => answer.choices.map(choice => {
    const byLetter = refused.some(no => no.at >= answer.at && sameUse(no.scope, choice.scope))
    return { answerId: answer.answerId, choice, byLetter, ended: byLetter || answer.ended.has(choice.id)
      || over.some(other => (other.first || other.answerId === answer.answerId) && closes(other.scope, choice.scope, at)) }
  }))
  const allowed = everythingEnded ? [] : given.filter(use => !use.ended).map(({ answerId, choice }) => ({ answerId, choice }))
  const endedUses: "none" | "some" | "all" = !everythingEnded && !given.some(use => use.ended) ? "none" : allowed.length ? "some" : "all"
  // Asking for a narrower use invites new terms. A letter that leaves nothing allowed does not.
  const refusedByLetter = !allowed.length && (given.length ? given.some(use => use.byLetter) : refused.length > 0)
  return { everythingEnded, allowed, endedUses, refusedByLetter }
}
