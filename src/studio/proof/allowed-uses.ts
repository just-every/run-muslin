import { rows, unpack, type Db } from "./data.ts"
import type { Choice, Scope } from "./terms.ts"

interface Yes {
  answerId: string
  reviewId: string | null
  choices: string
  ended: string
}

const sameUse = (one: Scope, other: Scope) =>
  (["publisher", "purpose", "channel", "territory", "audience"] as const).every(field => one[field] === other[field])

/** The uses somebody declined in a letter or a call, as the newest record of each says. Only what holds for everything
 *  they gave: a no for one of several sources or for one exact piece leaves the use standing for the rest. */
async function noByLetter(db: Db, requestId: string) {
  const found = await rows<{ scope: string }>(db, `WITH given AS (SELECT 'source:' || id AS subject FROM proof_sources WHERE request_id = ?1 AND answer_id IS NOT NULL)
    SELECT json_extract(g.evidence, '$.scope') AS scope FROM proof_grants g
    WHERE g.request_id = ?1 AND g.subject IN given AND json_extract(g.evidence, '$.outcome') = 'declined' AND json_extract(g.evidence, '$.revision') IS NULL
      AND g.version = (SELECT MAX(version) FROM proof_grants WHERE request_id = g.request_id AND subject = g.subject AND scope_key = g.scope_key)
    GROUP BY g.scope_key HAVING count(*) = (SELECT count(*) FROM given)`, requestId)
  return found.map(row => unpack<Scope>(row.scope))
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
 *  take back on the first page counts for every piece, and on a review for the piece it showed. */
export async function allowedUses(db: Db, requestId: string) {
  const found = await rows<Yes>(db, `SELECT a.id AS answerId, a.review_id AS reviewId,
      json_extract(a.evidence, '$.choices') AS choices,
      (SELECT json_group_array(choice) FROM proof_withdrawals WHERE answer_id = a.id) AS ended
    FROM proof_answers a WHERE a.request_id = ? ORDER BY a.created_at, a.rowid`, requestId)
  const answers = found.map(row => ({
    answerId: row.answerId, first: row.reviewId === null,
    choices: unpack<Choice[]>(row.choices), ended: new Set(unpack<string[]>(row.ended)),
  }))
  const everythingEnded = answers.some(answer => answer.first && answer.ended.has("private_intake"))
  const at = new Date().toISOString()
  const refused = await noByLetter(db, requestId)
  const over = answers.flatMap(({ answerId, first, choices, ended }) => choices
    .filter(choice => ended.has(choice.id)).map(({ scope }) => ({ answerId, first, scope })))
  const byLetter = (choice: Choice) => refused.some(scope => sameUse(scope, choice.scope))
  const given = answers.flatMap(({ answerId, choices, ended }) => choices.map(choice => ({ answerId, choice,
    ended: ended.has(choice.id) || byLetter(choice)
      || over.some(other => (other.first || other.answerId === answerId) && closes(other.scope, choice.scope, at)) })))
  const allowed = everythingEnded ? [] : given.filter(use => !use.ended).map(({ answerId, choice }) => ({ answerId, choice }))
  const endedUses: "none" | "some" | "all" = !everythingEnded && !given.some(use => use.ended) ? "none" : allowed.length ? "some" : "all"
  // Asking for a narrower use invites new terms. A letter that leaves nothing allowed does not.
  const refusedByLetter = !allowed.length && given.some(use => byLetter(use.choice))
  return { everythingEnded, allowed, endedUses, refusedByLetter }
}
