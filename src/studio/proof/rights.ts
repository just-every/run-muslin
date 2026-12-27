import { allowedUses } from "./allowed-uses.ts"
import { getAnswer, withdrawalList, type AnswerEvidence } from "./answers.ts"
import { isCancelled, nothingRecorded, refuseCancelled } from "./cancellation.ts"
import {
  conflict, digest, id, integer, invalid, json, key, list, literal, missing, now, object, oneOf, owned, rows, text, unpack,
  type Db, type RequestRow, type SourceRow,
} from "./data.ts"
import { customersNoes, materialRecords, waitingMaterial, type MaterialRecord } from "./material.ts"
import { knownOf, laterNoes, takenBack, type Known } from "./noes.ts"
import { amongOthers, byRequest, change, isAbout, isHolder, noesByLetter, period, recordsOf, useMismatch, type Evidence, type WrittenRecord } from "./records.ts"
import { citations, getRevision, type Material } from "./revisions.ts"
import type { ReviewMaterial } from "./reviews.ts"
import { findSource, sourceGaps, type SourceEvidence } from "./sources.ts"
import { carriedChoice, edits, noNoes, sameUse, scope, type Choice, type Noes, type Scope, type Specification, type Use } from "./terms.ts"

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
      AND (? = 'declined' OR NOT EXISTS (SELECT 1 FROM proof_requests r WHERE r.id = ? AND ${isCancelled("r.id")}))
    ON CONFLICT DO NOTHING`)
    .bind(id(), request.id, clientKey, name, scopeKey, expected + 1, json(evidence), actor, now(), request.id, name, expected, evidence.outcome, request.id).run()
  const saved = await db.prepare("SELECT * FROM proof_grants WHERE request_id = ? AND client_key = ?")
    .bind(request.id, clientKey).first<GrantRow>()
  if (!saved && evidence.outcome === "granted") await refuseCancelled(db, request.id, nothingRecorded)
  if (!saved || saved.subject !== name || saved.version !== expected + 1 || saved.evidence !== json(evidence)) {
    return conflict("The permission subject has a newer or different record. Read its current evidence.")
  }
  return { ...saved, evidence }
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
    endedUses: (await allowedUses(db, requestId, known)).endedUses, withdrawals: await withdrawalList(db, answer.id),
  }
}

type Documented = Evidence & { id: string }

function documentedOptions(documented: Documented[], revision: Revision | null, use: Use) {
  const options: GrantOption[] = []
  const reasons: string[] = []
  for (const { id, ...evidence } of documented) {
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
    options.push({ id, scope: evidence.scope, confirmed: exact, held: false })
  }
  return { options, reasons, blocked: false }
}

interface GrantOption {
  id: string
  scope: Scope
  confirmed: boolean
  held: boolean
}
/** A use given on the page. `reviewedNo` is when the customer took it back on the review of one piece, and `takenBack` says
 *  that they took it back with the button on a page. Without that it ended by a letter or with a review they sent back. */
interface PageOption extends GrantOption { language: string; reviewedNo: number | null; takenBack: boolean }

/** Only a yes that a person stands behind counts, and only as long as nothing since ended it. */
function standingOptions({ options, reasons, blocked }: ReturnType<typeof documentedOptions>, records: (RecordedYes | MaterialRecord)[]) {
  const written = records.filter(record => options.some(option => option.id === record.recordId))
  const found = options.flatMap(option => {
    const record = written.find(item => item.recordId === option.id)
    return record?.confirmed && stands(record) ? [{ ...option, scope: { ...option.scope, ...record.period } }] : []
  })
  return { options: found, blocked, reasons: [...reasons, ...written.some(waits) ? ["A recorded yes waits for a person to read it."] : [],
    ...written.some(record => record.final) ? ["The participant requested withdrawal of the private intake."]
      : written.some(record => record.refusedSince) ? ["The participant said no to this use since the recorded yes."] : []] }
}

/** The noes to one exact piece that the customer gave on its review: when, and to which uses. */
async function refusedReviews(db: Db, requestId: string, revision: Revision | null) {
  const found = revision ? await rows<{ terms: string; at: number }>(db, `
    SELECT r.terms, a.created_at AS at FROM proof_reviews r JOIN proof_answers a ON a.review_id = r.id
    WHERE r.request_id = ? AND r.revision_id = ? AND r.version = ? AND a.outcome <> 'confirmed'`, requestId, revision.id, revision.version) : []
  const noes = found.map(({ terms, at }) => ({ at, offered: unpack<Choice[]>(terms) }))
  return (use: Use, since: number) => noes.some(({ at, offered }) => at >= since && (!offered.length || offered.some(term => sameUse(term.scope, use))))
}

async function participantOptions(
  db: Db, request: RequestRow, revision: Revision | null, refused: { scope: Use; at: number }[], sentBack: Awaited<ReturnType<typeof refusedReviews>>,
) {
  const options: PageOption[] = []
  const original = await getAnswer(db, request.id, null)
  if (!original || original.outcome !== "returned") return { options, blocked: false, answerId: null }
  const withdrawals = await withdrawalList(db, original.id)
  if (withdrawals.some(item => item.choice === "private_intake")) return { options, blocked: true, answerId: original.id }
  const byLetter = (scope: Scope, at: number) => refused.some(no => no.at >= at && sameUse(no.scope, scope))
  const confirmations = revision ? await rows<{ id: string; evidence: string; terms: string; withdrawals: string; created_at: number }>(db, `
    SELECT a.id, a.evidence, a.created_at, r.terms,
      (SELECT json_group_array(json_array(choice, created_at)) FROM proof_withdrawals WHERE answer_id = a.id) AS withdrawals
    FROM proof_reviews r JOIN proof_answers a ON a.review_id = r.id
    WHERE r.request_id = ? AND r.revision_id = ? AND r.version = ? AND a.outcome = 'confirmed'
    ORDER BY a.created_at DESC, a.rowid DESC`, request.id, revision.id, revision.version) : []
  const exactApproval = confirmations.find(answer => unpack<unknown[]>(answer.terms).length === 0)
  for (const choice of unpack<AnswerEvidence>(original.evidence).choices) {
    const exact = choice.scope.edits.includes("exact_confirmation") ? exactApproval : undefined
    const takenBack = withdrawals.some(item => item.choice === choice.id)
    options.push({
      id: original.id + ":" + choice.id + (exact ? ":" + exact.id : ""),
      language: choice.language, scope: choice.scope, confirmed: !!exactApproval, reviewedNo: null, takenBack,
      held: takenBack || byLetter(choice.scope, original.created_at) || sentBack(choice.scope, exact?.created_at ?? original.created_at),
    })
  }
  for (const answer of confirmations) {
    const changes = new Map(unpack<[string, number][]>(answer.withdrawals))
    for (const choice of unpack<AnswerEvidence>(answer.evidence).choices) {
      options.push({
        id: answer.id + ":" + choice.id, language: choice.language, scope: choice.scope, confirmed: true, reviewedNo: changes.get(choice.id) ?? null,
        takenBack: changes.has(choice.id),
        held: changes.has(choice.id) || byLetter(choice.scope, answer.created_at) || sentBack(choice.scope, answer.created_at),
      })
    }
  }
  // A yes to new terms from after a letter or a review they sent back takes the place of the one that this ended.
  const standing = options.filter(option => !option.held)
  return {
    options: options.filter(option => !option.held || option.takenBack || !standing.some(yes => sameUse(yes.scope, option.scope))),
    blocked: false, answerId: original.id,
  }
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

// A question that leaves something out reads the same whether the person said yes, said no or never answered.
const notTheirAnswer = "This says nothing about what the person answered. proof.request.status says whether they answered, and proof.response.read what they allow."

export async function checkRights(db: Db, actor: string, input: Record<string, unknown>, known: Noes) {
  const request = await owned(db, actor, input.requestId)
  if (input.use == null) return invalid("Nothing was checked, because use is missing. Send it as an object with publisher, purpose, channel, territory and audience, together with subjects or a revision. " + notTheirAnswer)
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
  const [{ known: heard, records: written }, sentBack] = await Promise.all([
    recordedOf(db, [request], known, revision).then(of => of(request.id)), refusedReviews(db, request.id, revision),
  ])
  const { words, closed } = heard
  const files = requested.some(({ target }) => !target.source) ? (await materialRecords(db, [request], () => heard, revision))(request.id) : []
  const participant = requested.some(({ target }) => target.source?.answer_id)
    ? await participantOptions(db, request, revision, [...closed, ...noesByLetter(words, revision)], sentBack) : null
  const about = written.filter(record => record.outcome === "granted" && isAbout(record, revision) && !sentBack(record.scope, Date.parse(record.givenAt)))
  const results = []
  for (const { target, edit } of requested) {
    const required: Edit[] = extraEdit ? [...new Set([edit, extraEdit])] : [edit]
    const gaps = target.source ? sourceGaps(unpack<SourceEvidence>(target.source.evidence)) : []
    const own = files.filter(record => record.subject === subjectKey(target))
    // Records are read as the card reads them: newest first, from the last yes a person stands behind.
    const current: WrittenRecord[] = (target.source ? words.find(({ sourceId }) => sourceId === target.id)?.records ?? [] : own).filter(record => record.current).reverse()
    const { options, reasons, blocked } = standingOptions(documentedOptions(current, revision, use),
      target.source ? about.filter(record => record.sourceId === target.id) : own.filter(record => record.outcome === "granted"))
    if (!blocked && participant?.answerId && target.source?.answer_id === participant.answerId) {
      if (participant.blocked) {
        options.length = 0
        reasons.push("The participant requested withdrawal of the private intake.")
      } else {
        const records = current.filter(record => !record.revision ||
          (record.revision.id === revision?.id && record.revision.version === revision.version))
        for (const option of participant.options) {
          // A yes that somebody wrote down later takes the place of one from the page that had ended.
          if (option.held && about.some(yes => yes.sourceId === target.id && yes.confirmed && stands(yes) && sameUse(yes.scope, option.scope) &&
            Date.parse(yes.givenAt) > (option.reviewedNo ?? 0))) continue
          if (records.some(record => change(option, record) === "ends")) {
            if (!useMismatch(option.scope, use)) reasons.push("A later record changed this use.")
            continue
          }
          // An end date that somebody recorded later shortens what the customer gave on their page.
          options.push({ ...option, scope: { ...option.scope, ...period(option, records) } })
        }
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
  if (!requested.length) issues.push(revision ? "No source or ingredient permissions were selected."
    : "No permission was checked, because subjects and revision are missing. Send the source, logo or supporting items the use shows as subjects, or a revision. " + notTheirAnswer)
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

/** The records about one source, each with what stands of it today, or of it for one exact piece. */
function recordsAbout(source: SourceRow, known: Known, name: string, piece: Evidence["revision"]) {
  const records = known.words.find(({ sourceId }) => sourceId === source.id)?.records ?? []
  if (!records.length) return []
  const evidence = unpack<SourceEvidence>(source.evidence), { endedOnPage } = laterNoes(known, source)
  const onPage = source.answer_id ? (known.page?.choices ?? []).filter(term => !endedOnPage(term)) : []
  return records.map(record => {
    const noes = laterNoes(known, source, piece ?? record.revision)
    return {
      recordId: record.id, sourceId: source.id, words: evidence.originalText, recording: !!source.original,
      own: isHolder(record, name),
      speaker: evidence.speaker, identityEvidence: evidence.identityEvidence, sourceRef: evidence.sourceRef,
      capturedAt: evidence.capturedAt, onPage: !!source.answer_id, outcome: record.outcome, authority: record.authority,
      language: record.language, scope: record.scope, revision: record.revision,
      recordedAt: new Date(record.at).toISOString(), givenAt: new Date(noes.given(record)).toISOString(), confirmed: record.confirmedAt !== null,
      ...amongOthers(record, records, piece, other => isHolder(other, name) && !noes.after(other).length, onPage),
      withdrawnAt: (source.answer_id ? noes.back(record.scope)
        : [...takenBack(known.page, record.scope), ...known.closed.filter(no => sameUse(no.scope, record.scope)).map(no => no.at)].sort((a, b) => a - b))
        .map(at => new Date(at).toISOString()),
      // Somebody said no since this yes was given, or without a date that shows it was before.
      refusedSince: noes.after(record).length > 0, final: noes.everything.length > 0,
    }
  })
}
export type RecordedYes = ReturnType<typeof recordsAbout>[number]

/** What is written down for each of these requests, read for all of them at once. */
async function recordedOf(db: Db, requests: Pick<RequestRow, "id" | "specification">[], noes: Noes, piece: Evidence["revision"] = null) {
  const ids = requests.map(({ id }) => id)
  const [sources, known] = await Promise.all([
    rows<SourceRow>(db, "SELECT * FROM proof_sources WHERE request_id IN (SELECT value FROM json_each(?)) ORDER BY created_at, rowid", json(ids)).then(byRequest),
    knownOf(db, ids, noes),
  ])
  const names = new Map(requests.map(({ id, specification }) => [id, unpack<Specification>(specification).participant.name]))
  return (requestId: string) => ({
    known: known(requestId), records: sources(requestId).flatMap(source => recordsAbout(source, known(requestId), names.get(requestId)!, piece)),
  })
}

/** The permissions a person can read and stand behind in the studio: `records` with the words they are about, and `material`
 *  for a picture, a logo or another file. */
export async function recordedPermissions(db: Db, actor: string, input: Record<string, unknown>, known: Noes) {
  const request = await owned(db, actor, input.requestId), { known: heard, records } = (await recordedOf(db, [request], known))(request.id)
  return { requestId: request.id, records, material: (await materialRecords(db, [request], () => heard))(request.id) }
}

/** The same for several requests of this owner. */
export async function recordedFor(db: Db, actor: string, requestIds: string[], known: Noes): Promise<(requestId: string) => RecordedYes[]> {
  const requests = await rows<RequestRow>(db, "SELECT * FROM proof_requests WHERE owner = ? AND id IN (SELECT value FROM json_each(?))", actor, json(requestIds))
  const found = new Map(requests.map(({ id }) => [id, true])), of = requests.length ? await recordedOf(db, requests, known) : null
  return requestId => of && found.has(requestId) ? of(requestId).records : []
}

/** Whether a record is a yes of this customer that nothing since has ended. A person may still have to read it. */
export const stands = (record: RecordedYes | MaterialRecord) => record.own && record.outcome === "granted" && !record.replaced && !record.refusedSince
/** Whether a person still has to read a record before it counts. */
export const waits = (record: RecordedYes | MaterialRecord) => stands(record) && !record.confirmed && !record.shortens
/** The yeses to a picture, a logo or another file that a person of this studio still has to read, by request. */
export const materialYes = (db: Db, actor: string, known: Noes) => waitingMaterial(db, actor, known, waits)

/** The yeses from a mail or a call that count today, each use once and with the dates that stand for it now. */
export const writtenUses = (records: RecordedYes[]) => records.filter(record => record.confirmed && stands(record) && !record.shortens)
  .filter((record, at, all) => !all.slice(at + 1).some(next => next.sourceId === record.sourceId && sameUse(next.scope, record.scope)))
  .map(({ recordId, language, scope, period, revision }) => ({ id: recordId, language, scope: { ...scope, ...period }, revision }))

/** The requests that hold a yes somebody wrote down, and whether one of them still waits for a person to read it. `no` is
 *  a request in which only a no of this customer is written down. `only` looks at one request. */
export async function writtenYes(db: Db, actor: string, known: Noes, only: string | null = null) {
  const held = await rows<{ request_id: string }>(db, `SELECT DISTINCT g.request_id FROM proof_grants g JOIN proof_requests r ON r.id=g.request_id
    WHERE r.owner=? AND g.subject LIKE 'source:%' AND (?2 IS NULL OR r.id=?2)`, actor, only)
  const recorded = await recordedFor(db, actor, held.map(({ request_id }) => request_id), known)
  return new Map(held.flatMap(({ request_id }): [string, "waits" | "confirmed" | "ended" | "no"][] => {
    // Somebody else, such as a photographer, can stand beside the words of this customer and does not answer for them.
    const all = recorded(request_id).filter(record => record.own)
    // An end date somebody wrote down for a use from the page is no yes of its own.
    const records = all.filter(record => record.outcome === "granted" && (record.confirmed || !record.shortens))
    if (records.length) return [[request_id, records.some(waits) ? "waits" : records.some(stands) ? "confirmed" : "ended"]]
    return all.some(record => record.outcome === "declined" && !record.revision) ? [[request_id, "no"]] : []
  }))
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

const recordsFor = async (db: Db, requestId: string, sourceId: string): Promise<WrittenRecord[]> =>
  (await recordsOf(db, [requestId]))(requestId).find(words => words.sourceId === sourceId)?.records ?? []

/** Why no recorded yes carries these words yet, in terms the one who records can act on. */
export async function recordIssue(db: Db, requestId: string, sourceId: string, participant: string) {
  const granted = (await recordsFor(db, requestId, sourceId)).filter(record => record.outcome === "granted")
  if (!granted.length) return "No yes is recorded for these words. Record it with rights.record_evidence, with this sourceId as subject"
  const own = granted.filter(record => isHolder(record, participant))
  if (!own.length) return `The recorded yes is not from the person who said the words. authority.holder must be ${participant}`
  if (own.every(record => record.confirmedAt === null))
    return `A recorded yes waits for a person. They open /app?view=stories&request=${requestId} in Muslin, read the yes and its evidence, and press This is their yes`
  return null
}

const sourceOf = (db: Db, requestId: string, sourceId: string) => db.prepare("SELECT * FROM proof_sources WHERE id = ? AND request_id = ?")
  .bind(sourceId, requestId).first<SourceRow>()

/** Uses that rest on a recorded yes. Each one is a yes of its own: what came after it ends or shortens it, and nothing before.
 *  What was closed in the studio after a mail or a call is not counted here: the studio adds it to every permission. */
export async function recordedTerms(
  db: Db, binding: { request_id: string; source_id: string }, participant: string, review: StudioReview | null, noElsewhere: Noes["elsewhere"],
) {
  const { request_id: requestId, source_id: sourceId } = binding, all = await recordsFor(db, requestId, sourceId)
  if (!all.some(record => record.outcome === "granted" && record.confirmedAt !== null)) return []
  const [source, known, reviews] = await Promise.all([
    sourceOf(db, requestId, sourceId), knownOf(db, [requestId], { ...noNoes, elsewhere: noElsewhere }).then(of => of(requestId)),
    studioReviews(db, requestId, participant, review),
  ])
  if (!source) return []
  const piece = review?.revision ?? null, noes = laterNoes(known, source, piece)
  const records = all.filter(record => isAbout(record, piece))
  return records.flatMap(record => {
    if (record.outcome !== "granted" || record.confirmedAt === null || !isHolder(record, participant)) return []
    const newer = records.filter(other => other.version > record.version), given = noes.given(record)
    const intake = noes.everything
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
      record, given, period: period(record, newer),
      // A no without a date ends it from the start.
      restriction: reason && { reason, at: first === Infinity ? record.at : first },
    }]
  })
}

/** What stands against a yes written down now for these words. `refused`: a no that is already here came after it, or the
 *  customer took everything back on their page, which is final for the request. `back`: when they took the use back, where
 *  only a person can tell whether this yes came later. `another` names the customer where the yes to their own words comes
 *  from somebody else: it opens nothing, and it can end what the customer allowed for the same words. */
export async function against(
  db: Db, requestId: string, { kind, id }: { kind: string; id: string }, evidence: Pick<Evidence, "authority" | "scope" | "revision">, noes: Noes,
): Promise<{ refused: "later" | "final" | null; back: number[]; another?: string }> {
  const { scope, revision } = evidence
  const [source, request, known] = await Promise.all([kind === "source" ? sourceOf(db, requestId, id) : null,
    db.prepare("SELECT specification FROM proof_requests WHERE id = ?").bind(requestId).first<RequestRow>(), knownOf(db, [requestId], noes)])
  const participant = request && unpack<Specification>(request.specification).participant.name
  if (source && participant && !isHolder(evidence, participant)) return { refused: null, back: [], another: participant }
  const since = source ? laterNoes(known(requestId), source, revision)
    : kind !== "source" && participant ? customersNoes(known(requestId), kind + ":" + id, evidence, participant) : null
  if (!since) return { refused: null, back: [] }
  const { after, everything, back } = since
  return { refused: everything.length ? "final" : after({ scope, at: now() }).length ? "later" : null, back: back(scope) }
}

/** These grants come from the exact original answer or an authentic review of the exact excerpt. */
export async function participantTerms(
  db: Db,
  binding: { request_id: string; source_id: string; answer_id: string },
  original: {answer:AnswerEvidence;recordedAt:number},
  review: StudioReview | null,
) {
  const { request_id, source_id, answer_id } = binding
  const [changes, words, reviews] = await Promise.all([
    rows<{choice:string;created_at:number}>(db, `
      SELECT w.choice,w.created_at FROM proof_withdrawals w JOIN proof_answers a ON a.id=w.answer_id
      WHERE a.id=? AND a.request_id=? AND a.review_id IS NULL`, answer_id, request_id),
    recordsOf(db, [request_id]).then(of => of(request_id)), studioReviews(db, request_id, original.answer.participant, review),
  ])
  const piece = review?.revision ?? null
  const letters = noesByLetter(words, piece), recorded = words.find(({ sourceId }) => sourceId === source_id)?.records ?? []
  const withdrawn = changes.map(row => [row.choice, row.created_at] as const)
  const records = recorded.filter(record => record.current && isAbout(record, piece))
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
      // Looking over the finished piece is no new yes to a use they said no to in between.
      ...letters.filter(no => no.at >= recordedAt && sameUse(no.scope, choice.scope)).map(no => no.at)]
    const reason = intake.length ? "Participant withdrew or narrowed private intake"
      : held.length ? "Participant withdrew or narrowed this use"
        : refused.length ? "Participant declined the reviewed material or terms"
          : changed.length ? "The current authority record changed this use" : null
    // The first of these ended the permission, whichever reason is reported.
    const restriction = reason && {reason, at:Math.min(...intake, ...held, ...refused, ...changed)}
    return {...option, restriction, period:period(choice, records)}
  })
}
