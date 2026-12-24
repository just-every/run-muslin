import type { Bindings } from '../auth.server.ts'
import { companyName } from './company-name.ts'
import { attempt, outgoing } from './outgoing.ts'
import { NEWS } from './withdrawals.ts'

type State = 'before' | 'due' | 'sending' | 'sent' | 'uncertain'
type Notice = { answer_id: string; state: State; at: number; reason: string | null }
type Asked = { requestId: string; askedBy: string; email: string | null; role: string | null; status: string | null }

const MINUTE = 60_000

/** What the person who asked reads: that an answer is there and where. A mailbox can have other readers, so the mail
 *  leaves out who answered, what about and what they said. Only the page that needs a sign-in tells that. */
function compose(env: Bindings, company: string, requestId: string, gone: boolean) {
  return {
    subject: gone ? 'A customer answered a question from a colleague' : 'A customer answered your question',
    text: [
      `A customer answered on the private page that ${company} asked them to open.`,
      gone ? `The colleague who asked has no access to this Muslin any more, so this mail comes to you. Only the person who asked can open the answer in Muslin. If you need it, give them access again and have them read it.`
        : `Read the answer in Muslin, after you sign in:\n${env.AUTH_ORIGIN}/app?view=stories&request=${requestId}`,
      'This mail leaves out who answered and what they said, on purpose. An answer can also be a no.',
      'Nothing goes online by itself. Muslin writes once for each answer.',
    ].join('\n\n'),
  }
}

/** Mail whoever asked about each new answer, once. The customer's page calls this at once and the schedule picks up what
 *  did not leave. Pause holds agents and customer mail. This one stays in the company, so it still leaves. */
export async function tellAnswers(env: Bindings) {
  const db = env.DB, now = Date.now()
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO studio_answer_notices(answer_id, at) SELECT id, ? FROM proof_answers WHERE created_at>?').bind(now, now - NEWS),
    // A Worker that stopped between the send and its answer. The mail may have left, so it is not sent again.
    db.prepare("UPDATE studio_answer_notices SET state='uncertain', at=?, reason='no_answer' WHERE state='sending' AND at<?").bind(now, now - 10 * MINUTE),
  ])
  const mail = outgoing(env)
  if (!mail) return
  const { results: due } = await db.prepare(`SELECT n.answer_id AS id
    FROM studio_answer_notices n JOIN proof_answers a ON a.id=n.answer_id
    WHERE n.state='due' AND a.created_at>? AND (n.attempts=0 OR n.at+${15 * MINUTE}*(1<<n.attempts)<=?) ORDER BY a.created_at, a.rowid LIMIT 20`)
    .bind(now - NEWS, now).all<{ id: string }>()
  if (!due.length) return
  const company = await companyName(env)
  for (const { id } of due) {
    // An answer erased since took its row along, and then nobody is told. Who has access is read in the same step,
    // because a colleague can leave while the mails before this one are on their way.
    const [claimed, { results: [asked] }, { results: [main] }] = await db.batch<Asked & { id: string }>([
      db.prepare("UPDATE studio_answer_notices SET state='sending', attempts=attempts+1, at=? WHERE answer_id=? AND state='due'").bind(Date.now(), id),
      db.prepare(`SELECT r.id AS requestId, r.owner AS askedBy, o.email, o.role, o.status
        FROM proof_answers a JOIN proof_requests r ON r.id=a.request_id LEFT JOIN oa_operators o ON o.id=r.owner WHERE a.id=?`).bind(id),
      db.prepare('SELECT id, email FROM oa_mail_proof_owner'),
    ])
    if (!claimed.meta.changes || !asked) continue
    const { requestId, askedBy, email, role, status } = asked, inCharge = askedBy === main?.id
    const here = inCharge || status === 'active' && (role === 'owner' || role === 'admin')
    const [state, reason] = await attempt(mail.sender, {
      deliveryId: 'answer-' + id, ...env.MAIL_PROVIDER === 'rer' && { messageKey: 'answer-' + id }, from: mail.from,
      to: [!inCharge && here && email ? email : main?.email ?? env.OWNER_EMAIL], ...compose(env, company ?? new URL(env.AUTH_ORIGIN).host, requestId, !here),
    })
    await db.prepare('UPDATE studio_answer_notices SET state=?, at=?, reason=? WHERE answer_id=?').bind(state, Date.now(), reason, id).run()
  }
}

/** What a person and an agent read beforehand about how they hear of an answer. */
export const saysAnswers = (mail: boolean) => mail ? 'Muslin writes once to the person who asked when a customer answers. The mail does not say who answered or what they said.'
  : 'No mail is set up in this Muslin, so it cannot write to you when a customer answers. Look here for new answers.'

function told(notice: Notice | undefined, mail: boolean) {
  if (notice?.state === 'sent') return { state: 'sent', at: new Date(notice.at).toISOString() }
  if (notice?.state === 'sending') return { state: 'sending' }
  if (notice?.state === 'uncertain') return { state: 'unknown', why: 'The mail service gave no clear answer, and Muslin does not send twice. Tell the person you work for yourself.' }
  if (notice?.state === 'before') return { state: 'not_sent', why: 'This answer was here before Muslin began to write about answers. No mail is sent about it.' }
  return { state: 'not_sent', why: (!mail ? 'No mail is set up in this Muslin.' : notice ? 'The mail has not left' + (notice.reason ? ` (${notice.reason})` : '') + '. Muslin tries again until seven days after the answer.'
    : 'No mail was recorded for this answer.') + ' Tell the person you work for yourself.' }
}

/** The newest answers, each with whether the person who asked was mailed about it. */
export async function withMail<T extends { receiptId: string }>(db: Pick<D1Database, 'prepare'>, answers: T[], mail: boolean) {
  // Without migration 0045 nothing was mailed. The answers themselves are still told.
  const { results } = await db.prepare('SELECT * FROM studio_answer_notices WHERE answer_id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(answers.map(answer => answer.receiptId))).all<Notice>().catch(() => ({ results: [] as Notice[] }))
  return answers.map(({ receiptId, ...answer }) => ({ ...answer, ownerMail: told(results.find(row => row.answer_id === receiptId), mail) }))
}
