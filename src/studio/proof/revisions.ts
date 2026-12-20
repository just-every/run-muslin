import {
  conflict, id, integer, invalid, iso, json, key, list, missing, now, object, oneOf, owned, text, unpack,
  type Db, type RequestRow, type RevisionRow,
} from "./data.ts"
import { findSource, sourceGaps, type SourceEvidence } from "./sources.ts"
import type { Original } from "./media.ts"
import type { Specification } from "./terms.ts"
import { readTranscript } from "./transcripts.ts"

export interface Quote {
  kind: "quote"
  sourceId: string
  sourceRevision: 1
  ranges: { start: number; end: number }[]
  quotation: string
  transcript?: { version: number; segments: { startMs: number; endMs: number }[] }
  omitted: { start: number; end: number; text: string }[]
  disclosure: string
}

export interface Clip {
  kind: "clip"
  sourceId: string
  sourceRevision: 1
  startMs: number
  endMs: number
  mediaSha256: string
  disclosure: string
}

const sections = ["problem", "use", "outcome"] as const

export interface Measurement {
  value: number
  unit: string
  measuredFrom: string
  measuredThrough: string
  population: string
  definition: string
}

interface Claim {
  section: (typeof sections)[number]
  statement: string
  measurement: Measurement | null
  evidence: { id: string; version: number; stance: string; measurement: Measurement | null }[]
  issues: string[]
}

export interface Story {
  kind: "story"
  title: string
  customer: string
  claims: Claim[]
  factual: { section: Claim["section"]; statement: string; measurement: Measurement | null }[]
  disclosure: string
}

export type Material = Quote | Clip | Story

export async function getRevision(db: Db, requestId: string, value: unknown, version: unknown) {
  const row = await db.prepare("SELECT * FROM proof_revisions WHERE request_id = ? AND id = ? AND version = ?")
    .bind(requestId, key(value, "Revision ID"), integer(version, "Revision", 1)).first<RevisionRow>()
  return row ?? missing()
}

export function revisionView(row: RevisionRow) {
  return { id: row.id, version: row.version, actor: row.actor, at: row.created_at, material: unpack<Material>(row.body) }
}

function disclosed(request: RequestRow): string {
  return unpack<Specification>(request.specification).disclosure?.wording ?? ""
}

function quote(original: string, sourceId: string, input: Record<string, unknown>, disclosure: string): Quote {
  const ranges = list(input.ranges, "Quotation ranges", 1, original.length).map(value => {
    const range = object(value, "Quotation range")
    const start = integer(range.start, "Range start", 0, original.length)
    const end = integer(range.end, "Range end", start + 1, original.length)
    const splitsCharacter = (index: number) => /[\uDC00-\uDFFF]/.test(original.charAt(index))
    if (splitsCharacter(start) || splitsCharacter(end) || !original.slice(start, end).trim()) {
      return invalid("Select a range containing complete characters and words.")
    }
    return { start, end }
  })
  const omitted: Quote["omitted"] = []
  let cursor = 0
  for (const [index, range] of ranges.entries()) {
    if (range.start < cursor || (index > 0 && range.start === cursor)) {
      return invalid("Select separated quotation ranges in source order.")
    }
    if (range.start > cursor) omitted.push({ start: cursor, end: range.start, text: original.slice(cursor, range.start) })
    cursor = range.end
  }
  if (cursor < original.length) omitted.push({ start: cursor, end: original.length, text: original.slice(cursor) })
  return {
    kind: "quote", sourceId, sourceRevision: 1, ranges, omitted, disclosure,
    quotation: ranges.map(range => original.slice(range.start, range.end)).join(" […] "),
  }
}

async function excerpt(db: Db, request: RequestRow, input: Record<string, unknown>, kind: "quote" | "clip"): Promise<Quote | Clip> {
  const source = await findSource(db, request.id, input.sourceId)
  const disclosure = disclosed(request)
  if (kind === "quote") {
    if (input.transcriptVersion === undefined) return quote(unpack<SourceEvidence>(source.evidence).originalText, source.id, input, disclosure)
    const transcript = await readTranscript(db, source.id, input.transcriptVersion)
    const material = quote(transcript.segments.map(segment => segment.words).join("\n"), source.id, input, disclosure)
    let cursor = 0
    const segments = transcript.segments.flatMap(({ startMs, endMs, words }) => {
      const start = cursor
      const end = start + words.length
      cursor = end + 1
      return material.ranges.some(range => range.start < end && start < range.end) ? [{ startMs, endMs }] : []
    })
    return { ...material, transcript: { version: transcript.version, segments } }
  }
  if (!source.original) return invalid("Attach the recording before selecting a clip.")
  const original = unpack<Original>(source.original)
  const endLimit = original.durationMs
  if (!endLimit) return invalid("The recording needs a known duration before selecting an excerpt.")
  const startMs = integer(input.startMs, "Clip start in milliseconds", 0, endLimit - 1)
  const endMs = integer(input.endMs, "Clip end in milliseconds", startMs + 1, endLimit)
  return { kind, sourceId: source.id, sourceRevision: 1, startMs, endMs, mediaSha256: original.sha256, disclosure }
}

function measurement(value: unknown): Measurement | null {
  if (value == null) return null
  const input = object(value, "Measurement")
  if (typeof input.value !== "number" || !Number.isFinite(input.value)) return invalid("Enter a finite measured value.")
  const from = iso(input.measuredFrom, "Measurement period start")!
  const through = iso(input.measuredThrough, "Measurement period end")!
  if (from > through) return invalid("Measurement period ends before it begins.")
  return {
    value: input.value,
    unit: text(input.unit, "Measurement unit", 100),
    measuredFrom: from, measuredThrough: through,
    population: text(input.population, "Measured population", 500),
    definition: text(input.definition, "Measurement definition", 500),
  }
}

function numbers(value: string): Set<number> {
  const tokens = value.replaceAll("−", "-").match(/[-+]?(?:\d[\d,]*(?:\.\d+)?|\.\d+)/g) ?? []
  return new Set(tokens.map(token => Number(token.replaceAll(",", ""))).filter(Number.isFinite))
}

interface CitationRow extends RevisionRow {
  source_evidence: string | null
}

export function citationKey(id: string, version: number): string {
  return id + ":" + version
}

export async function citations(db: Db, requestId: string, references: { id: string; version: number }[]) {
  const requested = new Map(references.map(ref => [citationKey(ref.id, ref.version), ref]))
  const found = new Map<string, CitationRow>()
  // Revisions are immutable. Bound each D1 batch and check every distinct
  // reference, including citations shared across claims.
  const refs = [...requested.values()]
  for (let start = 0; start < refs.length; start += 32) {
    const results = await db.batch<CitationRow>(refs.slice(start, start + 32).map(ref => db.prepare(`
      SELECT r.*, s.evidence AS source_evidence
      FROM proof_revisions r LEFT JOIN proof_sources s
        ON s.id = json_extract(r.body, '$.sourceId') AND s.request_id = r.request_id
      WHERE r.request_id = ? AND r.id = ? AND r.version = ?
    `).bind(requestId, ref.id, ref.version)))
    for (const result of results) {
      const row = result.results[0]
      if (!row) return missing()
      found.set(citationKey(row.id, row.version), row)
    }
  }
  return found
}

function readClaim(value: Record<string, unknown>) {
  return {
    section: oneOf(value.section, sections, "Claim section"),
    statement: text(value.statement, "Claim wording", 2_000),
    measurement: measurement(value.measurement),
    evidence: list(value.evidence ?? [], "Claim evidence", 0).map(entry => {
      const item = object(entry, "Evidence reference")
      return {
        id: key(item.id, "Evidence excerpt ID"),
        version: integer(item.version, "Evidence excerpt version", 1),
        stance: oneOf(item.stance, ["supports", "contradicts"], "Evidence relationship"),
        measurement: measurement(item.measurement),
      }
    }),
  }
}

function groundClaim(input: ReturnType<typeof readClaim>, found: Map<string, CitationRow>): Claim {
  const metric = input.measurement
  const issues = new Set<string>()
  let supporting = false
  const missingOrigin = new Set<string>()
  const statedNumbers = numbers(input.statement)
  if (statedNumbers.size && !metric) issues.add("The reported figure needs a measurement period, population and definition.")
  if (metric && [...statedNumbers].some(number => number !== metric.value)) {
    issues.add("The claim includes figures outside its measurement. Split it into separate claims.")
  }
  for (const cite of input.evidence) {
    const row = found.get(citationKey(cite.id, cite.version))
    if (!row) return missing()
    const material = unpack<Material>(row.body)
    if (material.kind === "story" || !row.source_evidence) {
      return invalid("A story cannot serve as its own grounding. Select a source excerpt.")
    }
    const gaps = sourceGaps(unpack<SourceEvidence>(row.source_evidence))
    if (cite.stance === "contradicts") issues.add("A cited source contradicts this claim.")
    if (metric && cite.measurement && json(metric) !== json(cite.measurement)) issues.add("Cited measurements have different values or context.")
    if (gaps.length) {
      for (const gap of gaps) missingOrigin.add(gap)
      continue
    }
    // Numeric claims need reviewable words in addition to the entered measurement fields.
    if (metric && (!cite.measurement || json(metric) !== json(cite.measurement) ||
      material.kind !== "quote" || !numbers(material.quotation).has(metric.value))) continue
    if (cite.stance === "supports") supporting = true
  }
  if (!supporting) {
    for (const gap of missingOrigin) issues.add(gap)
    issues.add("No cited excerpt supports the claim with the required evidence and context.")
  }
  return { ...input, issues: [...issues] }
}

async function story(db: Db, request: RequestRow, input: Record<string, unknown>): Promise<Story> {
  const inputs = list(input.claims, "Story claims", 1).map(value => readClaim(object(value, "Claim")))
  const references = inputs.flatMap(item => item.evidence)
  const found = await citations(db, request.id, references)
  const claims = inputs.map(value => groundClaim(value, found))
  const factual = claims.filter(value => value.issues.length === 0).map(({ section, statement, measurement }) =>
    ({ section, statement, measurement }))
  const title = text(input.title, "Story title", 300)
  if ([...numbers(title)].some(figure => !factual.some(item => item.measurement?.value === figure))) {
    return invalid("Ground each figure in the title in a supported story claim.")
  }
  return {
    kind: "story",
    title,
    customer: text(input.customer, "Customer or company", 300),
    claims,
    factual,
    disclosure: disclosed(request),
  }
}

export async function editRevision(
  db: Db, actor: string, input: Record<string, unknown>, kind: "quote" | "clip" | "story",
) {
  const request = await owned(db, actor, input.requestId)
  const revisionId = input.id === undefined ? id() : key(input.id, "Revision ID")
  const expected = input.id === undefined ? 0 : integer(input.expectedVersion, "Expected revision", 1, 1_000_000)
  if (expected > 0) {
    const previous = await getRevision(db, request.id, revisionId, expected)
    if (previous.kind !== kind) return invalid("A revision retains its original kind.")
  }
  const material = kind === "story" ? await story(db, request, input) : await excerpt(db, request, input, kind)
  const result = await db.prepare(`INSERT INTO proof_revisions (id, version, request_id, kind, body, actor, created_at)
    SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COALESCE(MAX(version), 0) FROM proof_revisions WHERE id = ?) = ?
    ON CONFLICT DO NOTHING`)
    .bind(revisionId, expected + 1, request.id, kind, json(material), actor, now(), revisionId, expected).run()
  if (!result.meta.changes) return conflict("The selected material has a newer revision. Read it before revising.")
  return revisionView(await getRevision(db, request.id, revisionId, expected + 1))
}
