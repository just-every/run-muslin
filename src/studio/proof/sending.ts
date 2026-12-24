import { isCancelled } from "./cancellation.ts"
import { sqlNow, tookAllBack, unpack } from "./data.ts"
import { letter, type Packet } from "./requests.ts"
import type { Specification } from "./terms.ts"

/** The ways Muslin writes to a customer. The owner's lasting yes stands for one of these names, so a way that grows needs a new one. */
export const sends = {
  "muslin.request.first": "Agents may email customers a request for their story, with the questions and proposed uses the agents prepared, without asking you about each one.",
  "muslin.request.follow-up": "Agents may email a customer again about a request that was already sent to them, without asking you about each one.",
  "muslin.request.review": "Agents may email a customer to check an exact quote, clip or story and how it may be used, without asking you about each one.",
  "muslin.request.after-no": "Agents may email a customer who declined the last request they answered here, or took back or refused by letter everything they allowed for it, without asking you about each one.",
} as const
export type SendKind = keyof typeof sends

const labels: Record<SendKind, string> = {
  "muslin.request.first": "First request to this customer for this story",
  "muslin.request.follow-up": "Another message about a request already sent",
  "muslin.request.review": "Asks the customer to check an exact quote, clip or story",
  "muslin.request.after-no": "Asks somebody again who declined the last request they answered here, or took back or refused by letter everything they allowed for it",
}

/** One send as the owner reads it before a yes: whom it goes to and every word of the mail. The private link opens the
 *  customer's page, so it is left out. `kind` is null where this call can no longer send anything: the attempt was
 *  already made, the link is over, the request was cancelled, or the customer answered or took back everything. None of those turns back. */
export async function describeSend(db: D1Database, actor: string, input: Record<string, unknown>, saidNo: (address: string) => Promise<boolean>) {
  const followUp = input.intent === "follow_up"
  const row = await db.prepare(`SELECT l.packet, l.review_id, r.specification,
      l.revoked_at IS NOT NULL OR l.expires_at <= ${sqlNow}
        OR EXISTS (SELECT 1 FROM proof_answers a WHERE a.request_id = l.request_id AND a.review_id IS l.review_id)
        OR ${tookAllBack("l.request_id")} OR ${isCancelled("l.request_id")}
        OR EXISTS (SELECT 1 FROM proof_transport t WHERE t.request_id = l.request_id AND t.client_key = ?)
        OR (? AND EXISTS (SELECT 1 FROM proof_transport t WHERE t.link_id = l.id AND t.state = 'sent')) AS over,
      -- A sender answers within a minute. Later, or after an unclear answer, somebody else recorded what became of the mail.
      EXISTS (SELECT 1 FROM proof_transport t JOIN proof_links m ON m.id = t.link_id JOIN proof_transport_receipts s ON s.attempt_id = t.id
        WHERE t.request_id = l.request_id AND m.review_id IS l.review_id AND t.state = 'not_sent' AND (s.observation = 'uncertain' OR s.observed_at - t.created_at >= 600000)) AS unclear,
      EXISTS (SELECT 1 FROM proof_transport t JOIN proof_links m ON m.id = t.link_id
        WHERE t.request_id = l.request_id AND m.review_id IS l.review_id AND t.link_id <> l.id AND t.state = 'sent') AS renewed
    FROM proof_links l JOIN proof_requests r ON r.id = l.request_id WHERE l.id = ? AND r.id = ? AND r.owner = ?`)
    .bind(String(input.key), followUp ? 0 : 1, String(input.linkId), String(input.requestId), actor)
    .first<{ packet: string; review_id: string | null; specification: string; over: number; unclear: number; renewed: number }>()
  if (!row) return null
  // The send itself accepts a follow-up only after a recorded send, and an initial one only before it.
  const packet = unpack<Packet>(row.packet)
  // A review asks about a story this person gave. Any other mail to somebody who said no is a way of its own.
  const kind: SendKind = !row.review_id && await saidNo(packet.to) ? "muslin.request.after-no"
    : followUp ? "muslin.request.follow-up" : row.review_id ? "muslin.request.review" : "muslin.request.first"
  return {
    kind: row.over ? null : kind,
    label: labels[kind],
    again: row.renewed ? "The customer already got a mail of this request, with an earlier link" : row.unclear ? "An earlier mail of this request had no clear answer and was then recorded as not sent. The customer may already have it" : null,
    name: unpack<Specification>(row.specification).participant.name,
    to: packet.to,
    text: letter(packet),
  }
}
