import type { Bindings } from '../auth.server.ts'
import { paused } from './access.ts'
import { attempt, outgoing } from './outgoing.ts'
import { Store } from './store.ts'
import { NEWS, repeated } from './withdrawals.ts'

const MINUTE = 60_000

/** The agent's own mailbox. None until the owner names one in the setup, or where what stands there is no address. */
export function agentMailbox(env: Bindings) {
  const address = env.AGENT_NOTICE_EMAIL?.trim() ?? ''
  return /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(address) ? address : null
}

/** Mail the agent's mailbox once about each new answer or withdrawal, that something changed and nothing else. Changes
 *  that wait together share one mail. The customer's page calls this at once and the schedule picks up what did not leave.
 *  Pause holds it, because it is there to wake an agent. */
export async function tellAgent(env: Bindings) {
  const to = agentMailbox(env), mail = outgoing(env)
  if (!to || !mail) return
  const db = env.DB, now = Date.now()
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO studio_agent_notices(answer_id, since, at) SELECT id, created_at, ? FROM proof_answers WHERE created_at>?').bind(now, now - NEWS),
    db.prepare(`INSERT OR IGNORE INTO studio_agent_notices(withdrawal_id, since, at)
      SELECT w.id, w.created_at, ? FROM proof_withdrawals w WHERE w.created_at>? AND NOT ${repeated}`).bind(now, now - NEWS),
    // A Worker that stopped between the send and its answer. The mail may have left, so it is not sent again.
    db.prepare("UPDATE studio_agent_notices SET state='uncertain', at=?, reason='no_answer' WHERE state='sending' AND at<?").bind(now, now - 10 * MINUTE),
  ])
  if (await paused(new Store(db, 'agent-notice'))) return
  const claimed = (await db.prepare(`UPDATE studio_agent_notices SET state='sending', attempts=attempts+1, at=?1
    WHERE state='due' AND since>?2 AND (attempts=0 OR at+${15 * MINUTE}*(1<<attempts)<=?1) RETURNING rowid AS id, COALESCE(answer_id, withdrawal_id) AS change`)
    .bind(now, now - NEWS).all<{ id: number; change: string }>()).results
  if (!claimed.length) return
  const key = 'agent-' + claimed[0].change
  const [state, reason] = await attempt(mail.sender, {
    deliveryId: key, ...env.MAIL_PROVIDER === 'rer' && { messageKey: key }, from: mail.from, to: [to],
    subject: 'Something changed in Muslin',
    text: [
      `A customer answered, or took something back, in the Muslin at ${env.AUTH_ORIGIN}.`,
      'This mail does not say who or what, on purpose. Read it in Muslin, as at the start of every session: '
        + 'muslin.placement.find starts with openWithdrawals, and muslin.proof.request.status has the newest answers in latestAnswers.',
      'The owner of this Muslin set this address up for their agent. They end these mails by emptying it in the setup.',
    ].join('\n\n'),
  })
  await db.prepare('UPDATE studio_agent_notices SET state=?, at=?, reason=? WHERE rowid IN (SELECT value FROM json_each(?))')
    .bind(state, Date.now(), reason, JSON.stringify(claimed.map(row => row.id))).run()
}

/** What the agent reads beforehand about how it hears of an answer or a withdrawal. */
export const agentHears = (env: Bindings) => agentMailbox(env) && outgoing(env)
  ? 'Muslin also writes to the mailbox the owner set up for you, only that something changed. Look here at the start of every session all the same.'
  : 'Muslin does not write to you. Look here at the start of every session.'
