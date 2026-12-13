import { getAnswer, type AnswerEvidence } from "./answers.ts"
import {
  conflict, id, invalid, iso, json, key, missing, now, oneOf, owned, text, unpack,
  type Db, type SourceRow,
} from "./data.ts"
import {
  discardOriginal, inspectUpload, originalInfo, readOriginal, storeOriginal, type Original,
} from "./media.ts"

export interface SourceEvidence {
  kind: "participant" | "company_recording" | "third_party" | "unverified" | "business_evidence"
  originalText: string
  speaker: string
  sourceRef: string
  custodian: string
  capturedAt: string | null
  identityEvidence: string
  recordingPermission: string
  cameraOperator: string
}

export function sourceGaps(evidence: SourceEvidence): string[] {
  if (evidence.kind === "participant") return []
  const gaps = []
  if (evidence.kind === "third_party" || evidence.kind === "unverified") gaps.push("Authentic origin has not been established.")
  if (!evidence.sourceRef) gaps.push("Source reference is missing.")
  if (!evidence.custodian) gaps.push("Custodian is missing.")
  if (!evidence.capturedAt) gaps.push("Source date is missing.")
  if (evidence.kind !== "business_evidence") {
    if (!evidence.speaker || !evidence.identityEvidence) gaps.push("Actual speaker or identity evidence is missing.")
    if (!evidence.recordingPermission) gaps.push("Private intake or recording permission evidence is missing.")
  }
  return gaps
}

export function sourceView(source: SourceRow) {
  const evidence = unpack<SourceEvidence>(source.evidence)
  return {
    sourceId: source.id, sourceRevision: 1, evidence, gaps: sourceGaps(evidence), receiptId: source.answer_id,
    original: originalInfo(source.original ? unpack<Original>(source.original) : null),
    attachedBy: source.actor, attachedAt: new Date(source.created_at).toISOString(),
  }
}

export async function findSource(db: Db, requestId: string, value: unknown): Promise<SourceRow> {
  const row = await db.prepare("SELECT * FROM proof_sources WHERE request_id = ? AND id = ?")
    .bind(requestId, key(value, "Source ID")).first<SourceRow>()
  return row ?? missing()
}

export async function attachSource(db: Db, binding: D1Database, actor: string, input: Record<string, unknown>) {
  const request = await owned(db, actor, input.requestId)
  const clientKey = key(input.key, "Source attachment key")
  const receiptId = input.receiptId === undefined ? null : key(input.receiptId, "Contribution receipt")
  const findExisting = (reader: Db) => reader.prepare(`SELECT * FROM proof_sources
    WHERE request_id = ? AND (client_key = ? OR answer_id = ?) ORDER BY client_key = ? DESC LIMIT 1`)
    .bind(request.id, clientKey, receiptId, clientKey).first<SourceRow>()
  let evidence: SourceEvidence
  let pending: Awaited<ReturnType<typeof inspectUpload>> | null = null
  let original: Original | null = null
  if (receiptId) {
    const answer = await getAnswer(db, request.id, null)
    if (!answer || answer.id !== receiptId || answer.outcome !== "returned") return missing()
    if (input.file !== undefined || input.text !== undefined || input.kind !== undefined) {
      return invalid("Attach the exact received contribution using only its receipt.")
    }
    const supplied = unpack<AnswerEvidence>(answer.evidence)
    original = answer.original ? unpack<Original>(answer.original) : null
    evidence = {
      kind: "participant",
      originalText: supplied.originalText,
      speaker: supplied.actor.name,
      sourceRef: answer.id,
      custodian: request.owner,
      capturedAt: null,
      identityEvidence: "Scoped-link self-attestation on " + answer.id,
      recordingPermission: supplied.recordingTerms ?? "",
      cameraOperator: supplied.cameraOperator,
    }
  } else {
    evidence = {
      kind: oneOf(input.kind, ["company_recording", "third_party", "unverified", "business_evidence"], "Source kind"),
      originalText: text(input.text, "Original source text", 36_000, true),
      speaker: text(input.speaker, "Actual speaker", 200, true),
      sourceRef: text(input.sourceRef, "Original source reference", 2_000, true),
      custodian: text(input.custodian, "Custodian", 500, true),
      capturedAt: iso(input.capturedAt, "Source date", true),
      identityEvidence: text(input.identityEvidence, "Identity evidence", 3_000, true),
      recordingPermission: text(input.recordingPermission, "Recording or private intake permission evidence", 4_000, true),
      cameraOperator: text(input.cameraOperator, "Camera operator", 200, true),
    }
    if (input.file !== undefined) {
      if (!(input.file instanceof Blob)) return invalid("Provide the original as a file or blob.")
      pending = await inspectUpload(input.file, input.filename ?? (input.file instanceof File ? input.file.name : undefined), input.durationMs)
    }
    if (!evidence.originalText.trim() && !pending && !evidence.sourceRef) return invalid("Add original content or a source reference.")
  }
  const originalMetadata = pending?.info ?? originalInfo(original)
  const replay = (row: SourceRow) => {
    const recorded = row.original ? originalInfo(unpack<Original>(row.original)) : null
    if (row.answer_id !== receiptId || row.evidence !== json(evidence) || json(recorded) !== json(originalMetadata)) {
      return conflict("This source key already attaches different evidence.")
    }
    return sourceView(row)
  }
  const existing = await findExisting(db)
  if (existing) return replay(existing)
  if (pending) original = await storeOriginal(binding, request.id, pending)
  const sourceId = id()
  let saved: SourceRow | null
  try {
    await db.prepare(`INSERT INTO proof_sources
      (id, request_id, answer_id, client_key, evidence, original, actor, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`)
      .bind(sourceId, request.id, receiptId, clientKey, json(evidence), original && json(original), actor, now()).run()
    saved = await findExisting(db)
  } catch (error) {
    const committed = await findExisting(binding.withSession("first-primary"))
    if (committed?.id === sourceId) return sourceView(committed)
    if (pending) await discardOriginal(binding, original)
    throw error
  }
  if (saved?.id !== sourceId && pending) await discardOriginal(binding, original)
  if (!saved) throw new Error("Attached source missing")
  return replay(saved)
}

export async function readSource(db: Db, binding: D1Database, actor: string, input: Record<string, unknown>, original: boolean) {
  const request = await owned(db, actor, input.requestId)
  const source = await findSource(db, request.id, input.sourceId)
  if (original) {
    if (!source.original) return missing()
    return readOriginal(binding, unpack<Original>(source.original))
  }
  return { requestId: request.id, ...sourceView(source) }
}
