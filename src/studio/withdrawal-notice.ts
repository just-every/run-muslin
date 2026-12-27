import type { Bindings } from '../auth.server.ts'
import { contactKeys, importStates } from './import-consent.ts'
import { movedPlacesOf } from './moved-places.ts'
import { called, day, line, ownerAddress, part, piece, short, without, type NamedCut } from './notice-words.ts'
import { attempt, outgoing } from './outgoing.ts'
import { Store } from './store.ts'
import { NEWS, nextStep, open, repeated, withdrawals, type Withdrawal } from './withdrawals.ts'

type State = 'due' | 'sending' | 'sent' | 'uncertain'
type Notice = { withdrawal_id: string; state: State; at: number; reason: string | null; gathered: number }

const MINUTE = 60_000, DAY = 86_400_000
/** What the owner reads: which picture or words, where they stand and what still shows them. Never the customer's address.
 *  `asked` holds when they asked for each narrower use this mail tells of. */
async function compose(env: Bindings, w: Withdrawal, asked: number[]) {
  const store = new Store(env.DB, 'withdrawal-notice')
  const cuts = new Map((await store.all<NamedCut>('cut')).map(cut => [cut.id, cut]))
  const moved = movedPlacesOf(await importStates(store), w.participant.contact)
  const name = called(w.participant), hide = without(w.participant.contact)
  const uses = (list: Withdrawal['left'], tell: (use: Withdrawal['left'][number]) => string) =>
    list.map(use => `- ${piece(cuts.get(use.cutId))}\n  ${line(use.destination)}. ${tell(use)}`)
  const address = (use: Withdrawal['left'][number]) => use.url ? new URL(use.url, env.AUTH_ORIGIN).href : 'No address is recorded.'
  const closed = w.left.filter(use => use.kind === 'managed'), outside = w.left.filter(use => use.kind !== 'managed')
  const narrower = `asked ${asked.length > 1 ? asked.length + ' times ' : ''}for a narrower use${asked.length > 1 ? ', the last time' : ''} on ${day(asked.at(-1) ?? w.at)}`
  const text = [
    w.type === 'narrow' ? `${name} ${narrower}. Until you agree on new terms, Muslin treats the old permission as ended. What they ask for is in Muslin, under Stories.`
      : `${name} took back their permission on ${day(w.at)}.${asked.length ? ` Before that they ${narrower}. What they asked for is in Muslin, under Stories.` : ''}`,
    'What it is about\n' + (w.everything ? 'Everything they gave you, pictures and recordings too, and every use of it.' : `“${line(w.language ?? '')}” (${w.channel})`),
    'Muslin is the studio where you and your agent keep what customers gave you and what they allow.',
    ...part('Still up, until somebody takes it down', uses(outside, use => `${address(use)}\n  Looked after by ${line(use.controller)}.`
      + (use.status === 'removal requested' ? ' They were asked and have not confirmed.' : ''))),
    ...part('Closed by Muslin. The picture no longer loads', uses(closed, use => `${address(use)}\n  The page around it can still show its description or a caption with their words. ${line(use.controller)} has to take that out.`)),
    ...part('Already taken down', uses(w.down, address)),
    ...part('From before you moved to Muslin. It can show something of theirs, so look there too', moved.map(place => '- ' + place)),
    ...w.left.length || w.down.length || moved.length ? [] : ['Nothing recorded in Muslin shows it.'],
    // A customer can end several uses in a row, and each one is its own mail.
    ...part('Not withdrawn when this mail was written. They still allowed', uses(w.allowed, address)),
    ...w.allowed.length ? ['Ask them once whether that may stay. People who take back one use often mean the others too.'] : [],
    'Muslin knows only the copies that were recorded in it. If you remember another one, have it taken down too.',
    `See it in Muslin: ${env.AUTH_ORIGIN}/app?view=all`,
  ].join('\n\n')
  return { subject: short(hide(`${name} ${w.type === 'narrow' ? 'asked for a narrower use' : 'withdrew their permission'}`), 200), text: hide(text) }
}

/** SQL for a notice `n` about another change to a use the customer already narrowed. The use ended with the first one, and
 *  the owner has that mail. What comes within a day of it is gathered into one more. */
const gathered = `EXISTS (SELECT 1 FROM proof_withdrawals w JOIN proof_withdrawals e ON e.answer_id=w.answer_id AND e.choice=w.choice AND e.id<>w.id
  JOIN studio_withdrawal_notices told ON told.withdrawal_id=e.id
  WHERE w.id=n.withdrawal_id AND json_extract(w.request,'$.type')='narrow' AND told.state IN ('sending','sent') AND told.at>?)`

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
    WHERE n.state='due' AND w.created_at>? AND (n.attempts=0 OR n.at+${15 * MINUTE}*(1<<n.attempts)<=?) AND NOT ${gathered} ORDER BY w.created_at, w.rowid LIMIT 20`)
    .bind(now - NEWS, now, now - DAY).all<{ id: string }>()
  for (const { id } of due.results) {
    const at = Date.now()
    // One mail tells of every narrower use of this permission that waits, and what becomes of it holds for all of them.
    // Somebody who takes everything back ends the narrower uses they asked for on other pages of the request as well.
    const claimed = await db.prepare(`UPDATE studio_withdrawal_notices SET state='sending', attempts=attempts+1, at=? WHERE state='due' AND withdrawal_id IN (
      SELECT o.id FROM studio_withdrawal_notices n JOIN proof_withdrawals w ON w.id=n.withdrawal_id JOIN proof_answers a ON a.id=w.answer_id
        JOIN proof_answers b ON b.request_id=a.request_id JOIN proof_withdrawals o ON o.answer_id=b.id
      WHERE n.withdrawal_id=? AND n.state='due' AND NOT ${gathered} AND (o.id=w.id OR json_extract(o.request,'$.type')='narrow'
        AND (o.answer_id=w.answer_id AND o.choice=w.choice OR w.choice='private_intake' AND json_extract(w.request,'$.type')='withdraw'))) RETURNING withdrawal_id AS id`)
      .bind(at, id, at - DAY).all<{ id: string }>()
    if (!claimed.results.length) continue
    const ids = JSON.stringify(claimed.results.map(row => row.id))
    const [state, reason] = await send(env, mail, id, ids)
    await db.prepare('UPDATE studio_withdrawal_notices SET state=?, at=?, reason=? WHERE withdrawal_id IN (SELECT value FROM json_each(?))').bind(state, Date.now(), reason, ids).run()
  }
}

async function send(env: Bindings, { sender, from }: NonNullable<ReturnType<typeof outgoing>>, id: string, ids: string): Promise<[State, string | null]> {
  let message
  try {
    const [withdrawal] = await withdrawals(new Store(env.DB, 'withdrawal-notice'), { id })
    // Erased in between: the row went with it.
    if (!withdrawal) return ['due', null]
    const asked = await env.DB.prepare(`SELECT created_at AS at FROM proof_withdrawals WHERE id IN (SELECT value FROM json_each(?)) AND json_extract(request,'$.type')='narrow'
      ORDER BY created_at, rowid`).bind(ids).all<{ at: number }>()
    message = { deliveryId: id, ...env.MAIL_PROVIDER === 'rer' && { messageKey: 'withdrawal-' + id }, from, to: [await ownerAddress(env)], ...await compose(env, withdrawal, asked.results.map(row => row.at)) }
  } catch { return ['due', 'not_written'] }
  return attempt(sender, message)
}

export const noMail = 'No mail is set up in this Muslin, so it cannot write to the owner when a customer withdraws.'
export const mailed = 'Muslin writes to the owner at once when a customer withdraws on their private page.'

function told(notice: Notice | undefined, mail: boolean) {
  if (notice?.state === 'sent') return { state: 'sent', at: new Date(notice.at).toISOString() }
  if (notice?.state === 'sending') return { state: 'sending' }
  if (notice?.state === 'uncertain') return { state: 'unknown', why: 'The mail service gave no clear answer, and Muslin does not send twice. Tell the owner yourself.' }
  if (mail && notice?.gathered) return { state: 'not_sent', why: 'The owner has a mail about this use. What the customer changed since goes into one more, a day after it.' }
  return { state: 'not_sent', why: (!mail ? noMail : notice ? 'The mail has not left' + (notice.reason ? ` (${notice.reason})` : '') + '. Muslin tries again for seven days.'
    : 'No mail was recorded for this withdrawal.') + ' Tell the owner yourself.' }
}

/** The places of each person from before the move. It reads the address of each record once, however many people withdrew.
 *  A record without an address is nobody's here. */
async function movedPlacesBy(store: Store) {
  const states = await importStates(store), found = new Map<string, typeof states>()
  for (const state of states) for (const key of contactKeys(state.source.contributor?.email ?? '').filter(Boolean)) {
    const theirs = found.get(key)
    if (theirs) theirs.push(state)
    else found.set(key, [state])
  }
  return (contact: string) => movedPlacesOf([...new Set(contactKeys(contact).flatMap(key => found.get(key) ?? []))], contact)
}

/** Withdrawals somebody still has to act on, newest first, with what is left to do and whether the owner was told. */
export async function openWithdrawals(store: Store, mail: boolean, owner?: string) {
  const all = await withdrawals(store, { owner })
  if (!all.length) return []
  // A place from before the move keeps a withdrawal open too, so it is read before anything counts as settled.
  const places = await movedPlacesBy(store), moved = new Map(all.map(w => [w.id, places(w.participant.contact)]))
  const found = all.filter(w => open(w, moved.get(w.id)!))
  if (!found.length) return []
  // Without migration 0037 nothing was mailed. The withdrawals themselves are still told.
  const rows = await store.db.prepare(`SELECT n.*, ${gathered} AS gathered FROM studio_withdrawal_notices n WHERE n.withdrawal_id IN (SELECT value FROM json_each(?))`)
    .bind(Date.now() - DAY, JSON.stringify(found.map(w => w.id))).all<Notice>().catch(() => ({ results: [] }))
  const notices = new Map(rows.results.map(row => [row.withdrawal_id, row]))
  return found.map(w => ({
    withdrawalId: w.id, requestId: w.requestId, type: w.type, withdrawnAt: new Date(w.at).toISOString(), channel: w.everything ? '*' : w.channel,
    ownerMail: told(notices.get(w.id), mail),
    left: w.left.map(use => ({ placementId: use.id, ...use.deliveryId && { deliveryId: use.deliveryId }, kind: use.kind, destination: use.destination,
      controller: use.controller, url: use.url, status: use.status, next: nextStep(use) })),
    // A place from before the move has no version here, so nothing above names it.
    ...moved.get(w.id)!.length && { movedIn: { places: moved.get(w.id), next: 'These came along from another tool and can show something of this person. Look there, have it taken down, then import the use again as removed.' } },
    takenDown: w.down.length, stillAllowed: w.allowed.map(use => use.id),
    ...w.allowed.length && { askAboutTheRest: 'They did not take these back, so they may stay up. Have somebody ask the customer once whether they should. If not, call rights.record_withdrawal for each.' },
  }))
}
