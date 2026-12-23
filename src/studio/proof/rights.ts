import { allowedUses } from "./allowed-uses.ts"
import { getAnswer, withdrawalList, type AnswerEvidence } from "./answers.ts"
import {
  conflict, digest, id, integer, invalid, json, key, list, literal, missing, now, object, oneOf, owned, rows, text, unpack,
  type Db, type RequestRow, type SourceRow,
} from "./data.ts"
import { citations, getRevision, type Material } from "./revisions.ts"
import type { ReviewMaterial } from "./reviews.ts"
import { findSource, sourceGaps, type SourceEvidence } from "./sources.ts"
import { carriedChoice, edits, sameUse, scope, type Choice, type Noes, type Scope, type Specification, type Use } from "./terms.ts"

interface Evidence {
  outcome: "granted" | "declined"
  authority: { holder: string; capacity: string; evidence: string }
  language: string
  scope: Scope
  revision: { id: string; version: number } | null
}

interface GrantRow {
  id: string
  subject: string
  version: number
  evidence: string
  actor: string
  created_at: number
}

type Subject = { kind: "source" | "logo" | "supporting"; id: string; source: SourceRow | null }
type Edit = typeof edits[number]
type Revision = NonNullable<Evidence["revision"]>

async function subject(db: Db, requestId: string, value: unknown): Promise<Subject> {
  const input = object(value, "Permission subject")
  const kind = oneOf(input.kind, ["source", "logo", "supporting"], "Permission subject kind")
  const subjectId = key(input.id, "Permission subject ID")
  return { kind, id: subjectId, source: kind === "source" ? await findSource(db, requestId, subjectId) : null }
}

const subjectKey = (value: Subject) => value.kind + ":" + value.id

export async function recordEvidence(db: Db, actor: string, input: Record<string, unknown>) {
  const request = await owned(db, actor, input.requestId)
  const target = await subject(db, request.id, input.subject)
  const name = subjectKey(target)
  const clientKey = key(input.key, "Permission evidence key")
  const expected = integer(input.expectedVersion, "Expected permission version", 0, 1_000_000)
  const authority = object(input.authority, "Rights holder")
  const revisionInput = input.revision == null ? null : object(input.revision, "Exact revision")
  const revision = revisionInput && await getRevision(db, request.id, revisionInput.id, revisionInput.version)
  const evidence: Evidence = {
    outcome: oneOf(input.outcome, ["granted", "declined"], "Documented outcome"),
    authority: {
      holder: text(authority.holder, "Actual rights holder"),
      capacity: text(authority.capacity, "Rights holder capacity", 500),
      evidence: text(authority.evidence, "Evidence of the grant and authority", 4_000),
    },
    language: literal(input.language, "Exact permission wording", 4_000),
    scope: scope(input.scope),
    revision: revision && { id: revision.id, version: revision.version },
  }
  if (evidence.scope.edits.includes("exact_confirmation") && !evidence.revision) {
    return invalid("Externally recorded confirmation must point to the exact reviewed revision.")
  }
  const { publisher, purpose, channel, territory, audience } = evidence.scope
  const scopeKey = json([publisher, purpose, channel, territory, audience, evidence.revision])
  await db.prepare(`INSERT INTO proof_grants (id,request_id,client_key,subject,scope_key,version,evidence,actor,created_at)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE (SELECT COALESCE(MAX(version), 0) FROM proof_grants WHERE request_id = ? AND subject = ?) = ?
    ON CONFLICT DO NOTHING`)
    .bind(id(), request.id, clientKey, name, scopeKey, expected + 1, json(evidence), actor, now(), request.id, name, expected).run()
  const saved = await db.prepare("SELECT * FROM proof_grants WHERE request_id = ? AND client_key = ?")
    .bind(request.id, clientKey).first<GrantRow>()
  if (!saved || saved.subject !== name || saved.version !== expected + 1 || saved.evidence !== json(evidence)) {
    return conflict("The permission subject has a newer or different record. Read its current evidence.")
  }
  return { ...saved, evidence }
}

function useMismatch(value: Scope, use: Use): string | null {
  for (const field of ["publisher", "purpose", "channel", "territory", "audience"] as const) {
    if (value[field] !== use[field]) return "Scope does not cover the requested " + field + "."
  }
  return null
}

function mismatch(value: Scope, use: Use, required: Edit[], confirmed: boolean, at: string): string | null {
  const scopeIssue = useMismatch(value, use)
  if (scopeIssue) return scopeIssue
  if ((value.startsAt && at < value.startsAt) || (value.endsAt && at >= value.endsAt)) return "Scope is outside its effective period."
  if (value.edits.includes("exact_confirmation") && !confirmed) return "The exact revision requires confirmation."
  if (required.some(edit => {
    if (confirmed && edit === "exact_confirmation") return false
    if (confirmed && value.edits.includes("exact_confirmation") && edit !== "technical") return false
    return !value.edits.includes(edit)
  })) return "Scope does not cover the requested edits."
  return null
}

export async function inspectRights(db: Db, actor: string, input: Record<string, unknown>, known: Noes) {
  const request = await owned(db, actor, input.requestId)
  const target = await subject(db, request.id, input.subject)
  const before = input.beforeVersion === undefined ? Number.MAX_SAFE_INTEGER
    : integer(input.beforeVersion, "Before permission version", 1)
  const records = await rows<GrantRow>(db, `SELECT id, subject, version, evidence, actor, created_at
    FROM proof_grants WHERE request_id = ? AND subject = ? AND version < ? ORDER BY version DESC LIMIT 51`,
    request.id, subjectKey(target), before)
  return {
    requestId: request.id, subject: subjectKey(target),
    records: records.slice(0, 50).map(record => ({ ...record, evidence: unpack<Evidence>(record.evidence) })),
    beforeVersion: records.length > 50 ? records[49].version : null,
    participant: target.source?.answer_id ? await inspectParticipant(db, request.id, target.source.answer_id, known) : null,
  }
}

async function inspectParticipant(db: Db, requestId: string, answerId: string, known: Noes) {
  const answer = await getAnswer(db, requestId, null)
  if (answer?.id !== answerId || answer.outcome !== "returned") return null
  const { participant, actor, choices, recordingTerms } = unpack<AnswerEvidence>(answer.evidence)
  return {
    receiptId: answer.id, evidenceSha256: answer.fingerprint, linkId: answer.link_id,
    recordedAt: new Date(answer.created_at).toISOString(), participant, actor, choices, recordingTerms,
    originalSha256: answer.original ? unpack<{ sha256: string }>(answer.original).sha256 : null,
    endedUses: (await allowedUses(db, requestId, await known.closed(requestId))).endedUses, withdrawals: await withdrawalList(db, answer.id),
  }
}

function documentedOptions(documented: GrantRow[], revision: Revision | null, use: Use) {
  const options: GrantOption[] = []
  const reasons: string[] = []
  for (const grant of documented) {
    const evidence = unpack<Evidence>(grant.evidence)
    const exact = evidence.revision !== null
    if (exact && (evidence.revision?.id !== revision?.id || evidence.revision?.version !== revision?.version)) {
      reasons.push("The documented permission covers a different revision.")
      continue
    }
    if (evidence.outcome === "declined") {
      if (!useMismatch(evidence.scope, use)) {
        return { options: [], reasons: ["The documented permission declines this use."], blocked: true }
      }
      continue
    }
    options.push({ id: grant.id, scope: evidence.scope, confirmed: exact, held: false })
  }
  return { options, reasons, blocked: false }
}

interface GrantOption {
  id: string
  scope: Scope
  confirmed: boolean
  held: boolean
}

/** For words of the customer only a yes that a person stands behind counts, and only as long as nothing since ended it. */
function standingOptions({ options, reasons, blocked }: ReturnType<typeof documentedOptions>, records: RecordedYes[]) {
  const found = options.flatMap(option => {
    const record = records.find(item => item.recordId === option.id)
    return record?.confirmed && stands(record) ? [{ ...option, scope: { ...option.scope, ...record.period } }] : []
  })
  const unread = records.some(record => waits(record) && options.some(option => option.id === record.recordId))
  return { options: found, blocked, reasons: unread ? [...reasons, "A recorded yes waits for a person to read it."] : reasons }
}

async function participantOptions(db: Db, request: RequestRow, revision: Revision | null, refused: { scope: Use; at: number }[]) {
  const options: GrantOption[] = []
  const original = await getAnswer(db, request.id, null)
  if (!original || original.outcome !== "returned") return { options, blocked: false, answerId: null }
  const withdrawals = await withdrawalList(db, original.id)
  if (withdrawals.some(item => item.choice === "private_intake")) return { options, blocked: true, answerId: original.id }
  const byLetter = (scope: Scope, at: number) => refused.some(no => no.at >= at && sameUse(no.scope, scope))
  const confirmations = revision ? await rows<{ id: string; evidence: string; terms: string; withdrawals: string; created_at: number }>(db, `
    SELECT a.id, a.evidence, a.created_at, r.terms,
      (SELECT json_group_array(choice) FROM proof_withdrawals WHERE answer_id = a.id) AS withdrawals
    FROM proof_reviews r JOIN proof_answers a ON a.review_id = r.id
    WHERE r.request_id = ? AND r.revision_id = ? AND r.version = ? AND a.outcome = 'confirmed'
    ORDER BY a.created_at DESC, a.rowid DESC`, request.id, revision.id, revision.version) : []
  const exactApproval = confirmations.find(answer => unpack<unknown[]>(answer.terms).length === 0)
  for (const choice of unpack<AnswerEvidence>(original.evidence).choices) {
    options.push({
      id: original.id + ":" + choice.id + (exactApproval && choice.scope.edits.includes("exact_confirmation")
        ? ":" + exactApproval.id : ""),
      scope: choice.scope, confirmed: !!exactApproval,
      held: withdrawals.some(item => item.choice === choice.id) || byLetter(choice.scope, original.created_at),
    })
  }
  for (const answer of confirmations) {
    const changes = unpack<string[]>(answer.withdrawals)
    for (const choice of unpack<AnswerEvidence>(answer.evidence).choices) {
      options.push({
        id: answer.id + ":" + choice.id, scope: choice.scope, confirmed: true,
        held: changes.includes(choice.id) || byLetter(choice.scope, answer.created_at),
      })
    }
  }
  return { options, blocked: false, answerId: original.id }
}

async function revisionSubjects(db: Db, requestId: string, material: Material) {
  const excerpts: Exclude<Material, { kind: "story" }>[] = []
  if (material.kind === "story") {
    const references = material.claims.filter(claim => !claim.issues.length)
      .flatMap(claim => claim.evidence.filter(cite => cite.stance === "supports"))
    for (const row of (await citations(db, requestId, references)).values()) {
      const excerpt = unpack<Material>(row.body)
      if (excerpt.kind !== "story") excerpts.push(excerpt)
    }
  } else excerpts.push(material)
  const sources = new Map<string, Edit>()
  for (const excerpt of excerpts) {
    const edit = material.kind === "story" || excerpt.kind === "clip" || excerpt.transcript || excerpt.omitted.length ? "excerpt" : "verbatim"
    if (edit === "excerpt" || !sources.has(excerpt.sourceId)) sources.set(excerpt.sourceId, edit)
  }
  if (!sources.size) return []
  const results = await db.batch<SourceRow>([...sources.keys()].map(sourceId => db.prepare(
    "SELECT * FROM proof_sources WHERE id = ? AND request_id = ?",
  ).bind(sourceId, requestId)))
  return results.map(result => {
    const source = result.results[0]
    if (!source) return invalid("A source needed for this revision is unavailable.")
    const target: Subject = { id: source.id, kind: "source", source }
    return { target, edit: sources.get(source.id)! }
  })
}

export async function checkRights(db: Db, actor: string, input: Record<string, unknown>, known: Noes) {
  const request = await owned(db, actor, input.requestId)
  const desired = object(input.use, "Proposed use")
  const use: Use = {
    publisher: text(desired.publisher, "Publisher"), purpose: text(desired.purpose, "Purpose"),
    channel: key(desired.channel, "Channel"), territory: text(desired.territory, "Territory"),
    audience: text(desired.audience, "Audience"),
  }
  const extraEdit = desired.edit === undefined ? null : oneOf(desired.edit, edits, "Requested edit")
  const at = new Date().toISOString()
  const revisionInput = input.revision == null ? null : object(input.revision, "Exact revision")
  const row = revisionInput && await getRevision(db, request.id, revisionInput.id, revisionInput.version)
  const revision = row && { id: row.id, version: row.version }
  const material = row ? unpack<Material>(row.body) : null
  const requested = material ? await revisionSubjects(db, request.id, material) : []
  const keys = new Set(requested.map(item => subjectKey(item.target)))
  for (const value of list(input.subjects ?? [], "Additional permission subjects", 0, 12)) {
    const target = await subject(db, request.id, value)
    if (!keys.has(subjectKey(target))) requested.push({ target, edit: "verbatim" })
    keys.add(subjectKey(target))
  }
  const answered = requested.find(({ target }) => target.source?.answer_id)?.target.id
  const [recorded, participant, { records: written }] = await Promise.all([
    requested.length ? db.batch<GrantRow>(requested.map(({ target }) => db.prepare(`
      SELECT g.id, g.subject, g.version, g.evidence, g.actor, g.created_at
      FROM proof_grants g WHERE g.request_id = ? AND g.subject = ? AND g.version = (
        SELECT MAX(version) FROM proof_grants WHERE request_id = g.request_id AND subject = g.subject AND scope_key = g.scope_key
      ) ORDER BY g.version DESC`).bind(request.id, subjectKey(target)))) : [],
    answered ? Promise.all([known.closed(request.id), noesByLetter(db, request.id)]).then(([closed, letters]) =>
      participantOptions(db, request, revision, [...closed.filter(no => no.sourceId === answered), ...letters])) : null,
    recordedPermissions(db, actor, { requestId: request.id }, known),
  ])
  const results = []
  for (const [index, { target, edit }] of requested.entries()) {
    const required: Edit[] = extraEdit ? [...new Set([edit, extraEdit])] : [edit]
    const gaps = target.source ? sourceGaps(unpack<SourceEvidence>(target.source.evidence)) : []
    const documented = documentedOptions(recorded[index].results, revision, use)
    const { options, reasons, blocked } = target.source ? standingOptions(documented, written.filter(record => record.sourceId === target.id)) : documented
    if (!blocked && participant?.answerId && target.source?.answer_id === participant.answerId) {
      if (participant.blocked) {
        options.length = 0
        reasons.push("The participant requested withdrawal of the private intake.")
      } else {
        const records = recorded[index].results.map(row => unpack<Evidence>(row.evidence)).filter(record => !record.revision ||
          (record.revision.id === revision?.id && record.revision.version === revision.version))
        // An end date that somebody recorded later shortens what the customer gave on their page.
        options.push(...participant.options.map(option => ({ ...option,
          scope: { ...option.scope, ...period({ language: "", scope: option.scope }, records) } })))
      }
    }
    const matches = options.map(option => ({
      option,
      issue: (option.held ? "The participant requested a narrower use or withdrawal." : null) ??
        mismatch(option.scope, use, required, option.confirmed, at),
    }))
    // A request applying to the proposed use requires reconciliation even if another record also covers it.
    const held = options.some(option => option.held && !mismatch(option.scope, use, required, option.confirmed, at))
    const selected = !held && !gaps.length ? matches.find(value => !value.issue)?.option : undefined
    const issues = selected ? [] : [...new Set([
      ...gaps, ...reasons, ...matches.flatMap(value => value.issue ? [value.issue] : []),
      ...(options.length || reasons.length ? [] : ["No permission from the actual rights holder is on record."]),
    ])]
    results.push({
      subject: subjectKey(target), grantId: selected?.id ?? null, scope: selected?.scope ?? null, issues,
    })
  }
  const issues = material?.kind === "story" && !material.factual.length ? ["No claims have sufficient grounding."] : []
  if (!requested.length) issues.push("No source or ingredient permissions were selected.")
  return {
    requestId: request.id, revision, at, use, subjects: results, issues,
    eligible: issues.length === 0 && results.every(result => !!result.grantId),
    disclosures: [...new Set([material?.disclosure, ...results.map(result => result.scope?.disclosure)].filter(Boolean))],
  }
}

interface StudioReview {
  revision: Revision
  material: ReviewMaterial
}

interface StudioReviewAnswer {
  id: string
  created_at: number
  outcome: string
  evidence: string
  fingerprint: string
  terms: string
  withdrawals: string
  packet: string
  packet_digest: string
  issued_at: number
  expires_at: number
}

async function studioReviews(db: Db, requestId: string, participant: string, review: StudioReview | null) {
  if (!review) return []
  const answers = await rows<StudioReviewAnswer>(db, `
    SELECT a.id,a.created_at,a.outcome,a.evidence,a.fingerprint,r.terms,l.packet,l.packet_digest,l.issued_at,l.expires_at,
      (SELECT json_group_array(json_array(choice,created_at)) FROM proof_withdrawals WHERE answer_id=a.id) AS withdrawals
    FROM proof_reviews r JOIN proof_answers a ON a.review_id=r.id AND a.request_id=r.request_id
    JOIN proof_links l ON l.id=a.link_id AND l.review_id=r.id AND l.request_id=r.request_id
    WHERE r.request_id=? AND r.revision_id=? AND r.version=? AND r.material=?
    ORDER BY a.created_at DESC,a.rowid DESC`, requestId, review.revision.id, review.revision.version, json(review.material))
  const proven = await Promise.all(answers.map(async row => {
    const answer = unpack<AnswerEvidence>(row.evidence)
    const offered = unpack<Choice[]>(row.terms)
    const packet = unpack<{body:string}>(row.packet)
    if (answer.participant !== participant || answer.actor.method !== "scoped_link_self_attestation" ||
      answer.actor.name.normalize("NFC") !== participant.normalize("NFC") ||
      row.created_at < row.issued_at || row.created_at >= row.expires_at ||
      await digest(row.packet) !== row.packet_digest ||
      await digest(json({ outcome: row.outcome, evidence: answer, original: null })) !== row.fingerprint ||
      offered.some(choice => !carriedChoice(packet.body, choice)) ||
      answer.choices.some(choice => !offered.some(term => json(term) === json(choice)))) return null
    return {row, choices:answer.choices, offered, withdrawn:unpack<[string,number][]>(row.withdrawals)}
  }))
  return proven.filter(item => item !== null)
}

interface RecordRow extends Omit<GrantRow, "subject"> {
  scope_key: string
  confirmed_at: number | null
}

/** Every permission recorded for a source, oldest first, with the time a person stood behind it. */
async function yesRecords(db: Db, requestId: string, sourceId: string) {
  const read = (confirmed: string, join: string) => rows<RecordRow>(db, `
    SELECT g.id,g.version,g.scope_key,g.evidence,g.actor,g.created_at,${confirmed} AS confirmed_at FROM proof_grants g ${join}
    WHERE g.request_id=? AND g.subject=? ORDER BY g.version`, requestId, "source:" + sourceId)
  // Before migration 0039 has run nobody can have stood behind a record. Uses given on the page stay as they are.
  const found = await read("c.confirmed_at", "LEFT JOIN proof_grant_confirmations c ON c.grant_id=g.id").catch(error => {
    if (String(error).includes("no such table: proof_grant_confirmations")) return read("NULL", "")
    throw error
  })
  // What narrows or ends a use counts at once and from anybody. Only a yes that a person stands behind lifts it again.
  const lifted = new Map(found.filter(row => row.confirmed_at !== null && unpack<Evidence>(row.evidence).outcome === "granted")
    .map(row => [row.scope_key, row.version]))
  return found.map(row => ({
    ...unpack<Evidence>(row.evidence), id: row.id, version: row.version, at: row.created_at, actor: row.actor,
    confirmedAt: row.confirmed_at, current: row.version >= (lifted.get(row.scope_key) ?? 0),
  }))
}

const undated = ({ startsAt: _start, endsAt: _end, edits, handoffs, ...rest }: Scope) =>
  json([rest.publisher, rest.purpose, rest.channel, rest.territory, rest.audience, rest.attribution, rest.disclosure,
    [...edits].sort(), handoffs ? [...handoffs].sort() : null])
const later = (a: string | null, b: string | null) => !a || b && b > a ? b : a
const earlier = (a: string | null, b: string | null) => !a || b && b < a ? b : a

/** What a further record does to a use: nothing, other dates, or its end. A record never makes a use wider. */
function change(terms: Pick<Choice, "language" | "scope">, record: Pick<Evidence, "outcome" | "language" | "scope">): "none" | "dates" | "ends" {
  if (useMismatch(record.scope, terms.scope)) return "none"
  if (record.outcome === "declined" || undated(record.scope) !== undated(terms.scope)) return "ends"
  if (record.scope.startsAt !== terms.scope.startsAt || record.scope.endsAt !== terms.scope.endsAt) return "dates"
  return record.language === terms.language ? "none" : "ends"
}

/** The days a use has left once every record that only names other dates is counted. */
function period(terms: Pick<Choice, "language" | "scope">, records: Pick<Evidence, "outcome" | "language" | "scope">[]) {
  return records.filter(record => change(terms, record) === "dates").reduce(({ startsAt, endsAt }, { scope }) =>
    ({ startsAt: later(startsAt, scope.startsAt), endsAt: earlier(endsAt, scope.endsAt) }),
    { startsAt: terms.scope.startsAt, endsAt: terms.scope.endsAt })
}

/** Whether a record only takes days away from a use that was given already. Nobody has to stand behind that. */
function shortens(record: Pick<Evidence, "outcome" | "language" | "scope">, terms: Pick<Choice, "language" | "scope">, before: Pick<Evidence, "outcome" | "language" | "scope">[]) {
  if (record.outcome !== "granted" || change(terms, record) !== "dates") return false
  const { startsAt, endsAt } = period(terms, before), next = record.scope
  return (!endsAt || !!next.endsAt && next.endsAt <= endsAt) && (!startsAt || !!next.startsAt && next.startsAt >= startsAt)
}

/** Whether a further record ends a use or takes days away from it. */
export function narrows(terms: Pick<Choice, "language" | "scope">, record: Pick<Evidence, "outcome" | "language" | "scope">) {
  const found = change(terms, record)
  if (found !== "dates") return found === "ends"
  const { startsAt, endsAt } = period(terms, [record])
  return startsAt !== terms.scope.startsAt || endsAt !== terms.scope.endsAt
}

/** The person signed in, or the one who approved an agent's call, says that this record is what the customer said. */
export async function confirmRecord(db: Db, actor: string, input: Record<string, unknown>, person: string) {
  const request = await owned(db, actor, input.requestId)
  const row = await db.prepare("SELECT id, evidence FROM proof_grants WHERE id = ? AND request_id = ?")
    .bind(key(input.recordId, "Recorded permission"), request.id).first<{ id: string; evidence: string }>()
  if (!row) return missing()
  if (unpack<Evidence>(row.evidence).outcome === "granted") await db.prepare(
    "INSERT INTO proof_grant_confirmations (grant_id, confirmed_by, confirmed_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING")
    .bind(row.id, person, now()).run()
  return { recordId: row.id, confirmed: true }
}

/** The permissions a person can read and stand behind in the studio, with the words they are about. */
export async function recordedPermissions(db: Db, actor: string, input: Record<string, unknown>, known: Noes) {
  const request = await owned(db, actor, input.requestId), { name } = unpack<Specification>(request.specification).participant
  const [sources, closed] = await Promise.all([
    rows<SourceRow>(db, "SELECT * FROM proof_sources WHERE request_id = ? ORDER BY created_at, rowid", request.id), known.closed(request.id),
  ])
  return {
    requestId: request.id,
    records: (await Promise.all(sources.map(async source => {
      const evidence = unpack<SourceEvidence>(source.evidence), records = await yesRecords(db, request.id, source.id)
      if (!records.length) return []
      const noes = await laterNoes(db, request.id, source.id, known.elsewhere)
      const back = closed.filter(no => no.sourceId === source.id), onPage = source.answer_id ? noes.page?.choices ?? [] : []
      const before = (record: { version: number }) => records.filter(other => other.version < record.version)
      return records.map(record => ({
        recordId: record.id, sourceId: source.id, words: evidence.originalText, recording: !!source.original,
        own: isHolder(record, name),
        speaker: evidence.speaker, identityEvidence: evidence.identityEvidence, sourceRef: evidence.sourceRef,
        capturedAt: evidence.capturedAt, onPage: !!source.answer_id, outcome: record.outcome, authority: record.authority,
        language: record.language, scope: record.scope, revision: record.revision,
        recordedAt: new Date(record.at).toISOString(), confirmed: record.confirmedAt !== null,
        replaced: records.some(other => other.version > record.version && change(record, other) === "ends"),
        /** It takes days from a use the customer gave before, on their page or in a record a person stands behind. */
        shortens: [...onPage.map(term => ({ term, since: before(record) })), ...before(record).filter(other => other.outcome === "granted" && other.confirmedAt !== null && isHolder(other, name))
          .map(term => ({ term, since: before(record).filter(other => other.version > term.version) }))].some(({ term, since }) => shortens(record, term, since)),
        period: period(record, records.filter(other => other.version > record.version)),
        withdrawnAt: [...takenBack(noes.page, record.scope), ...back.filter(no => sameUse(no.scope, record.scope)).map(no => no.at)]
          .sort((a, b) => a - b).map(at => new Date(at).toISOString()),
        // Somebody said no since this yes was given, or without a date that shows it was before. What was closed here
        // after a mail or a call ends every yes that was on record by then.
        refusedSince: noes.after(record).length > 0 || back.some(no => sameUse(no.scope, record.scope) && no.at >= record.at),
        final: noes.final,
      }))
    }))).flat(),
  }
}
export type RecordedYes = Awaited<ReturnType<typeof recordedPermissions>>["records"][number]

/** Whether a record is a yes of this customer that nothing since has ended. A person may still have to read it. */
export const stands = (record: RecordedYes) => record.own && record.outcome === "granted" && !record.replaced && !record.refusedSince
/** Whether a person still has to read a record before it counts. */
export const waits = (record: RecordedYes) => stands(record) && !record.confirmed && !record.shortens

/** The yeses from a mail or a call that count today, each use once and with the dates that stand for it now. */
export const writtenUses = (records: RecordedYes[]) => records.filter(record => record.confirmed && stands(record) && !record.shortens)
  .filter((record, at, all) => !all.slice(at + 1).some(next => next.sourceId === record.sourceId && sameUse(next.scope, record.scope)))
  .map(({ recordId, language, scope, period }) => ({ id: recordId, language, scope: { ...scope, ...period } }))

/** The requests that hold a yes somebody wrote down, and whether one of them still waits for a person to read it. */
export async function writtenYes(db: Db, actor: string, known: Noes) {
  const held = await rows<{ request_id: string }>(db, `SELECT DISTINCT g.request_id FROM proof_grants g JOIN proof_requests r ON r.id=g.request_id
    WHERE r.owner=? AND g.subject LIKE 'source:%' AND json_extract(g.evidence,'$.outcome')='granted'`, actor)
  return new Map((await Promise.all(held.map(async ({ request_id }): Promise<[string, "waits" | "confirmed" | "ended"][]> => {
    // An end date somebody wrote down for a use from the page is no yes of its own.
    const records = (await recordedPermissions(db, actor, { requestId: request_id }, known)).records
      .filter(record => record.outcome === "granted" && (record.confirmed || !record.shortens))
    return records.length ? [[request_id, records.some(waits) ? "waits" : records.some(stands) ? "confirmed" : "ended"]] : []
  }))).flat())
}

/** What stops words somebody sent from standing in for an answer on the page. */
export function suppliedGaps(evidence: SourceEvidence, participant: string) {
  const same = evidence.speaker.trim().normalize("NFC") === participant.normalize("NFC")
  const gaps = sourceGaps(evidence)
  return [...new Set([
    ...gaps, ...same ? [] : [`speaker must be the person of this request, ${participant}.`],
    ...evidence.identityEvidence.trim() ? [] : ["identityEvidence is missing: say how you know that they wrote or said it."],
  ])]
}

const isHolder = (record: Evidence, participant: string) => record.authority.holder.normalize("NFC") === participant.normalize("NFC")

/** Why no recorded yes carries these words yet, in terms the one who records can act on. */
export async function recordIssue(db: Db, requestId: string, sourceId: string, participant: string) {
  const granted = (await yesRecords(db, requestId, sourceId)).filter(record => record.outcome === "granted")
  if (!granted.length) return "No yes is recorded for these words. Record it with rights.record_evidence, with this sourceId as subject"
  const own = granted.filter(record => isHolder(record, participant))
  if (!own.length) return `The recorded yes is not from the person who said the words. authority.holder must be ${participant}`
  if (own.every(record => record.confirmedAt === null))
    return `A recorded yes waits for a person. They open /app?view=stories&request=${requestId} in Muslin, read the yes and its evidence, and press This is their yes`
  return null
}

interface PageAnswer {
  outcome: string; choices: Choice[]; refused: Choice[]; at: number; withdrawn: { choice: string; at: number }[]
}

async function pageAnswer(db: Db, requestId: string): Promise<PageAnswer | null> {
  const row = await db.prepare(`SELECT a.id, a.outcome, a.evidence, a.created_at, r.specification FROM proof_answers a
    JOIN proof_requests r ON r.id = a.request_id WHERE a.request_id = ? AND a.review_id IS NULL`)
    .bind(requestId).first<{ id: string; outcome: string; evidence: string; created_at: number; specification: string }>()
  if (!row) return null
  const { choices } = unpack<AnswerEvidence>(row.evidence)
  return {
    outcome: row.outcome, choices, at: row.created_at,
    // Every use they were asked for on the page and did not give there.
    refused: unpack<Specification>(row.specification).choices.filter(offered => !choices.some(({ id: given }) => given === offered.id)),
    withdrawn: await rows(db, "SELECT choice, created_at AS at FROM proof_withdrawals WHERE answer_id = ?", row.id),
  }
}

const takenBack = (page: PageAnswer | null, use: Use) => (page?.withdrawn ?? []).filter(({ choice }) => choice === "private_intake" ||
  page!.choices.some(offered => offered.id === choice && !useMismatch(offered.scope, use))).map(({ at }) => at)

/** When the customer refused this use on their page. */
const refusedOnPage = (page: PageAnswer | null, use: Use) =>
  page && (page.outcome === "declined" || page.refused.some(term => !useMismatch(term.scope, use))) ? [page.at] : []

/** A no in a letter or a call about other words of the same person. */
interface OtherNo { sourceId: string; scope: Scope; at: number }

const otherNoes = async (db: Db, requestId: string): Promise<OtherNo[]> => (await rows<{ subject: string; scope: string; at: number }>(db, `
  SELECT subject, json_extract(evidence, '$.scope') AS scope, created_at AS at FROM proof_grants WHERE request_id = ? AND subject LIKE 'source:%'
    AND json_extract(evidence, '$.outcome') = 'declined' AND json_extract(evidence, '$.revision') IS NULL`, requestId))
  .map(row => ({ sourceId: row.subject.slice("source:".length), scope: unpack<Scope>(row.scope), at: row.at }))

/** The latest a yes can have been given. Words that were sent carry their own date, and an agent can write them down
 *  long after. A no from the time between them came after the yes. */
const givenBy = (record: { at: number }, source: { answer_id: string | null; evidence: string }) => source.answer_id ? record.at
  : Math.min(record.at, Date.parse(unpack<SourceEvidence>(source.evidence).capturedAt ?? "") || record.at)

/** A no in a letter or a call that was kept as a source of its own, with no yes to that use before it. It is about none of
 *  the words there, so it counts for every yes to that use that the customer gave before. */
export async function noesByLetter(db: Db, requestId: string): Promise<{ scope: Scope; at: number }[]> {
  const letters = await rows<{ id: string }>(db, `SELECT s.id FROM proof_sources s WHERE s.request_id = ? AND s.answer_id IS NULL AND EXISTS (
    SELECT 1 FROM proof_grants g WHERE g.request_id = s.request_id AND g.subject = 'source:' || s.id AND json_extract(g.evidence, '$.outcome') = 'declined')`, requestId)
  return (await Promise.all(letters.map(async ({ id: sourceId }) => {
    const records = await yesRecords(db, requestId, sourceId)
    return records.filter(no => no.outcome === "declined" && no.current && !no.revision &&
      !records.some(yes => yes.outcome === "granted" && yes.version < no.version && sameUse(yes.scope, no.scope)))
  }))).flat()
}

/** Every no from the time after a recorded yes, wherever it was given, but for the reviews of one piece and later records of the same words. */
async function laterNoes(db: Db, requestId: string, sourceId: string, noElsewhere: Noes["elsewhere"]) {
  const [source, page, others, elsewhere] = await Promise.all([
    db.prepare("SELECT answer_id, evidence FROM proof_sources WHERE id = ? AND request_id = ?").bind(sourceId, requestId)
      .first<{ answer_id: string | null; evidence: string }>(),
    pageAnswer(db, requestId), otherNoes(db, requestId), noElsewhere(requestId),
  ])
  const given = (record: { at: number }) => source ? givenBy(record, source) : record.at
  // Taking everything back is final for this request. No later yes to it counts, whenever it was given.
  const everything = (page?.withdrawn ?? []).filter(({ choice }) => choice === "private_intake").map(({ at }) => at)
  const after = (record: { at: number; scope: Scope }) => [...everything, ...[
    ...takenBack(page, record.scope), ...refusedOnPage(page, record.scope), ...elsewhere === null ? [] : [elsewhere],
    ...others.filter(other => other.sourceId !== sourceId && !useMismatch(other.scope, record.scope)).map(other => other.at),
  ].filter(at => at >= given(record))]
  return { page, given, after, final: everything.length > 0 }
}

/** Uses that rest on a recorded yes. Each one is a yes of its own: what came after it ends or shortens it, and nothing before. */
export async function recordedTerms(
  db: Db, binding: { request_id: string; source_id: string }, participant: string, review: StudioReview | null, noElsewhere: Noes["elsewhere"],
) {
  const all = await yesRecords(db, binding.request_id, binding.source_id)
  if (!all.some(record => record.outcome === "granted" && record.confirmedAt !== null)) return []
  const [noes, reviews] = await Promise.all([
    laterNoes(db, binding.request_id, binding.source_id, noElsewhere), studioReviews(db, binding.request_id, participant, review),
  ])
  const records = all.filter(record => !record.revision ||
    (record.revision.id === review?.revision.id && record.revision.version === review.revision.version))
  return records.flatMap(record => {
    if (record.outcome !== "granted" || record.confirmedAt === null || !isHolder(record, participant)) return []
    const newer = records.filter(other => other.version > record.version), given = noes.given(record)
    const intake = (noes.page?.withdrawn ?? []).filter(item => item.choice === "private_intake").map(item => item.at)
    const held = [
      ...noes.after(record),
      ...reviews.flatMap(decision => [
        ...decision.withdrawn.filter(([id]) => decision.choices.some(term => term.id === id && !useMismatch(term.scope, record.scope))).map(([, at]) => at),
        ...decision.row.outcome !== "confirmed" && (!decision.offered.length ||
          decision.offered.some(term => !useMismatch(term.scope, record.scope))) ? [decision.row.created_at] : [],
      ]).filter(at => at >= given),
    ]
    const changed = newer.filter(other => change(record, other) === "ends").map(other => other.at)
    const reason = intake.length ? "Participant withdrew or narrowed private intake"
      : held.length ? "Participant withdrew or declined this use after the recorded yes"
        : changed.length ? "A later authority record changed this use" : null
    const first = Math.min(...intake, ...held, ...changed)
    return [{
      record, period: period(record, newer),
      // A no without a date ends it from the start.
      restriction: reason && { reason, at: first === Infinity ? record.at : first },
    }]
  })
}

/** Why a yes written down now for these words opens nothing: a no that is already here came after it, or the customer took
 *  everything back on their page, which is final for the request. */
export async function refusedSince(db: Db, requestId: string, sourceId: string, scope: Scope, noElsewhere: Noes["elsewhere"]): Promise<"later" | "final" | null> {
  const { after, final } = await laterNoes(db, requestId, sourceId, noElsewhere)
  return final ? "final" : after({ scope, at: now() }).length ? "later" : null
}

/** The uses given on the page, each with the dates that stand for it now that somebody may have written down an earlier end. */
export async function pageTerms(db: Db, requestId: string) {
  const sources = await rows<{ id: string }>(db, "SELECT id FROM proof_sources WHERE request_id = ? AND answer_id IS NOT NULL", requestId)
  const records = (await Promise.all(sources.map(({ id }) => yesRecords(db, requestId, id)))).flat().filter(record => record.current && !record.revision)
  return (choice: Choice): Choice => ({ ...choice, scope: { ...choice.scope, ...period(choice, records) } })
}

/** These grants come from the exact original answer or an authentic review of the exact excerpt. */
export async function participantTerms(
  db: Db,
  binding: { request_id: string; source_id: string; answer_id: string },
  original: {answer:AnswerEvidence;recordedAt:number},
  review: StudioReview | null,
) {
  const { request_id, source_id, answer_id } = binding
  const [changes, recorded, reviews, letters] = await Promise.all([
    rows<{choice:string;created_at:number}>(db, `
      SELECT w.choice,w.created_at FROM proof_withdrawals w JOIN proof_answers a ON a.id=w.answer_id
      WHERE a.id=? AND a.request_id=? AND a.review_id IS NULL`, answer_id, request_id),
    yesRecords(db, request_id, source_id),
    studioReviews(db, request_id, original.answer.participant, review), noesByLetter(db, request_id),
  ])
  const withdrawn = changes.map(row => [row.choice, row.created_at] as const)
  const records = recorded.filter(record => record.current &&
    (!record.revision || (record.revision.id === review?.revision.id && record.revision.version === review.revision.version)))
  const exact = reviews.find(decision => !decision.offered.length && decision.row.outcome === "confirmed")
  const initial = original.answer.choices.map(choice => ({
    choice, confirmed:choice.scope.edits.includes('exact_confirmation') ? exact?.row : undefined, recordedAt:original.recordedAt,
  }))
  const options = [...initial, ...reviews.filter(decision => decision.row.outcome === "confirmed")
    .flatMap(decision => decision.choices.map(choice => ({choice, confirmed:decision.row, recordedAt:decision.row.created_at})))]
  return options.map(option => {
    const {choice,confirmed,recordedAt} = option
    const intake = withdrawn.filter(([id]) => id === "private_intake").map(([, at]) => at)
    const held = [
      ...initial.flatMap(other => useMismatch(other.choice.scope, choice.scope) ? []
        : withdrawn.filter(([id]) => id === other.choice.id)),
      ...reviews.flatMap(decision => decision.withdrawn.filter(([id]) =>
        decision.choices.some(term => term.id === id && !useMismatch(term.scope, choice.scope)))),
    ].map(([, at]) => at)
    const refused = reviews.filter(decision => decision.row.outcome !== "confirmed" &&
      decision.row.created_at >= (confirmed?.created_at ?? recordedAt) &&
      (!decision.offered.length || decision.offered.some(term => !useMismatch(term.scope, choice.scope))))
      .map(decision => decision.row.created_at)
    const superseded = reviews.filter(decision => decision.row.created_at > (confirmed?.created_at ?? recordedAt) &&
      decision.choices.some(term => !useMismatch(term.scope, choice.scope) &&
        (term.language !== choice.language || json(term.scope) !== json(choice.scope))))
      .map(decision => decision.row.created_at)
    const changed = [...superseded, ...records.filter(record => change(choice, record) === "ends").map(record => record.at),
      ...letters.filter(no => no.at >= (confirmed?.created_at ?? recordedAt) && sameUse(no.scope, choice.scope)).map(no => no.at)]
    const reason = intake.length ? "Participant withdrew or narrowed private intake"
      : held.length ? "Participant withdrew or narrowed this use"
        : refused.length ? "Participant declined the reviewed material or terms"
          : changed.length ? "The current authority record changed this use" : null
    // The first of these ended the permission, whichever reason is reported.
    const restriction = reason && {reason, at:Math.min(...intake, ...held, ...refused, ...changed)}
    return {...option, restriction, period:period(choice, records)}
  })
}
