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

/** The uses somebody declined in a letter or a call. A yes written down since ends the no once a person stands behind it.
 *  Only what holds for everything they gave: a no for one of several sources or for one exact piece leaves the use
 *  standing for the rest. */
async function noByLetter(db: Db, requestId: string) {
  const [given, records] = await Promise.all([
    rows<{ subject: string }>(db, "SELECT 'source:' || id AS subject FROM proof_sources WHERE request_id = ? AND answer_id IS NOT NULL", requestId),
    rows<{ id: string; subject: string; use: string; outcome: string; scope: string }>(db, `SELECT id, subject, scope_key AS use,
      json_extract(evidence, '$.outcome') AS outcome, json_extract(evidence, '$.scope') AS scope FROM proof_grants
      WHERE request_id = ? AND json_extract(evidence, '$.revision') IS NULL ORDER BY version DESC`, requestId),
  ])
  const refused = new Map<string, Scope[]>()
  for (const { subject } of given) for (const no of records.filter(record => record.subject === subject && record.outcome === "declined")) {
    const since = records.slice(0, records.indexOf(no)).filter(record => record.subject === subject && record.use === no.use)
    if (since.some(record => record.outcome === "declined")) continue
    if (since.length && (await rows(db, "SELECT 1 FROM proof_grant_confirmations WHERE grant_id IN (SELECT value FROM json_each(?)) LIMIT 1",
      JSON.stringify(since.map(record => record.id)))).length) continue
    refused.set(no.use, [...refused.get(no.use) ?? [], unpack<Scope>(no.scope)])
  }
  return [...refused.values()].filter(noes => noes.length === given.length).map(([scope]) => scope)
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
