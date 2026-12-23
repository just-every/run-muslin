import { rows, unpack, type Db } from "./data.ts"
import type { Choice, Scope } from "./terms.ts"

interface Yes {
  answerId: string
  reviewId: string | null
  choices: string
  ended: string
}

/** Whether a use that ended keeps another yes to the same use closed too, as the permission check does. Where that
 *  depends on the finished piece, the use counts as still allowed. */
function closes(ended: Scope, scope: Scope, at: string): boolean {
  return (["publisher", "purpose", "channel", "territory", "audience"] as const).every(field => ended[field] === scope[field])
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
  const over = answers.flatMap(({ answerId, first, choices, ended }) => choices
    .filter(choice => ended.has(choice.id)).map(({ scope }) => ({ answerId, first, scope })))
  const allowed = everythingEnded ? [] : answers.flatMap(({ answerId, choices, ended }) => choices
    .filter(choice => !ended.has(choice.id)
      && !over.some(other => (other.first || other.answerId === answerId) && closes(other.scope, choice.scope, at)))
    .map(choice => ({ answerId, choice })))
  const endedUses: "none" | "some" | "all" = !everythingEnded && !over.length ? "none" : allowed.length ? "some" : "all"
  return { everythingEnded, allowed, endedUses }
}
