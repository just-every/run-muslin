import { json, rows, unpack, type Db } from "./data.ts"
import type { Choice, Scope, Use } from "./terms.ts"

// What somebody wrote down about a permission, and what one record does to another or to a use given on the page.

export interface Evidence {
  outcome: "granted" | "declined"
  authority: { holder: string; capacity: string; evidence: string }
  language: string
  scope: Scope
  revision: { id: string; version: number } | null
}

export interface WrittenRecord extends Evidence {
  id: string
  version: number
  at: number
  actor: string
  confirmedAt: number | null
  /** Whether no yes that a person stands behind came after it for the same use. */
  current: boolean
}

/** The records about one source of a request, oldest first. `onPage` says that the source is their answer on the page. */
export interface Words { sourceId: string; onPage: boolean; records: WrittenRecord[] }

interface Row {
  id: string; request_id: string; subject: string; on_page: number; version: number; scope_key: string
  evidence: string; actor: string; created_at: number; confirmed_at: number | null; participant: string
}

/** One value for each request, from rows that were read for all of them at once. */
export function byRequest<Item extends { request_id: string }>(items: Item[]): (requestId: string) => Item[] {
  const found = new Map<string, Item[]>()
  for (const item of items) {
    const known = found.get(item.request_id)
    if (known) known.push(item)
    else found.set(item.request_id, [item])
  }
  return requestId => found.get(requestId) ?? []
}

function together(found: Row[], lifts: (evidence: Evidence, participant: string) => boolean): WrittenRecord[] {
  const records = found.map(row => ({ row, evidence: unpack<Evidence>(row.evidence) }))
  // What narrows or ends a use counts at once and from anybody. Only a yes that a person stands behind lifts it.
  const lifted = new Map(records.filter(({ row, evidence }) => row.confirmed_at !== null && evidence.outcome === "granted" && lifts(evidence, row.participant))
    .map(({ row }) => [row.scope_key, row.version]))
  return records.map(({ row, evidence }) => ({
    ...evidence, id: row.id, version: row.version, at: row.created_at, actor: row.actor,
    confirmedAt: row.confirmed_at, current: row.version >= (lifted.get(row.scope_key) ?? 0),
  }))
}

/** What is written down for these requests, by what it is about: the customer's words, or a picture, logo or other file. */
async function bySubject(db: Db, requestIds: string[], about: "LIKE" | "NOT LIKE") {
  const read = (confirmed: string, join: string) => rows<Row>(db, `
    SELECT g.id, g.request_id, g.subject, s.answer_id IS NOT NULL AS on_page, g.version, g.scope_key, g.evidence, g.actor,
      g.created_at, ${confirmed} AS confirmed_at, json_extract(r.specification, '$.participant.name') AS participant
    FROM proof_grants g JOIN proof_requests r ON r.id = g.request_id LEFT JOIN proof_sources s ON s.id = substr(g.subject, 8) AND s.request_id = g.request_id ${join}
    WHERE g.request_id IN (SELECT value FROM json_each(?)) AND g.subject ${about} 'source:%' ORDER BY g.version`, json(requestIds))
  // Before migration 0039 has run nobody can have stood behind a record. Uses given on the page stay as they are.
  const found = byRequest(await read("c.confirmed_at", "LEFT JOIN proof_grant_confirmations c ON c.grant_id = g.id").catch(error => {
    if (String(error).includes("no such table: proof_grant_confirmations")) return read("NULL", "")
    throw error
  }))
  return (requestId: string) => {
    const all = found(requestId)
    return [...new Set(all.map(row => row.subject))].map(subject => ({ subject, rows: all.filter(row => row.subject === subject) }))
  }
}

/** Every permission recorded for the words of these requests. A no that a stop list brought back can be about words that
 *  are not here. It has no source, and it counts like any other letter. */
export async function recordsOf(db: Db, requestIds: string[]): Promise<(requestId: string) => Words[]> {
  const of = await bySubject(db, requestIds, "LIKE")
  // Only the customer can say yes again to their own words.
  return requestId => of(requestId).map(({ subject, rows }) =>
    ({ sourceId: subject.slice("source:".length), onPage: !!rows[0].on_page, records: together(rows, isHolder) }))
}

/** Every permission recorded for a picture, a logo or another file of these requests. Whoever holds its rights gives it. */
export async function materialOf(db: Db, requestIds: string[]) {
  const of = await bySubject(db, requestIds, "NOT LIKE")
  return (requestId: string) => of(requestId).map(({ subject, rows }) => ({ subject, records: together(rows, () => true) }))
}

export function useMismatch(value: Use, use: Use): string | null {
  for (const field of ["publisher", "purpose", "channel", "territory", "audience"] as const) {
    if (value[field] !== use[field]) return "Scope does not cover the requested " + field + "."
  }
  return null
}

type Terms = Pick<Choice, "language" | "scope">
type Said = Pick<Evidence, "outcome" | "language" | "scope">

const undated = ({ startsAt: _start, endsAt: _end, edits, handoffs, ...rest }: Scope) =>
  json([rest.publisher, rest.purpose, rest.channel, rest.territory, rest.audience, rest.attribution, rest.disclosure,
    [...edits].sort(), handoffs ? [...handoffs].sort() : null])
const later = (a: string | null, b: string | null) => !a || b && b > a ? b : a
const earlier = (a: string | null, b: string | null) => !a || b && b < a ? b : a

/** What a further record does to a use: nothing, other dates, or its end. A record never makes a use wider. */
export function change(terms: Terms, record: Said): "none" | "dates" | "ends" {
  if (useMismatch(record.scope, terms.scope)) return "none"
  if (record.outcome === "declined" || undated(record.scope) !== undated(terms.scope)) return "ends"
  if (record.scope.startsAt !== terms.scope.startsAt || record.scope.endsAt !== terms.scope.endsAt) return "dates"
  return record.language === terms.language ? "none" : "ends"
}

/** The days a use has left once every record that only names other dates is counted. */
export function period(terms: Terms, records: Said[]) {
  return records.filter(record => change(terms, record) === "dates").reduce(({ startsAt, endsAt }, { scope }) =>
    ({ startsAt: later(startsAt, scope.startsAt), endsAt: earlier(endsAt, scope.endsAt) }),
    { startsAt: terms.scope.startsAt, endsAt: terms.scope.endsAt })
}

/** The uses given on the page, each with the dates that stand for it now that somebody may have written down an earlier end. */
export function pageTerms(words: Words[]) {
  const records = words.filter(({ onPage }) => onPage).flatMap(({ records }) => records).filter(record => record.current && !record.revision)
  return (choice: Choice): Choice => ({ ...choice, scope: { ...choice.scope, ...period(choice, records) } })
}

/** Whether a record only takes days away from a use that was given already and still stood. Nobody has to stand behind that. */
export function shortens(record: Said, terms: Terms, between: Said[]) {
  if (record.outcome !== "granted" || change(terms, record) !== "dates" || between.some(other => change(terms, other) === "ends")) return false
  const { startsAt, endsAt } = period(terms, between), next = record.scope
  return (!endsAt || !!next.endsAt && next.endsAt <= endsAt) && (!startsAt || !!next.startsAt && next.startsAt >= startsAt)
}

/** What the other records about the same words or file leave of one of them, for everything or for one exact piece.
 *  `counted` says whether an earlier yes still stood, and `onPage` holds the uses given on the page. */
export function amongOthers(record: WrittenRecord, records: WrittenRecord[], piece: Piece, counted: (other: WrittenRecord) => boolean, onPage: Terms[] = []) {
  // A record about one exact piece leaves a yes to everything as it is.
  const others = records.filter(other => isAbout(other, piece ?? record.revision))
  const before = others.filter(other => other.version < record.version), since = others.filter(other => other.version > record.version)
  return {
    replaced: since.some(other => change(record, other) === "ends"),
    /** It takes days from a use that was given before and still stood, on the page or in a record a person stands behind. */
    shortens: onPage.some(term => shortens(record, term, before)) ||
      before.some(other => other.outcome === "granted" && other.confirmedAt !== null && counted(other) &&
        shortens(record, other, before.filter(({ version }) => version > other.version))),
    period: period(record, since),
  }
}

/** Whether a further record ends a use or takes days away from it. */
export function narrows(terms: Terms, record: Said) {
  const found = change(terms, record)
  if (found !== "dates") return found === "ends"
  const { startsAt, endsAt } = period(terms, [record])
  return startsAt !== terms.scope.startsAt || endsAt !== terms.scope.endsAt
}

type Piece = Evidence["revision"]
/** Whether a record is about everything the customer gave, or about exactly this piece. */
export const isAbout = ({ revision }: Pick<Evidence, "revision">, piece: Piece) =>
  !revision || revision.id === piece?.id && revision.version === piece.version

/** The noes from a letter or a call, and those to one exact piece where one is asked about. Each one ends every yes to that
 *  use that the customer gave before. A yes written down later stands for itself, with its own terms, and brings none back. */
export const noesByLetter = (words: Words[], piece: Piece = null): { scope: Scope; at: number }[] =>
  words.filter(({ onPage }) => !onPage).flatMap(({ records }) => records.filter(no => no.outcome === "declined" && isAbout(no, piece)))

export const isHolder = (record: Pick<Evidence, "authority">, participant: string) => record.authority.holder.normalize("NFC") === participant.normalize("NFC")
