import type { Bindings } from '../auth.server.ts'
import { MailValidationError } from '../modules/mail/index.mjs'
import type { Cut } from './cuts.ts'
import { neverLeft, outgoing } from './outgoing.ts'
import { plainName } from './proof/data.ts'
import { Store } from './store.ts'
import { NEWS, nextStep, open, repeated, withdrawals, type Withdrawal } from './withdrawals.ts'

type State = 'due' | 'sending' | 'sent' | 'uncertain'
type Notice = { withdrawal_id: string; state: State; at: number; reason: string | null }

const MINUTE = 60_000
const line = (text: string) => text.replace(/[\x00-\x1f\x7f\s]+/g, ' ').trim()
const short = (text: string, max = 140) => text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text
const day = (at: number) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }).format(at) + ' UTC'

function piece(cut?: Cut & { custody?: unknown }) {
  if (!cut) return 'A version made from it'
  const words = cut.custody && cut.format !== 'contribution' ? cut.alt.replace(cut.disclosure ? ' · ' + cut.disclosure : '', '') : cut.hook
  return `${cut.manifest ? 'Film' : cut.format === 'contribution' ? 'Page' : cut.custody ? 'Quote card' : 'Picture'} “${short(line(words))}”`
}

/** What the owner reads: which picture or words, where they stand and what still shows them. Never the customer's address. */
async function compose(env: Bindings, w: Withdrawal) {
  const store = new Store(env.DB, 'withdrawal-notice')
  const cuts = new Map((await store.all<Cut & { custody?: unknown }>('cut')).map(cut => [cut.id, cut]))
  const contact = line(w.participant.contact), named = line(w.participant.name)
  const name = named.toLowerCase() === contact.toLowerCase() || !plainName(w.participant.name.trim()) ? 'A customer' : named
  const uses = (list: Withdrawal['left'], tell: (use: Withdrawal['left'][number]) => string) =>
    list.map(use => `- ${piece(cuts.get(use.cutId))}\n  ${line(use.destination)}. ${tell(use)}`)
  const address = (use: Withdrawal['left'][number]) => use.url ? new URL(use.url, env.AUTH_ORIGIN).href : 'No address is recorded.'
  const closed = w.left.filter(use => use.kind === 'managed'), outside = w.left.filter(use => use.kind !== 'managed')
  const part = (title: string, rows: string[]) => rows.length ? [[title, ...rows].join('\n')] : []
  const text = [
    w.type === 'narrow' ? `${name} asked for a narrower use on ${day(w.at)}. Until you agree on new terms, Muslin treats the old permission as ended. What they ask for is in Muslin, under Stories.`
      : `${name} took back their permission on ${day(w.at)}.`,
    'What it is about\n' + (w.everything ? 'Everything they gave you, and every use of it.' : `“${line(w.language ?? '')}” (${w.channel})`),
    ...part('Still up, until somebody takes it down', uses(outside, use => `${address(use)}\n  Looked after by ${line(use.controller)}.`
      + (use.status === 'removal requested' ? ' They were asked and have not confirmed.' : ''))),
    ...part('Closed by Muslin. The picture no longer loads', uses(closed, use => `${address(use)}\n  The page around it can still show its description or a caption with their words. ${line(use.controller)} has to take that out.`)),
    ...part('Already taken down', uses(w.down, address)),
    ...w.left.length || w.down.length ? [] : ['Nothing recorded in Muslin shows it.'],
    // A customer can end several uses in a row, and each one is its own mail.
    ...part('Not withdrawn when this mail was written. They still allowed', uses(w.allowed, address)),
    'Muslin is the studio where you and your agent keep what customers gave you and what they allow. It knows only the copies that were recorded in it. If you remember another one, have it taken down too.',
    `See it in Muslin: ${env.AUTH_ORIGIN}/app?view=all`,
  ].join('\n\n')
  // An agent or the customer may have written the address into a place, a name or the words themselves.
  const forms = [contact, encodeURIComponent(contact)].map(form => form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  const hide = (value: string) => contact ? value.replace(new RegExp(forms, 'gi'), '[their address]') : value
  return { subject: short(hide(`${name} ${w.type === 'narrow' ? 'asked for a narrower use' : 'withdrew their permission'}`), 200), text: hide(text) }
}

/** The address of the installation's own owner, as they sign in with it. */
async function ownerAddress(env: Bindings) {
  return (await env.DB.prepare('SELECT email FROM oa_mail_proof_owner').first<{ email: string }>())?.email ?? env.OWNER_EMAIL
}

/** Mail the owner about each new withdrawal, once. The customer's page calls this at once and the schedule picks up what
 *  did not leave. Pause and Stop hold agents and customer mail. This one goes to the owner, so it still leaves. */
export async function tellOwner(env: Bindings) {
  const db = env.DB, now = Date.now()
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO studio_withdrawal_notices(withdrawal_id, at)
      SELECT w.id, ? FROM proof_withdrawals w WHERE w.created_at>? AND NOT ${repeated}`).bind(now, now - NEWS),
    // A Worker that stopped between the send and its answer. The mail may have left, so it is not sent again.
    db.prepare(`UPDATE studio_withdrawal_notices SET state='uncertain', at=?, reason='no_answer' WHERE state='sending' AND at<?`).bind(now, now - 10 * MINUTE),
  ])
  const mail = outgoing(env)
  if (!mail) return
  const due = await db.prepare(`SELECT n.withdrawal_id AS id FROM studio_withdrawal_notices n JOIN proof_withdrawals w ON w.id=n.withdrawal_id
    WHERE n.state='due' AND w.created_at>? AND (n.attempts=0 OR n.at+${15 * MINUTE}*(1<<n.attempts)<=?) ORDER BY w.created_at, w.rowid LIMIT 20`)
    .bind(now - NEWS, now).all<{ id: string }>()
  for (const { id } of due.results) {
    const claimed = await db.prepare(`UPDATE studio_withdrawal_notices SET state='sending', attempts=attempts+1, at=? WHERE withdrawal_id=? AND state='due' RETURNING 1`)
      .bind(Date.now(), id).first()
    if (!claimed) continue
    const [state, reason] = await send(env, mail, id)
    await db.prepare('UPDATE studio_withdrawal_notices SET state=?, at=?, reason=? WHERE withdrawal_id=?').bind(state, Date.now(), reason, id).run()
  }
}

async function send(env: Bindings, { sender, from }: NonNullable<ReturnType<typeof outgoing>>, id: string): Promise<[State, string | null]> {
  let message
  try {
    const [withdrawal] = await withdrawals(new Store(env.DB, 'withdrawal-notice'), { id })
    // Erased in between: the row went with it.
    if (!withdrawal) return ['due', null]
    message = { deliveryId: id, ...env.MAIL_PROVIDER === 'rer' && { messageKey: 'withdrawal-' + id }, from, to: [await ownerAddress(env)], ...await compose(env, withdrawal) }
  } catch { return ['due', 'not_written'] }
  try {
    const { status, code } = await sender.send(message)
    return status === 'accepted' ? ['sent', null] : status === 'rejected' || status === 'rate_limited' ? ['due', code ?? status] : ['uncertain', code ?? status]
  } catch (error) {
    return error instanceof MailValidationError && neverLeft(error.code) ? ['due', error.code] : ['uncertain', 'no_answer']
  }
}

export const noMail = 'No mail is set up in this Muslin, so it cannot write to the owner when a customer withdraws.'
export const mailed = 'Muslin writes to the owner at once when a customer withdraws on their private page.'

function told(notice: Notice | undefined, mail: boolean) {
  if (notice?.state === 'sent') return { state: 'sent', at: new Date(notice.at).toISOString() }
  if (notice?.state === 'sending') return { state: 'sending' }
  if (notice?.state === 'uncertain') return { state: 'unknown', why: 'The mail service gave no clear answer, and Muslin does not send twice. Tell the owner yourself.' }
  return { state: 'not_sent', why: (!mail ? noMail : notice ? 'The mail has not left' + (notice.reason ? ` (${notice.reason})` : '') + '. Muslin tries again for seven days.'
    : 'No mail was recorded for this withdrawal.') + ' Tell the owner yourself.' }
}

/** Withdrawals somebody still has to act on, newest first, with what is left to do and whether the owner was told. */
export async function openWithdrawals(store: Store, mail: boolean, owner?: string) {
  const found = (await withdrawals(store, { owner })).filter(open)
  if (!found.length) return []
  // Without migration 0037 nothing was mailed. The withdrawals themselves are still told.
  const rows = await store.db.prepare('SELECT * FROM studio_withdrawal_notices WHERE withdrawal_id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(found.map(w => w.id))).all<Notice>().catch(() => ({ results: [] }))
  const notices = new Map(rows.results.map(row => [row.withdrawal_id, row]))
  return found.map(w => ({
    withdrawalId: w.id, requestId: w.requestId, type: w.type, withdrawnAt: new Date(w.at).toISOString(), channel: w.everything ? '*' : w.channel,
    ownerMail: told(notices.get(w.id), mail),
    left: w.left.map(use => ({ placementId: use.id, ...use.deliveryId && { deliveryId: use.deliveryId }, kind: use.kind, destination: use.destination,
      controller: use.controller, url: use.url, status: use.status, next: nextStep(use) })),
    takenDown: w.down.length, stillAllowed: w.allowed.map(use => use.id),
  }))
}
