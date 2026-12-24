import type { Bindings } from '../auth.server.ts'
import { paused } from './access.ts'
import { requester } from './company-name.ts'
import { noBefore } from './import-consent.ts'
import { lastNo } from './imported.ts'
import { heldLetter } from './letters/stops.ts'
import { outgoing } from './outgoing.ts'
import { cancellation } from './proof/cancellation.ts'
import { currentLink, type Packet } from './proof/requests.ts'
import { digest, owned, unpack, type LinkRow } from './proof/data.ts'
import { describeSend } from './proof/sending.ts'
import { isOver, type Choice, type Specification } from './proof/terms.ts'
import { Refusal, type Input, type Store } from './store.ts'

const DAY = 86_400_000
/** How often one customer hears of one request, how long they are left alone in between, and how many mails leave in a day. */
export const limits = { mails: 3, daysBetween: 3, perDay: 50 }

type Attempt = { id: string; state: 'pending' | 'uncertain' | 'sent' | 'not_sent'; created_at: number; evidence: string | null }
type Stop = { code: string; says: string; until?: string; attemptId?: string }

const noes = {
  took_back: 'They took back everything they gave for this request. Muslin sends them nothing more about it.',
  less: 'They want to allow less than before, for everything they gave for this request. That closes it, also for new terms. Offer what they still allow in a new request.',
  stopped: 'This person said no or stop here before. Muslin does not write to them.',
  imported: 'This person said no in a record you moved in. Muslin does not write to them. If they said yes since, record that first.',
}

const calledOff = 'This request was cancelled. Muslin sends nothing more about it.'
const spent = 'Every use in this request has passed its last day, so a yes would allow nothing.'

/** What the customer is asked for on this link: the uses of the request, or of the one piece it shows them. */
async function asked(store: Store, link: LinkRow, specification: string): Promise<Choice[]> {
  const review = link.review_id ? await store.db.prepare('SELECT terms FROM proof_reviews WHERE id=?').bind(link.review_id).first<{ terms: string }>() : null
  return review ? unpack<Choice[]>(review.terms) : unpack<Specification>(specification).choices
}
const nothingLeft = (uses: Choice[]) => uses.length > 0 && uses.every(use => isOver(use.scope))

/** The same stop in the words an agent reads. An attempt already made is read back. */
export async function refuseSpent(store: Store, input: Input) {
  const link = await store.db.prepare(`SELECT l.*,r.specification FROM proof_links l JOIN proof_requests r ON r.id=l.request_id WHERE l.id=? AND r.id=? AND r.owner=?
      AND NOT EXISTS(SELECT 1 FROM proof_transport WHERE request_id=r.id AND client_key=?)`)
    .bind(String(input.linkId), String(input.requestId), store.actor, String(input.key)).first<LinkRow & { specification: string }>()
  if (link && nothingLeft(await asked(store, link, link.specification)))
    throw new Refusal(spent + ' Nothing was sent. Prepare a new request with a later endsAt, or without one')
}

/** What stands in the way of this mail, most lasting first. The noes, a spent request, an unclear send and the pause also hold an agent's mail.
 *  How often and how late a person may write is set here. An agent keeps to the policy the owner gave it.
 *  A call without `kind` did not come from the button. Uses that are over and the number of mails in a day hold back only the button. */
async function inTheWay(store: Store, env: Bindings, link: LinkRow, uses: Choice[], attempts: Attempt[], input: Input): Promise<Stop | null> {
  const held = await heldLetter(store, input)
  if (held) return held
  const no = await noBefore(store, input)
  if (no) return { code: no.code, says: noes[no.code] }
  if (await store.db.prepare('SELECT 1 FROM proof_answers WHERE request_id=? AND review_id IS ?').bind(link.request_id, link.review_id).first())
    return { code: 'answered', says: 'They answered. There is nothing left to ask in this mail.' }
  if (await cancellation(store.db, link.request_id)) return { code: 'cancelled', says: calledOff }
  if (link.revoked_at !== null || link.expires_at <= Date.now()) return { code: 'link', says: 'Their private link has run out, so a mail with it would lead nowhere. Make a new link first.' }
  if (input.kind !== undefined && nothingLeft(uses)) return { code: 'over', says: spent + ' Collect a story again, with a later day.' }
  const open = attempts.find(({ state }) => state === 'pending' || state === 'uncertain')
  if (open) return { code: 'unclear', attemptId: open.id, says: 'Nobody knows whether the last mail left. Muslin does not send it again by itself. Look in your mail service, then say here what you found.' }
  if (!outgoing(env)) return { code: 'no_mail', says: 'No mail service is set up, so Muslin cannot send this. Copy the link and send it yourself.' }
  if (await paused(store)) return { code: 'paused', says: 'Muslin is paused, so no mail leaves. Lift the pause under Agents, or copy the link and send it yourself.' }
  const left = attempts.filter(({ state }) => state === 'sent')
  if (left.length >= limits.mails) return { code: 'enough', says: `They were written to ${left.length} times about this. Muslin leaves it at that.` }
  const next = (left.at(-1)?.created_at ?? 0) + limits.daysBetween * DAY
  if (next > Date.now()) return { code: 'soon', until: new Date(next).toISOString(), says: `The mail has left. A reminder can go ${limits.daysBetween} days after it.` }
  if (input.kind === undefined) return null
  const today = await store.db.prepare("SELECT count(*) AS n FROM proof_transport WHERE created_at>? AND state<>'not_sent'").bind(Date.now() - DAY).first<{ n: number }>()
  if ((today?.n ?? 0) >= limits.perDay) return { code: 'day', says: `${limits.perDay} mails to customers left in the last 24 hours. Send the rest tomorrow.` }
  return null
}

/** One request's mail as a person reads it before they press Send: every word, whom it goes to, and what stops it.
 *  `key` belongs to this one yes. Pressed twice, or in two windows, it still sends once. */
export async function ownLetter(store: Store, env: Bindings, input: Input, direct = false) {
  const request = await owned(store.db, store.actor, input.requestId)
  const link = input.linkId === undefined ? await currentLink(store.db, request.id, null)
    : await store.db.prepare('SELECT * FROM proof_links WHERE id=? AND request_id=?').bind(String(input.linkId), request.id).first<LinkRow>()
  if (!link) throw new Refusal(await cancellation(store.db, request.id) ? calledOff : 'This request has no private link any more')
  const { results: attempts } = await store.db.prepare(`SELECT t.id,t.state,t.created_at,
      (SELECT evidence FROM proof_transport_receipts WHERE attempt_id=t.id ORDER BY observed_at DESC,rowid DESC LIMIT 1) AS evidence
    FROM proof_transport t JOIN proof_links l ON l.id=t.link_id WHERE t.request_id=? AND l.review_id IS ? ORDER BY t.created_at,t.rowid`)
    .bind(request.id, link.review_id).all<Attempt>()
  const intent = await store.db.prepare("SELECT 1 FROM proof_transport WHERE link_id=? AND state='sent'").bind(link.id).first() ? 'follow_up' : 'initial'
  const about = { requestId: request.id, linkId: link.id, intent }
  const key = 'own-' + (await digest([link.id, intent, attempts.length].join('/'))).slice(0, 40)
  const mail = await describeSend(store.db, store.actor, { ...about, key }, async address => await lastNo(store, address) === 'no')
  const uses = await asked(store, link, request.specification)
  const stop = await inTheWay(store, env, link, uses, attempts, { ...about, key, ...!direct && { kind: mail?.kind ?? null } }), packet = unpack<Packet>(link.packet), asks = await requester(store, env)
  return {
    ...about, key, packetSha256: link.packet_digest, kind: mail?.kind ?? null, label: mail?.label, again: mail?.again ?? null,
    // A letter keeps the name it was written with. While no mail left and nobody opened it, it can be written anew under today's.
    ...packet.requester !== asks && link.opened_at === null && !attempts.some(({ state }) => state !== 'not_sent') && { anew: asks },
    from: outgoing(env)?.from ?? null, to: packet.to, text: mail?.text, stop, uses,
    sent: attempts.map(({ id, state, created_at, evidence }) => ({ attemptId: id, state, at: new Date(created_at).toISOString(), evidence })),
  }
}

/** What only a person's own send is refused for here. Every other stop is refused where an agent's mail is refused for it too. */
const refusedHere = ['imported', 'stopped', 'over', 'enough', 'soon', 'day']
/** A person's own send keeps to what holds for an agent's. An attempt already made is read back and never made again. */
export async function mayWrite(store: Store, env: Bindings, input: Input) {
  if (await store.db.prepare('SELECT 1 FROM proof_transport WHERE request_id=? AND client_key=?').bind(String(input.requestId), String(input.key)).first()) return
  const now = await ownLetter(store, env, input, input.kind === undefined)
  if (now.stop && refusedHere.includes(now.stop.code)) throw new Refusal(now.stop.says + ' Nothing was sent.', 409)
  // These can be over by the time it is sent, so the letter is compared all the same.
  if (now.stop && !['unclear', 'no_mail', 'paused'].includes(now.stop.code)) return
  // The yes was given to one letter, sent for one reason. A no that came in between makes it another one.
  if (input.packetSha256 !== undefined && input.packetSha256 !== now.packetSha256 || (input.kind !== undefined || now.kind === 'muslin.request.after-no') && input.kind !== now.kind)
    throw new Refusal('Something changed since you read this mail. Nothing was sent. Read it again before you send it.', 409)
}
