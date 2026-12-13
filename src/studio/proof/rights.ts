import { getAnswer, withdrawalList, type AnswerEvidence } from "./answers.ts"
import {
  conflict, id, integer, invalid, json, key, list, literal, now, object, oneOf, owned, rows, text, unpack,
  type Db, type RequestRow, type SourceRow,
} from "./data.ts"
import { citations, getRevision, type Material } from "./revisions.ts"
import { findSource, sourceGaps, type SourceEvidence } from "./sources.ts"
import { edits, scope, type Scope } from "./terms.ts"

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
type Use = Pick<Scope, "publisher" | "purpose" | "channel" | "territory" | "audience">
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

export async function inspectRights(db: Db, actor: string, input: Record<string, unknown>) {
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

async function participantOptions(db: Db, request: RequestRow, revision: Revision | null) {
  const options: GrantOption[] = []
  const original = await getAnswer(db, request.id, null)
  if (!original) return { options, blocked: false }
  const withdrawals = await withdrawalList(db, original.id)
  if (withdrawals.some(item => item.choice === "private_intake")) return { options, blocked: true }
  const confirmations = revision ? await rows<{ id: string; evidence: string; terms: string; withdrawals: string }>(db, `
    SELECT a.id, a.evidence, r.terms,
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
      held: withdrawals.some(item => item.choice === choice.id),
    })
  }
  for (const answer of confirmations) {
    const changes = unpack<string[]>(answer.withdrawals)
    for (const choice of unpack<AnswerEvidence>(answer.evidence).choices) {
      options.push({
        id: answer.id + ":" + choice.id, scope: choice.scope, confirmed: true,
        held: changes.includes(choice.id),
      })
    }
  }
  return { options, blocked: false }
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

export async function checkRights(db: Db, actor: string, input: Record<string, unknown>) {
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
  const [recorded, participant] = await Promise.all([
    requested.length ? db.batch<GrantRow>(requested.map(({ target }) => db.prepare(`
      SELECT g.id, g.subject, g.version, g.evidence, g.actor, g.created_at
      FROM proof_grants g WHERE g.request_id = ? AND g.subject = ? AND g.version = (
        SELECT MAX(version) FROM proof_grants WHERE request_id = g.request_id AND subject = g.subject AND scope_key = g.scope_key
      ) ORDER BY g.version DESC`).bind(request.id, subjectKey(target)))) : [],
    requested.some(({ target }) => target.source?.answer_id) ? participantOptions(db, request, revision) : null,
  ])
  const results = []
  for (const [index, { target, edit }] of requested.entries()) {
    const required: Edit[] = extraEdit ? [...new Set([edit, extraEdit])] : [edit]
    const gaps = target.source ? sourceGaps(unpack<SourceEvidence>(target.source.evidence)) : []
    const { options, reasons, blocked } = documentedOptions(recorded[index].results, revision, use)
    if (!blocked && target.source?.answer_id && participant) {
      if (participant.blocked) {
        options.length = 0
        reasons.push("The participant requested withdrawal of the private intake.")
      } else options.push(...participant.options)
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
