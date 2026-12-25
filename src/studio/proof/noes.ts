import type { AnswerEvidence } from "./answers.ts"
import { json, rows, unpack, type Db, type SourceRow } from "./data.ts"
import { byRequest, isAbout, recordsOf, useMismatch, type Evidence, type Words } from "./records.ts"
import type { SourceEvidence } from "./sources.ts"
import type { Choice, ClosedUse, Noes, Scope, Specification, Use } from "./terms.ts"

// Where a customer can have said no since they said yes: on their page, in a letter, in a call or somewhere else.

export interface PageAnswer {
  outcome: string; choices: Choice[]; refused: Choice[]; at: number; withdrawn: { choice: string; at: number }[]
}

/** The answer on the first page of each request, with everything the customer took back there. */
async function pageAnswers(db: Db, requestIds: string[]): Promise<(requestId: string) => PageAnswer | null> {
  const asked = json(requestIds)
  const [answers, withdrawals] = await Promise.all([
    rows<{ request_id: string; outcome: string; evidence: string; at: number; specification: string }>(db, `
      SELECT a.request_id, a.outcome, a.evidence, a.created_at AS at, r.specification FROM proof_answers a
      JOIN proof_requests r ON r.id = a.request_id WHERE a.request_id IN (SELECT value FROM json_each(?)) AND a.review_id IS NULL`, asked),
    rows<{ request_id: string; choice: string; at: number }>(db, `
      SELECT a.request_id, w.choice, w.created_at AS at FROM proof_answers a JOIN proof_withdrawals w ON w.answer_id = a.id
      WHERE a.request_id IN (SELECT value FROM json_each(?)) AND a.review_id IS NULL`, asked),
  ])
  const given = byRequest(answers), back = byRequest(withdrawals)
  return requestId => {
    const [row] = given(requestId)
    if (!row) return null
    const { choices } = unpack<AnswerEvidence>(row.evidence)
    return {
      outcome: row.outcome, choices, at: row.at, withdrawn: back(requestId),
      // Every use they were asked for on the page and did not give there.
      refused: unpack<Specification>(row.specification).choices.filter(offered => !choices.some(({ id }) => id === offered.id)),
    }
  }
}

/** Everything that is known of one request: what was written down, the answer on the page, and the noes from outside both. */
export interface Known { words: Words[]; page: PageAnswer | null; closed: ClosedUse[]; elsewhere: number | null }

export async function knownOf(db: Db, requestIds: string[], noes: Noes): Promise<(requestId: string) => Known> {
  const [words, page, closed, elsewhere] = await Promise.all([
    recordsOf(db, requestIds), pageAnswers(db, requestIds), noes.closed(requestIds), noes.elsewhere(requestIds),
  ])
  return requestId => ({ words: words(requestId), page: page(requestId), closed: closed(requestId), elsewhere: elsewhere(requestId) })
}

/** When the customer took back everything they gave for this request. */
export const everythingBack = (page: PageAnswer | null) => (page?.withdrawn ?? []).filter(({ choice }) => choice === "private_intake").map(({ at }) => at)

/** When the customer took this use back on their page. */
export const takenBack = (page: PageAnswer | null, use: Use) => (page?.withdrawn ?? []).filter(({ choice }) => choice === "private_intake" ||
  page!.choices.some(offered => offered.id === choice && !useMismatch(offered.scope, use))).map(({ at }) => at)

/** When the customer refused this use on their page. */
const refusedOnPage = (page: PageAnswer | null, use: Use) =>
  page && (page.outcome === "declined" || page.refused.some(term => !useMismatch(term.scope, use))) ? [page.at] : []

/** Every no from the time after a recorded yes, wherever it was given, but for the reviews of one piece and later records of
 *  the same words. With `piece` a no to exactly that piece counts too. */
export function laterNoes({ words, page, closed, elsewhere }: Known, source: Pick<SourceRow, "id" | "answer_id" | "evidence">, piece: Evidence["revision"] = null) {
  const about = (use: Use) => ({
    letters: words.filter(({ sourceId }) => sourceId !== source.id).flatMap(({ records }) => records)
      .filter(no => no.outcome === "declined" && isAbout(no, piece) && !useMismatch(no.scope, use)).map(no => no.at),
    closed: closed.filter(no => !useMismatch(no.scope, use)),
  })
  /** The latest a yes can have been given. Words that were sent carry their own date, and an agent can write them down
   *  long after. A no from the time between them came after the yes. */
  const given = (record: { at: number }) => source.answer_id ? record.at
    : Math.min(record.at, Date.parse(unpack<SourceEvidence>(source.evidence).capturedAt ?? "") || record.at)
  // Taking everything back is final for this request. No later yes to it counts, whenever it was given.
  const everything = everythingBack(page)
  const after = (record: { at: number; scope: Scope }) => {
    const { letters, closed } = about(record.scope)
    return [...everything, ...[
      ...takenBack(page, record.scope), ...refusedOnPage(page, record.scope), ...elsewhere === null ? [] : [elsewhere], ...letters,
      ...closed.filter(no => no.sourceId !== source.id).map(no => no.at),
    ].filter(at => at >= given(record)),
    // The same words written down again since: only a person can tell whether that is a new yes, and it waits for one.
    ...closed.filter(no => no.sourceId === source.id && no.at >= record.at).map(no => no.at)]
  }
  /** Whether a use given on the page was taken back since, there or in a letter or a call. */
  const endedOnPage = ({ scope }: Choice) => {
    const { letters, closed } = about(scope)
    return takenBack(page, scope).length > 0 || [...letters, ...closed.map(no => no.at)].some(at => at >= page!.at)
  }
  /** When the customer took this use back, where no date of the words tells whether a yes written down now came after it.
   *  Whoever stands behind the yes reads these days and judges. */
  const back = (use: Use) => {
    const { letters, closed } = about(use)
    return (source.answer_id ? [...takenBack(page, use), ...letters, ...closed.map(no => no.at)]
      : closed.filter(no => no.sourceId === source.id).map(no => no.at)).sort((a, b) => a - b)
  }
  return { given, after, endedOnPage, everything, back }
}
