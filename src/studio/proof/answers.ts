import {
  conflict, digest, flag, holdsPrivateLink, id, invalid, json, key, linkOpen, missing, now, object, oneOf, owned, rows, sqlNow, text, unpack,
  type AnswerRow, type Db, type LinkRow, type RequestRow, type ReviewRow,
} from "./data.ts"
import { allowedUses } from "./allowed-uses.ts"
import { cancellation, tooLate } from "./cancellation.ts"
import {
  discardOriginal, inspectUpload, originalInfo, readOriginal, storeOriginal, type Original,
} from "./media.ts"
import { recordedPermissions, writtenUses } from "./rights.ts"
import { namedAs, selected, type Choice, type Noes, type Specification } from "./terms.ts"

export interface AnswerEvidence {
  participant: string
  actor: { method: "scoped_link_self_attestation"; name: string }
  choices: Choice[]
  recordingTerms: string | null
  originalText: string
  cameraOperator: string
  comment: string
  /** How the customer asked to be named, when they said so. Every use they gave carries it as its attribution. */
  nameAs?: string
}

export function answerView(answer: AnswerRow) {
  return {
    receiptId: answer.id,
    linkId: answer.link_id,
    reviewId: answer.review_id,
    outcome: answer.outcome,
    at: new Date(answer.created_at).toISOString(),
    ...unpack<AnswerEvidence>(answer.evidence),
    original: originalInfo(answer.original ? unpack<Original>(answer.original) : null),
  }
}

export async function getAnswer(db: Db, requestId: string, reviewId: string | null) {
  return db.prepare("SELECT * FROM proof_answers WHERE request_id = ? AND review_id IS ?")
    .bind(requestId, reviewId).first<AnswerRow>()
}

export interface WithdrawalRow {
  id: string
  choice: string
  request: string
  actor: string
  created_at: number
}

export function withdrawalView(row: WithdrawalRow) {
  return { ...row, request: unpack<{ type: "withdraw" | "narrow"; note: string }>(row.request) }
}

export async function withdrawalList(db: Db, answerId: string) {
  const records = await rows<WithdrawalRow>(db,
    "SELECT id, choice, request, actor, created_at FROM proof_withdrawals WHERE answer_id = ? ORDER BY created_at, rowid", answerId)
  return records.map(withdrawalView)
}

export async function readAnswer(db: Db, actor: string, input: Record<string, unknown>, original: boolean, binding: D1Database, known: Noes) {
  const request = await owned(db, actor, input.requestId)
  const reviewId = input.reviewId == null ? null : key(input.reviewId, "Review ID")
  if (reviewId) {
    const review = await db.prepare("SELECT * FROM proof_reviews WHERE id = ? AND request_id = ?")
      .bind(reviewId, request.id).first<ReviewRow>()
    if (!review) return missing()
  }
  const answer = await getAnswer(db, request.id, reviewId)
  if (!answer) return original || input.receiptId !== undefined ? missing() : { requestId: request.id, response: null }
  if (input.receiptId !== undefined && key(input.receiptId, "Response receipt") !== answer.id) return missing()
  if (original) {
    if (input.receiptId === undefined) return invalid("Supply the exact contribution receipt to read its original.")
    if (!answer.original || answer.outcome !== "returned") return missing()
    return readOriginal(binding, unpack<Original>(answer.original))
  }
  const review = reviewId ? await db.prepare(`SELECT id, revision_id, version, terms FROM proof_reviews
    WHERE id = ?`).bind(reviewId).first<ReviewRow>() : null
  const withdrawals = await withdrawalList(db, answer.id)
  // An answer that an agent reads again under an earlier approval leaves out every withdrawal recorded since.
  // `endedUses` and `stillAllowed` are always the present state, so the agent still learns which uses have ended, also by letter.
  const { endedUses, allowed } = await allowedUses(db, request.id, known)
  return {
    requestId: request.id, endedUses, stillAllowed: allowed.filter(use => use.answerId === answer.id).map(use => use.choice.id), response: answerView(answer),
    revision: review ? { id: review.revision_id, version: review.version, offered: unpack<Choice[]>(review.terms) } : null,
    // The door leaves a record out of an answer approved before it was made. The count still says that it exists.
    withdrawalCount: withdrawals.length, withdrawals,
  }
}

/** A name without what nobody sees or can choose when they type it: a phone's own apostrophes and dashes, odd spaces and marks. */
const asTyped = (name: string) => name.replace(/[‘’ʼ′`´]/g, "'").normalize("NFKC").replace(/\p{Cf}/gu, "")
  .replace(/\p{Pd}/gu, "-").replace(/\s+/g, " ").trim()

/** `unmet` holds what else is still missing, so that one refusal names all of it. */
export function participantName(input: Record<string, unknown>, spec: Specification, unmet: string[] = []) {
  const name = text(input.name, "Your name", 200, true).trim(), asked = spec.participant.name
  const same = name.normalize("NFC") === asked.normalize("NFC")
  if (!same && asTyped(name) !== asTyped(asked)) {
    unmet = [`Type your full name as it stands on this page: ${asked}.`, ...unmet]
  }
  if (unmet.length) return invalid(unmet.join(" "))
  return same ? name : asked
}

export async function submitAnswer(
  db: Db, binding: D1Database, link: LinkRow, request: RequestRow, review: ReviewRow | null,
  value: unknown, file: File | null,
) {
  const input = object(value, "Response")
  const spec = unpack<Specification>(request.specification)
  const originalText = text(input.text, "Contribution text", 18_000, true)
  const outcome = review
    ? oneOf(input.outcome, ["confirmed", "declined", "changes_requested"], "Review decision")
    : oneOf(input.outcome, ["returned", "declined"], "Contribution decision")
  const offered = review ? unpack<Choice[]>(review.terms) : spec.choices
  const grants = selected(input.choices ?? [], offered)
  const comment = text(input.comment, "Response note", 2_000, true)
  const name = participantName(input, spec, [
    ...outcome === "returned" && !file && !originalText.trim() ? ["Write your answer or add a recording."] : [],
    ...outcome === "returned" && !flag(input.recordingAccepted, "Private intake consent")
      ? ["Tick “I agree to this” under “What happens with your answer”."] : [],
    ...outcome === "confirmed" && offered.length && !grants.length
      ? ["Select the proposed terms you confirm or choose to decline."] : [],
    ...outcome === "changes_requested" && !comment.trim() ? ["Describe the change you want to request."] : [],
  ])
  if (outcome !== "returned" && outcome !== "confirmed" && grants.length) {
    return invalid("Select terms only when returning or confirming a contribution.")
  }
  if (outcome !== "returned" && file) return invalid("A recording belongs on a returned contribution.")
  const cameraOperator = text(input.cameraOperator, "Camera operator", 200, true)
  if (outcome !== "returned" && (originalText || cameraOperator)) return invalid("A contribution requires a returned response.")
  const upload = file ? await inspectUpload(file, file.name, input.durationMs) : null
  if (cameraOperator && !upload?.info.type.startsWith("video/")) {
    return invalid("A camera operator applies to a video contribution.")
  }
  const nameAs = text(input.nameAs, "Name me as", 200, true).trim()
  if (/[\x00-\x1f\x7f]/.test(nameAs)) return invalid("Name me as must be a single line.")
  if (nameAs && outcome !== "returned") return invalid("Name me as belongs to a returned contribution.")
  const evidence: AnswerEvidence = {
    participant: spec.participant.name,
    actor: { method: "scoped_link_self_attestation", name },
    choices: grants.map(choice => namedAs(choice, nameAs)),
    recordingTerms: outcome === "returned" ? spec.recordingTerms : null,
    originalText,
    cameraOperator,
    comment,
    ...nameAs && { nameAs },
  }
  const fingerprint = await digest(json({ outcome, evidence, original: upload?.info ?? null }))
  const replay = (answer: AnswerRow) => {
    if (answer.fingerprint !== fingerprint) return conflict("A different response is already recorded. Read the receipt or request a change.")
    return answerView(answer)
  }
  const existing = await getAnswer(db, request.id, link.review_id)
  if (existing) return replay(existing)
  if (holdsPrivateLink(originalText) || holdsPrivateLink(nameAs)) {
    return invalid("Your words hold a private link. Whoever reads it could answer for you. Take the link out and send them again.")
  }
  const original = upload ? await storeOriginal(binding, request.id, upload) : null
  const answerId = id()
  let saved: AnswerRow | null
  try {
    await db.prepare(`INSERT INTO proof_answers
      (id, request_id, link_id, review_id, fingerprint, outcome, evidence, original, created_at)
      SELECT ?, request_id, id, review_id, ?, ?, ?, ?, ? FROM proof_links
      WHERE id = ? AND revoked_at IS NULL AND expires_at > ${sqlNow}
      ON CONFLICT DO NOTHING`)
      .bind(answerId, fingerprint, outcome, json(evidence), original && json(original), now(), link.id).run()
    saved = await getAnswer(db, request.id, link.review_id)
  } catch (error) {
    // A failed reply can follow a successful write. Consult the primary before deleting its object.
    const committed = await getAnswer(binding.withSession("first-primary"), request.id, link.review_id)
    if (committed?.id === answerId) return answerView(committed)
    await discardOriginal(binding, original)
    throw error
  }
  if (saved?.id !== answerId) await discardOriginal(binding, original)
  // It can have been called off since this page was opened.
  if (!saved) return await cancellation(db, request.id) ? tooLate() : missing()
  return replay(saved)
}

// An answered link stays open for as long as the person can withdraw. The first request of either kind ends the use.
const sameRequests = 10

/** Whether a customer who declined on their page can take everything back there: they said yes in a mail or a call since,
 *  or did so before and sent this twice. */
async function gaveLater(db: Db, request: RequestRow, answer: AnswerRow, known: Noes) {
  if (answer.review_id) return false
  return (await withdrawalList(db, answer.id)).some(row => row.choice === "private_intake") ||
    writtenUses((await recordedPermissions(db, request.owner, { requestId: request.id }, known)).records).length > 0
}

export async function requestWithdrawal(db: Db, request: RequestRow, link: LinkRow, value: unknown, known: Noes) {
  const spec = unpack<Specification>(request.specification)
  const input = object(value, "Withdrawal request")
  const actor = participantName(input, spec)
  const answer = await getAnswer(db, request.id, link.review_id)
  if (!answer) return missing()
  const clientKey = key(input.key, "Withdrawal key")
  const choice = key(input.choice, "Permission to narrow or withdraw")
  const evidence = unpack<AnswerEvidence>(answer.evidence)
  if (!evidence.choices.some(option => option.id === choice) &&
      !(choice === "private_intake" && (answer.outcome === "returned" || await gaveLater(db, request, answer, known)))) return missing()
  const type = oneOf(input.type, ["narrow", "withdraw"], "Withdrawal action")
  const written = text(input.note, "Requested change", 2_000, true)
  if (type === "narrow" && !written.trim()) return invalid("Write what you still allow, so that they can ask you for that.")
  const note = type === "narrow" ? written.trim() : written
  const details = json({ type, note })
  await db.prepare(`INSERT INTO proof_withdrawals (id, answer_id, link_id, client_key, choice, request, actor, created_at)
    SELECT ?, ?, l.id, ?, ?, ?, ?, ? FROM proof_links l
    WHERE l.id = ? AND ${linkOpen} AND (SELECT count(*) FROM proof_withdrawals
      WHERE answer_id = ? AND choice = ? AND json_extract(request, '$.type') = ?) < ${sameRequests}
    ON CONFLICT DO NOTHING`)
    .bind(id(), answer.id, clientKey, choice, details, actor, now(), link.id, answer.id, choice, type).run()
  const saved = await db.prepare(`SELECT id, choice, request, actor, created_at FROM proof_withdrawals
    WHERE answer_id = ? AND client_key = ?`).bind(answer.id, clientKey)
    .first<WithdrawalRow>()
  if (!saved) {
    const same = (await withdrawalList(db, answer.id)).filter(row => row.choice === choice && row.request.type === type)
    if (same.length < sameRequests) return missing()
    // The use has already ended, so the receipt for that is the answer.
    if (type === "withdraw") return same[0]
    return conflict(`You have already sent ${sameRequests} changes to this permission. You can still withdraw it.`)
  }
  if (saved.choice !== choice || saved.request !== details) return conflict("This receipt key already records a different request.")
  return withdrawalView(saved)
}
