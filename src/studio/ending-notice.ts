import type { Bindings } from '../auth.server.ts'
import { copiesUnder, endings, type Ending, type Known } from './endings.ts'
import { refusals } from './no-elsewhere.ts'
import { called, lastDay, line, ownerAddress, part, piece, short, without, type NamedCut } from './notice-words.ts'
import { attempt, outgoing } from './outgoing.ts'
import { Store } from './store.ts'
import { NEWS, nextStep } from './withdrawals.ts'

type Notice = { given_by: string; choice: string; state: 'due' | 'sending' | 'sent' | 'uncertain'; at: number; reason: string | null; ends_at: string | null }
type Copies = Awaited<ReturnType<typeof copiesUnder>>[number]

const MINUTE = 60_000, AT_ONCE = 5
/** A new version saves nothing that is up. Only a link of Muslin's own closes by itself. */
const ALL_THE_SAME = 'A link of Muslin closes all the same, and a copy anywhere else still has to be taken down by somebody.'
const isOver = ({ endsAt }: Ending) => endsAt <= new Date().toISOString()
/** Nobody has to be asked again about a permission of the company's own, or a use allowed for longer since. Those are told
 *  of only when a copy ends with them. */
const ofCopies = (use: Ending) => !use.requestId || use.longer
const same = (use: Ending) => (row: Pick<Notice, 'given_by' | 'choice'>) => row.given_by === use.givenBy && row.choice === use.choice
/** Whether the mail named another last day than the one that holds now. */
const outdated = (use: Ending, row: Notice) => row.state !== 'due' && row.ends_at !== null && row.ends_at !== use.endsAt
const places: Record<string, string> = { website: 'your website', organic: 'posts you do not pay for', paid: 'paid ads' }
/** A permission of the company's own can be for everything. */
const any = (list: string, all: string, tell = line) => list.split(', ').includes('*') ? all : list.split(', ').map(tell).join(', ')
const place = (channel: string) => any(channel, 'any use', one => places[one] ?? line(one))

/** What the owner reads: which use, its last day, where it is still up and who looks after that copy. Never the customer's address. */
function compose(env: Bindings, use: Ending, copies: Copies, cuts: Map<string, NamedCut>) {
  const name = use.requestId ? called(use.participant) : short(line(use.participant.name), 80) || 'Your company', over = isOver(use), last = lastDay(use.endsAt), hide = without(use.participant.contact)
  const list = (found: Copies, tell: (copy: Copies[number]) => string) =>
    found.map(copy => `- ${piece(cuts.get(copy.cutId))}\n  ${line(copy.destination)}. ${copy.url ? new URL(copy.url, env.AUTH_ORIGIN).href : 'No address is recorded.'}\n  ${tell(copy)}`)
  const text = [
    `${name} gave you a permission with an end date. Its last day ${over ? 'was' : 'is'} ${last}. ${over ? 'It has ended by itself.' : 'After that it ends by itself.'}`,
    `What it is about\n“${short(line(use.language), 600)}”\nWhere: ${place(use.channel)}, ${any(use.territory, 'anywhere')}. What for: ${any(use.purpose, 'any purpose')}.`,
    'Muslin is the studio where you and your agent keep what customers gave you and what they allow.',
    ...part(over ? 'Still up, and to be taken down now' : 'Still up. Somebody has to take these down when that day is over', list(copies.filter(copy => copy.kind !== 'managed'),
      copy => `Looked after by ${line(copy.controller)}.` + (copy.status === 'removal requested' ? ' They were asked and have not confirmed.' : ''))),
    ...part(over ? 'Closed by Muslin. The picture no longer loads' : 'Muslin closes these by itself. The picture then no longer loads', list(copies.filter(copy => copy.kind === 'managed'),
      copy => `The page around it can still show its description or a caption${use.requestId ? ' with their words' : ''}. ${line(copy.controller)} has to take that out.`)),
    ...copies.length ? [] : ['Nothing recorded in Muslin shows it.'],
    ...part('What else they allow', use.others.map(other => `- ${place(other.channel)}${other.but ? ', ' + other.but : ''}: ${other.endsAt ? 'last day ' + lastDay(other.endsAt) : 'no end date'}`)),
    use.longer ? 'They have allowed the same use for longer since, so you need not ask again. What is up now stays under the earlier yes and closes with it. To go on, make a new version under the newer one.'
      : use.requestId ? `To go on after that day, ask them ${over ? 'again' : 'before it ends'}: in Muslin, choose + and then Collect a story. Then make a new version under the new yes. What is up now does not come back by itself.`
      : 'To go on after that day, write down the new permission in Muslin, unless it is there already, and make a new version under it. What is up now does not come back by itself.',
    'Muslin knows only the copies that were recorded in it. If you remember another one, have it taken down too.',
    `See it in Muslin: ${env.AUTH_ORIGIN}/app?view=all`,
  ].join('\n\n')
  return { subject: short(hide(`${name}: permission for ${place(use.channel)} ${over ? 'ended' : 'ends'} on ${last}`), 200), text: hide(text) }
}

/** SQL for how far everything has come that an end, a yes, a no or a copy is read from. It moves with every new row there,
 *  and with each imported record that says no, because an import is written over in place. */
const moved = `(SELECT json_array(${['proof_answers', 'proof_withdrawals', 'proof_grants', 'proof_grant_confirmations', 'studio_records']
  .map(table => `(SELECT max(rowid) FROM ${table})`)}, (SELECT group_concat(revision) FROM studio_import WHERE ${refusals})))`
/** SQL for whether the yes is still here. An erasure takes it away, which no new row tells. */
const kept = (id: string) => `EXISTS(SELECT 1 FROM proof_answers WHERE id=${id} UNION ALL SELECT 1 FROM proof_grants WHERE id=${id}
  UNION ALL SELECT 1 FROM studio_records WHERE id=${id} AND kind='grant')`

/** Mail the owner once about each use that is about to pass its last day. The customer's page calls this when a use is given
 *  with little time left, and the schedule finds the others. Pause does not hold it, because it goes to the owner. */
export async function tellEndings(env: Bindings) {
  const db = env.DB, now = Date.now(), store = new Store(db, 'ending-notice')
  const [, { results: [{ read }] }] = await db.batch<{ read: string }>([
    // A Worker that stopped between the send and its answer. The mail may have left, so it is not sent again.
    db.prepare("UPDATE studio_ending_notices SET state='uncertain', at=?, reason='no_answer' WHERE state='sending' AND at<?").bind(now, now - 10 * MINUTE),
    db.prepare(`SELECT ${moved} AS read`),
  ])
  const found = await endings(store, { since: now - NEWS })
  if (!found.length) return
  const known = (await db.prepare('SELECT * FROM studio_ending_notices WHERE given_by IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(found.map(use => use.givenBy))).all<Notice & { attempts: number }>()).results
  const open = found.filter(use => {
    const row = known.find(same(use))
    return row ? row.state !== 'sending' && outdated(use, row) || row.state === 'due' && !(row.attempts && row.at + 15 * MINUTE * (1 << row.attempts) > now) : !isOver(use)
  })
  const quiet = open.filter(ofCopies), shown = quiet.length ? await copiesUnder(store, quiet) : []
  const ready = open.filter(use => !ofCopies(use) || shown[quiet.indexOf(use)].length)
  if (!ready.length) return
  // A last day that moved after its mail left is told of once more.
  await db.prepare(`INSERT INTO studio_ending_notices(given_by, choice, at, ends_at)
      SELECT json_extract(value,'$.givenBy'), json_extract(value,'$.choice'), ?, json_extract(value,'$.endsAt') FROM json_each(?) WHERE ${kept("json_extract(value,'$.givenBy')")} AND ${moved}=?
    ON CONFLICT(given_by, choice) DO UPDATE SET state='due', attempts=0, at=excluded.at, reason=NULL, ends_at=excluded.ends_at
      WHERE state IN ('sent','uncertain') AND ends_at<>excluded.ends_at`)
    .bind(now, JSON.stringify(ready.map(({ givenBy, choice, endsAt }) => ({ givenBy, choice, endsAt }))), read).run()
  const mail = outgoing(env)
  if (!mail) return
  // Soonest end first. The next run goes on with the rest, so a day on which many end leaves room for the other work of a run.
  const due = ready.slice(0, AT_ONCE)
  const [to, cuts, copies] = await Promise.all([ownerAddress(env), store.all<NamedCut>('cut').then(all => new Map(all.map(cut => [cut.id, cut]))), copiesUnder(store, due)])
  for (const [at, use] of due.entries()) {
    const id = ['ending', use.givenBy, ...use.choice ? [use.choice] : [], Date.parse(use.endsAt)].join('-')
    // Written before the row is claimed, so a row that stays at sending is about a mail that may have left.
    let letter
    try { letter = compose(env, use, copies[at], cuts) }
    catch {
      await db.prepare("UPDATE studio_ending_notices SET attempts=attempts+1, at=?, reason='not_written' WHERE given_by=? AND choice=? AND state='due'").bind(Date.now(), use.givenBy, use.choice).run()
      continue
    }
    // Whatever changed since it was read can have taken the use back or moved its end. The next run reads it anew.
    const claimed = await db.prepare(`UPDATE studio_ending_notices SET state='sending', attempts=attempts+1, at=?, ends_at=?
      WHERE given_by=? AND choice=? AND state='due' AND ${kept('given_by')} AND ${moved}=?`)
      .bind(Date.now(), use.endsAt, use.givenBy, use.choice, read).run()
    if (!claimed.meta.changes) continue
    const [state, reason] = await attempt(mail.sender, { deliveryId: id, ...env.MAIL_PROVIDER === 'rer' && { messageKey: id }, from: mail.from, to: [to], ...letter })
    await db.prepare('UPDATE studio_ending_notices SET state=?, at=?, reason=? WHERE given_by=? AND choice=?').bind(state, Date.now(), reason, use.givenBy, use.choice).run()
  }
}

export const saysEndings = (mail: boolean) => mail ? 'Muslin writes to the owner about 14 days before the last day of a use.'
  : 'No mail is set up in this Muslin, so it cannot write to the owner before a use ends.'

function told(use: Ending, notice: Notice | undefined, mail: boolean) {
  if (notice && outdated(use, notice)) return { state: 'not_sent', otherDay: true, why: `The owner was written to before the last day moved, and the mail named another one.${mail ? ' Muslin writes once more.' : ''} Tell the owner yourself.` }
  if (notice?.state === 'sent') return { state: 'sent', at: new Date(notice.at).toISOString() }
  if (notice?.state === 'sending') return { state: 'sending' }
  if (notice?.state === 'uncertain') return { state: 'unknown', why: 'The mail service gave no clear answer, and Muslin does not send twice. Tell the owner yourself.' }
  return { state: 'not_sent', why: (!mail ? saysEndings(false) : notice ? 'The mail has not left' + (notice.reason ? ` (${notice.reason})` : '') + '. Muslin tries again until seven days after the last day.'
    : 'No mail was recorded for this use.') + ' Tell the owner yourself.' }
}

function next(copy: Copies[number], use: Ending) {
  if (isOver(use)) return nextStep(copy)
  if (copy.kind === 'managed') return 'Muslin closes it by itself when the last day is over. What the page says about it, such as its description or a caption, stays until its code is taken out there.'
  return `It has to be down when the last day is over. Plan that with the tool that posted it, or tell ${copy.controller} the day.`
}

/** Uses that end within 14 days, and ended ones an outside copy of which is still up, soonest end first. */
export async function endingUses(store: Store, mail: boolean, owner?: string, known?: Known) {
  const found = await endings(store, { owner })
  if (!found.length) return []
  const copies = await copiesUnder(store, found, known)
  const seen = found.map((use, at) => ({ use, left: copies[at] }))
    .filter(({ use, left }) => isOver(use) ? left.some(copy => copy.kind !== 'managed') : !ofCopies(use) || left.length)
  // Without migration 0044 nothing was mailed. The uses themselves are still told.
  const { results } = await store.db.prepare('SELECT * FROM studio_ending_notices WHERE given_by IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(seen.map(({ use }) => use.givenBy))).all<Notice>().catch(() => ({ results: [] }))
  return seen.map(({ use, left }) => ({
    requestId: use.requestId, ...!use.requestId && { grantId: use.givenBy, assetId: use.assetId }, channel: use.channel,
    state: isOver(use) ? 'ended' : 'ends_soon', endsAt: use.endsAt, lastDay: lastDay(use.endsAt), ownerMail: told(use, results.find(same(use)), mail),
    left: left.map(copy => ({ placementId: copy.id, ...copy.deliveryId && { deliveryId: copy.deliveryId }, kind: copy.kind, destination: copy.destination,
      controller: copy.controller, url: copy.url, status: copy.status, next: next(copy, use) })),
    // A use without an end date says so. It never stands here as a guess.
    ...use.requestId && { stillAllowed: use.others.map(({ channel, endsAt, but }) => ({ channel, ...but && { but }, lastDay: endsAt ? lastDay(endsAt) : 'no end date' })) },
    ...use.longer && { allowedForLonger: true },
    toGoOn: use.longer ? 'The customer has allowed this use for longer since, so do not ask again. Make and publish a new version under that newer yes. ' + ALL_THE_SAME
      : use.requestId ? 'Ask the customer for a new yes in a new request, then make and publish a new version under it. ' + ALL_THE_SAME
      : 'Record the new permission, unless it is there already, then make and publish a new version under it. ' + ALL_THE_SAME,
  }))
}
