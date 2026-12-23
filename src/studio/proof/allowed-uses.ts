import { rows, unpack, type Db } from "./data.ts"
import { noesByLetter, pageTerms, recordsOf, type Words } from "./records.ts"
import { isOver, sameUse, type Choice, type Noes, type Scope, type Use } from "./terms.ts"

interface Yes {
  answerId: string
  reviewId: string | null
  choices: string
  ended: string
  at: number
}

/** A use the customer said no to in a letter or a call, and the yeses that ends: each one given until then. */
interface Refused { scope: Use; at: number }

/** The uses the customer said no to in a letter or a call, or took back there. Only what holds for everything they gave: a no
 *  kept with one of several sources of the answer on their page, or for one exact piece, leaves the use standing for the rest. */
async function noByLetter(db: Db, requestId: string, words: Words[], known: Noes): Promise<Refused[]> {
  const [given, closed] = await Promise.all([
    rows<{ id: string }>(db, "SELECT id FROM proof_sources WHERE request_id = ? AND answer_id IS NOT NULL", requestId),
    known.closed([requestId]).then(of => of(requestId)),
  ])
  const noes = given.map(({ id }) => words.find(({ sourceId }) => sourceId === id)?.records
    .filter(no => no.outcome === "declined" && no.current && !no.revision) ?? [])
  const everywhere = (noes[0] ?? []).filter(({ scope }) => noes.every(own => own.some(no => sameUse(no.scope, scope))))
    .map(({ scope }) => ({ scope, at: Infinity }))
  return [...everywhere, ...noesByLetter(words), ...closed]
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
 *  take back on the first page counts for every piece, and on a review for the piece it showed. `known` holds what they
 *  took back in a mail or a call. `past` holds the uses nobody took back whose own end date has come. */
export async function allowedUses(db: Db, requestId: string, known: Noes) {
  const found = await rows<Yes>(db, `SELECT a.id AS answerId, a.review_id AS reviewId, a.created_at AS at,
      json_extract(a.evidence, '$.choices') AS choices,
      (SELECT json_group_array(choice) FROM proof_withdrawals WHERE answer_id = a.id) AS ended
    FROM proof_answers a WHERE a.request_id = ? ORDER BY a.created_at, a.rowid`, requestId)
  const answers = found.map(row => ({
    answerId: row.answerId, first: row.reviewId === null, at: row.at,
    choices: unpack<Choice[]>(row.choices), ended: new Set(unpack<string[]>(row.ended)),
  }))
  const everythingEnded = answers.some(answer => answer.first && answer.ended.has("private_intake"))
  const at = new Date().toISOString(), words = (await recordsOf(db, [requestId]))(requestId), dated = pageTerms(words)
  const refused = await noByLetter(db, requestId, words, known)
  const over = answers.flatMap(({ answerId, first, choices, ended }) => choices
    .filter(choice => ended.has(choice.id)).map(({ scope }) => ({ answerId, first, scope })))
  const given = answers.flatMap(answer => answer.choices.map(choice => {
    const byLetter = refused.some(no => no.at >= answer.at && sameUse(no.scope, choice.scope))
    return { answerId: answer.answerId, choice, byLetter, ended: byLetter || answer.ended.has(choice.id)
      || over.some(other => (other.first || other.answerId === answer.answerId) && closes(other.scope, choice.scope, at)) }
  }))
  const kept = everythingEnded ? [] : given.filter(use => !use.ended).map(({ answerId, choice }) => ({ answerId, choice: dated(choice) }))
  const allowed = kept.filter(({ choice }) => !isOver(choice.scope, at)), past = kept.filter(({ choice }) => isOver(choice.scope, at))
  const endedUses: "none" | "some" | "all" = !everythingEnded && !past.length && !given.some(use => use.ended) ? "none" : allowed.length ? "some" : "all"
  // Asking for a narrower use invites new terms, and so does a last day. A letter that leaves nothing allowed does not.
  const refusedByLetter = !kept.length && (given.length ? given.some(use => use.byLetter) : refused.length > 0)
  return { everythingEnded, allowed, past, endedUses, refusedByLetter }
}
