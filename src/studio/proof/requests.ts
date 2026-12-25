import type { StandingGuard } from "../../modules/agent-door/index.ts"
import { withdrawalView, type WithdrawalRow } from "./answers.ts"
import { cancellation, isCancelled, refuseCancelled } from "./cancellation.ts"
import { readReviewClip } from "./clip-media.ts"
import {
  backWords, conflict, digest, id, integer, invalid, json, key, linkOpen, missing, now, onlyLess, owned, plainName, rows, sqlNow, text, tookAllBack, unpack,
  type Db, type LinkRow, type RequestRow, type ReviewRow,
} from "./data.ts"
import { fittedMeans, intakeHeading, printedChoice, specification, type Choice, type Specification } from "./terms.ts"

export interface Packet {
  to: string
  requester: string
  subject: string
  body: string
  url: string
}

function lifetime(value: unknown): number {
  return value === undefined ? 7 * 86_400 : integer(value, "Link lifetime in seconds", 60, 30 * 86_400)
}

const greeting = (name: string) => plainName(name) ? "Hi " + name + "," : "Hi,"

export async function issueLink(db: Db, row: RequestRow, origin: string, ttl: number, review: ReviewRow | null, requester: string) {
  const spec = unpack<Specification>(row.specification)
  const linkId = id()
  const secret = id().replaceAll("-", "") + id().replaceAll("-", "")
  const url = origin + "/contribute/" + linkId + "#" + secret
  const issued = now()
  const expires = issued + ttl * 1_000
  const subject = review ? requester + " asks you to check your contribution" : "A question from " + requester
  const terms = review ? unpack<Choice[]>(review.terms) : spec.choices
  const intro = review
    ? requester + " has asked you to review the exact material and proposed terms on your private page."
    : requester + " has invited you to answer in your own words on your private page."
  // A customer reads a day, not a clock in UTC. It is the day before the link ends, so it holds wherever they live.
  const by = ttl >= 2 * 86_400
    ? new Date(expires - 86_400_000).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" })
    : new Date(expires).toLocaleString("en-US", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" }) + " UTC"
  // The company's own words open the letter, then where to answer. The exact terms follow.
  const body = [
    greeting(spec.participant.name), ...(review ? [] : [spec.prompts.join("\n\n")]),
    intro + " It takes an answer until " + by + ":\n" + url,
    "You can decline. A positive response is never required. If you want no more mail like this, say so at the end of your private page.",
    ...(terms.length && !review ? ["If you allow a use, you can say on the page how to name you, for example with your first name only."] : []),
    ...(terms.length || !review ? ["Keep this link. You can send one answer, and later take back what you allowed on the same page."] : []),
    "The page shows the same terms as this mail does below.",
    "Kind regards,\n" + requester,
    ...(!review && spec.filmingNotes ? ["Filming notes\n" + spec.filmingNotes] : []),
    ...(review ? [] : [intakeHeading + "\n" + spec.recordingTerms]),
    terms.length ? "Optional uses\n" + terms.map(printedChoice).join("\n\n") : "The contribution stays private.",
    ...fittedMeans(terms),
    ...(spec.disclosure ? ["Material connection\n" + spec.disclosure.wording] : []),
  ].join("\n\n")
  const packet: Packet = { to: spec.participant.contact, requester, subject, body, url }
  const serialized = json(packet)
  const hash = await digest(serialized)
  const tokenHash = await digest(secret)
  return db.prepare(`INSERT INTO proof_links
    (id, request_id, review_id, token_hash, packet, packet_digest, issued_at, expires_at)
    SELECT ?, id, ?, ?, ?, ?, ?, ? FROM proof_requests WHERE id = ? AND NOT ${isCancelled("proof_requests.id")}
      AND (? IS NULL OR EXISTS (SELECT 1 FROM proof_reviews WHERE id = ? AND request_id = proof_requests.id))
    ON CONFLICT DO NOTHING`)
    .bind(linkId, review?.id ?? null, tokenHash, serialized, hash, issued, expires, row.id, review?.id ?? null, review?.id ?? null)
}

/** Every word of the mail as the owner and the agent read it. The private link opens the customer's page, so it is left out. */
export const letter = (packet: Packet) => `Subject: ${packet.subject}\n\n${packet.body.replaceAll(packet.url, "[their private link]")}`

export function packetView(link: LinkRow) {
  return {
    linkId: link.id,
    reviewId: link.review_id,
    expiresAt: new Date(link.expires_at).toISOString(),
    packet: unpack<Packet>(link.packet),
    packetSha256: link.packet_digest,
  }
}

export async function currentLink(db: Db, requestId: string, reviewId: string | null) {
  return db.prepare(`SELECT * FROM proof_links WHERE request_id = ? AND review_id IS ? AND revoked_at IS NULL`)
    .bind(requestId, reviewId).first<LinkRow>()
}

export async function prepareRequest(db: Db, actor: string, input: Record<string, unknown>, origin: string, requester: string) {
  const spec = json(specification(input))
  const clientKey = key(input.key, "Request key")
  const ttl = lifetime(input.ttlSeconds)
  const row: RequestRow = { id: id(), owner: actor, specification: spec, created_at: now() }
  const existing = await db.prepare("SELECT * FROM proof_requests WHERE owner = ? AND client_key = ?")
    .bind(actor, clientKey).first<RequestRow>()
  if (!existing) {
    const link = await issueLink(db, row, origin, ttl, null, requester)
    await db.batch([
      db.prepare(`INSERT INTO proof_requests (id, owner, client_key, specification, created_at)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT (owner, client_key) DO NOTHING`)
        .bind(row.id, actor, clientKey, spec, row.created_at),
      link,
    ])
  }
  const saved = existing ?? await db.prepare("SELECT * FROM proof_requests WHERE owner = ? AND client_key = ?")
    .bind(actor, clientKey).first<RequestRow>()
  if (!saved) throw new Error("Prepared request missing")
  if (saved.specification !== spec) return conflict("This request key already has a different packet.")
  // The same key finds the request that was called off, and does not open it again.
  if (await cancellation(db, saved.id)) return { requestId: saved.id, linkId: null, state: "cancelled" }
  return { requestId: saved.id, ...activePacket(await currentLink(db, saved.id, null)) }
}

function activePacket(link: LinkRow | null) {
  if (link && link.expires_at > now()) return packetView(link)
  return { linkId: link?.id ?? null, state: link ? "expired" : "revoked" }
}

async function getLink(db: Db, requestId: string, linkId: unknown): Promise<LinkRow> {
  const row = await db.prepare("SELECT * FROM proof_links WHERE id = ? AND request_id = ?")
    .bind(key(linkId, "Link ID"), requestId).first<LinkRow>()
  return row ?? missing()
}

async function availableReview(db: Db, link: LinkRow) {
  if (!link.review_id) return null
  const review = await db.prepare("SELECT * FROM proof_reviews WHERE id = ? AND request_id = ?")
    .bind(link.review_id, link.request_id).first<ReviewRow>()
  if (!review) return missing()
  if (unpack<{ kind: string }>(review.material).kind === "clip") await readReviewClip(db, review)
  return review
}

export async function manageLink(db: Db, actor: string, action: string, input: Record<string, unknown>, origin: string, requester: string) {
  const row = await owned(db, actor, input.requestId)
  const old = await getLink(db, row.id, input.linkId)
  if (action === "expire") {
    await db.prepare("UPDATE proof_links SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?")
      .bind(now(), old.id).run()
    return { requestId: row.id, linkId: old.id, state: "revoked" }
  }
  const review = await availableReview(db, old)
  await refuseCancelled(db, row.id)
  if (action === "packet") {
    if (!await db.prepare(`SELECT 1 FROM proof_links l WHERE l.id = ? AND ${linkOpen}`).bind(old.id).first()) return conflict("Issue a current link before preparing a packet.")
    return { requestId: row.id, ...packetView(old) }
  }
  const link = await issueLink(db, row, origin, lifetime(input.ttlSeconds), review, requester)
  // Only replace the specified link. A concurrent reissue of it must keep the winner.
  await db.batch([
    db.prepare("UPDATE proof_links SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?").bind(now(), old.id),
    link,
  ])
  const active = await currentLink(db, row.id, old.review_id)
  if (!active) {
    await refuseCancelled(db, row.id)
    return conflict("The link was revoked. Reissue it to obtain a current link.")
  }
  return { requestId: row.id, ...activePacket(active) }
}

/** Holds for a request somebody cancelled, and for one that never left and whose links were all closed, as an earlier version cancelled it. */
export const cancelled = `(${isCancelled("r.id")} OR EXISTS(SELECT 1 FROM proof_links l WHERE l.request_id=r.id AND l.review_id IS NULL)
  AND NOT EXISTS(SELECT 1 FROM proof_links l WHERE l.request_id=r.id AND l.review_id IS NULL AND (l.revoked_at IS NULL OR l.opened_at IS NOT NULL))
  AND NOT EXISTS(SELECT 1 FROM proof_transport t WHERE t.request_id=r.id AND t.state<>'not_sent')
  AND NOT EXISTS(SELECT 1 FROM proof_answers a WHERE a.request_id=r.id))`

interface TransportRow {
  id: string
  request_id: string
  link_id: string
  client_key: string
  intent: "initial" | "follow_up"
  transport: string
  state: "pending" | "uncertain" | "sent" | "not_sent"
  actor: string
  created_at: number
}

interface ReceiptRow {
  id: string
  attempt_id: string
  client_key: string
  observation: string
  actual_sender: string | null
  reference: string
  evidence: string
  actor: string
  observed_at: number
}

function transportView(attempt: TransportRow, packetSha256: string, receipts: ReceiptRow[]) {
  return {
    attemptId: attempt.id, requestId: attempt.request_id, linkId: attempt.link_id,
    transport: attempt.transport, intent: attempt.intent,
    state: attempt.state, actor: attempt.actor, createdAt: attempt.created_at, packetSha256, receipts,
  }
}

async function attemptReceipt(db: Db, attempt: TransportRow) {
  const [link, evidence] = await Promise.all([
    getLink(db, attempt.request_id, attempt.link_id),
    rows<ReceiptRow>(db, "SELECT * FROM proof_transport_receipts WHERE attempt_id = ? ORDER BY observed_at, rowid", attempt.id),
  ])
  return transportView(attempt, link.packet_digest, evidence)
}

/** The ten newest answers to any request of this operator, so nobody has to ask for each request to find a new one.
 *  `named` adds who answered, for a reader who may also read the answers. */
export async function latestAnswers(db: Db, actor: string, named: boolean) {
  const found = await rows<{ receiptId: string; requestId: string; participant: string; reviewId: string | null; outcome: string; at: number }>(db,
    `SELECT a.id AS receiptId, r.id AS requestId, json_extract(r.specification, '$.participant.name') AS participant, a.review_id AS reviewId, a.outcome, a.created_at AS at
    FROM proof_answers a JOIN proof_requests r ON r.id = a.request_id
    WHERE r.owner = ? ORDER BY a.created_at DESC, a.rowid DESC LIMIT 10`, actor)
  return found.map(({ receiptId, requestId, participant, reviewId, outcome, at }) => ({
    receiptId, requestId, ...(named && { participant }), ...(reviewId && { reviewId }), outcome, at: new Date(at).toISOString(),
  }))
}

export async function requestStatus(db: Db, actor: string, input: Record<string, unknown>) {
  const row = await owned(db, actor, input.requestId)
  const [links, transport, answers, withdrawals, unattached] = await Promise.all([
    rows<Pick<LinkRow, "id" | "review_id" | "issued_at" | "expires_at" | "revoked_at" | "opened_at">>(db,
      "SELECT id, review_id, issued_at, expires_at, revoked_at, opened_at FROM proof_links WHERE request_id = ? ORDER BY issued_at, rowid", row.id),
    rows<TransportRow & { packet_digest: string; observed: string }>(db, `SELECT t.*, l.packet_digest,
      (SELECT json_group_array(json_object('id',id, 'attempt_id',attempt_id, 'client_key',client_key,
        'observation',observation, 'actual_sender',actual_sender, 'reference',reference,
        'evidence',evidence, 'actor',actor, 'observed_at',observed_at))
       FROM (SELECT * FROM proof_transport_receipts WHERE attempt_id = t.id ORDER BY observed_at, rowid)) AS observed
      FROM proof_transport t JOIN proof_links l ON l.id = t.link_id WHERE t.request_id = ? ORDER BY t.created_at, t.rowid`, row.id),
    rows<{ id: string; review_id: string | null; outcome: string; created_at: number }>(db,
      "SELECT id, review_id, outcome, created_at FROM proof_answers WHERE request_id = ? ORDER BY created_at, id", row.id),
    rows<WithdrawalRow & { receiptId: string; reviewId: string | null }>(db,
      `SELECT w.id, w.choice, w.request, w.actor, w.created_at, a.id AS receiptId, a.review_id AS reviewId
      FROM proof_withdrawals w JOIN proof_answers a ON a.id = w.answer_id
      WHERE a.request_id = ? ORDER BY w.created_at, w.id`, row.id),
    db.prepare(`SELECT COUNT(*) AS count FROM proof_original_objects
      WHERE request_id = ? AND committed_at IS NULL AND staged_at <= ?`).bind(row.id, now() - 15 * 60_000)
      .first<{ count: number }>(),
  ])
  const response = answers.find(answer => answer.review_id === null)
  const sent = transport.some(attempt => attempt.state === "sent" &&
    links.some(link => link.id === attempt.link_id && link.review_id === null))
  const opened = links.some(link => link.opened_at !== null && link.review_id === null)
  const closed = !response && !!await db.prepare(`SELECT 1 FROM proof_requests r WHERE r.id=? AND ${cancelled}`).bind(row.id).first()
  const calledOff = closed ? await cancellation(db, row.id) : null
  return {
    requestId: row.id, requester: row.owner, specification: unpack<Specification>(row.specification),
    state: response?.outcome ?? (closed ? "cancelled" : opened ? "opened" : sent ? "sent" : "prepared"), ...(calledOff && { cancellation: calledOff }),
    links, answers, withdrawals: withdrawals.map(withdrawalView), staleOriginals: unattached?.count ?? 0,
    transport: transport.map(attempt => transportView(attempt, attempt.packet_digest, unpack<ReceiptRow[]>(attempt.observed))),
  }
}

// A call on the owner's lasting yes reserves and dispatches only while that yes stands.
const whileStanding = (standing?: StandingGuard) => standing ? ` AND ${standing.sql}` : ""

export async function reserveSend(db: Db, actor: string, input: Record<string, unknown>, standing?: StandingGuard) {
  const row = await owned(db, actor, input.requestId)
  const link = await getLink(db, row.id, input.linkId)
  await availableReview(db, link)
  const clientKey = key(input.key, "Send attempt key")
  const transport = key(input.transport, "Transport")
  const intent = input.intent === "initial" || input.intent === "follow_up" ? input.intent : invalid("Choose an initial send or follow-up.")
  const attemptId = id()
  const result = await db.prepare(`INSERT INTO proof_transport
    (id, request_id, link_id, client_key, intent, transport, actor, created_at)
    SELECT ?, l.request_id, l.id, ?, ?, ?, ?, ?
    FROM proof_links l WHERE l.id = ? AND l.revoked_at IS NULL AND l.expires_at > ${sqlNow}
      AND NOT EXISTS (SELECT 1 FROM proof_answers a WHERE a.request_id = l.request_id AND a.review_id IS l.review_id)
      AND NOT ${tookAllBack("l.request_id")} AND NOT ${isCancelled("l.request_id")}
      AND (? = 'follow_up') = EXISTS (SELECT 1 FROM proof_transport t WHERE t.link_id = l.id AND t.state = 'sent')${whileStanding(standing)}
    ON CONFLICT DO NOTHING`)
    .bind(attemptId, clientKey, intent, transport, actor, now(), link.id, intent, ...standing?.values ?? []).run()
  const saved = await db.prepare("SELECT * FROM proof_transport WHERE request_id = ? AND client_key = ?")
    .bind(row.id, clientKey).first<TransportRow>()
  if (saved) {
    if (saved.link_id !== link.id || saved.transport !== transport || saved.intent !== intent) {
      return conflict("This send attempt key already describes a different operation.")
    }
    const receipt = await attemptReceipt(db, saved)
    return result.meta.changes === 1
      ? { ...receipt, disposition: "send", ...packetView(link), transportIdempotencyKey: saved.id }
      : { ...receipt, disposition: "recheck", transportIdempotencyKey: saved.id }
  }
  const unresolved = await db.prepare(`SELECT * FROM proof_transport WHERE request_id = ?
    AND state IN ('pending','uncertain')`).bind(row.id).first<TransportRow>()
  if (unresolved) return {
    ...await attemptReceipt(db, unresolved), disposition: "recheck", transportIdempotencyKey: unresolved.id,
  }
  const back = await db.prepare(`SELECT ${onlyLess("r.id")} AS less FROM proof_requests r WHERE r.id = ? AND ${tookAllBack("r.id")}`)
    .bind(row.id).first<{ less: number }>()
  if (back) return conflict(backWords(back.less))
  await refuseCancelled(db, row.id)
  return conflict("This packet cannot be sent or followed up in its current state. Read the request status."
    + (standing ? " If the owner has just taken back their lasting yes, nothing was sent. A new call waits for them, unless company policy or a newer lasting yes decides it." : ""))
}

// The winning reservation is not a licence to dispatch later. Read from the
// primary after final policy checks, without recovering the private packet.
export async function dispatchable(db: Db, actor: string, attemptId: string, packetSha256: string, standing?: StandingGuard) {
  return !!await db.prepare(`SELECT 1 FROM proof_transport t
    JOIN proof_links l ON l.id=t.link_id AND l.request_id=t.request_id
    JOIN proof_requests r ON r.id=t.request_id
    WHERE t.id=? AND t.actor=? AND r.owner=? AND t.state='pending'
      AND l.packet_digest=? AND l.revoked_at IS NULL AND l.expires_at>${sqlNow}
      AND NOT EXISTS (SELECT 1 FROM proof_answers a WHERE a.request_id=t.request_id AND a.review_id IS l.review_id)
      AND NOT ${tookAllBack("t.request_id")} AND NOT ${isCancelled("t.request_id")}${whileStanding(standing)}`)
    .bind(attemptId, actor, actor, packetSha256, ...standing?.values ?? []).first()
}

export async function transportReceipt(db: Db, actor: string, input: Record<string, unknown>, record: boolean) {
  const row = await owned(db, actor, input.requestId)
  const attemptId = key(input.attemptId, "Send attempt ID")
  const attempt = await db.prepare("SELECT * FROM proof_transport WHERE id = ? AND request_id = ?")
    .bind(attemptId, row.id).first<TransportRow>()
  if (!attempt) return missing()
  if (!record) return { ...await attemptReceipt(db, attempt), transportIdempotencyKey: attempt.id }
  const observation = input.observation
  if (observation !== "sent" && observation !== "not_sent" && observation !== "uncertain") {
    return invalid("Record a sent, not_sent or uncertain observation.")
  }
  const sender = input.actualSender == null ? null : text(input.actualSender, "Actual sender")
  if (observation === "sent" && !sender) return invalid("A sent receipt needs the actual sender.")
  const clientKey = key(input.key, "Receipt key")
  const reference = text(input.reference, "Transport reference", 500)
  const evidence = text(input.evidence, "Transport evidence", 2_000)
  await db.prepare(`INSERT INTO proof_transport_receipts
    (id, attempt_id, client_key, observation, actual_sender, reference, evidence, actor, observed_at)
    SELECT ?, id, ?, ?, ?, ?, ?, ?, ? FROM proof_transport WHERE id = ? AND state IN ('pending','uncertain')
    ON CONFLICT DO NOTHING`)
    .bind(id(), clientKey, observation, sender, reference, evidence, actor, now(), attempt.id).run()
  const saved = await db.prepare("SELECT * FROM proof_transport_receipts WHERE attempt_id = ? AND client_key = ?")
    .bind(attempt.id, clientKey).first<ReceiptRow>()
  if (!saved || saved.observation !== observation || saved.actual_sender !== sender ||
      saved.reference !== reference || saved.evidence !== evidence) {
    return conflict("The observation conflicts with the recorded transport receipt.")
  }
  const updated = await db.prepare("SELECT * FROM proof_transport WHERE id = ?").bind(attempt.id).first<TransportRow>()
  return { ...await attemptReceipt(db, updated ?? attempt), receiptId: saved.id }
}

export { lifetime }
