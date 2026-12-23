import type { Bindings } from '../auth.server.ts'
import { operatorMail } from '../mail.server.mjs'
import type { MailSender } from '../modules/mail/index.mjs'

/** The sender of mail that really leaves, with its address, or null where none is set up. A local run and a demo send nothing. */
export function outgoing(env: Bindings) {
  const sender = operatorMail(env) as MailSender | undefined
  return sender && env.MAIL_FROM && env.RER_DEMO !== '1' && env.AUTH_LOCAL !== 'true' ? { sender, from: env.MAIL_FROM } : null
}

/** The sender checks its settings and the message before it contacts anyone. Only a fault in a reply comes later. */
export const neverLeft = (code: string) => !/^invalid_(send_result|result_code|provider_message_id|recipient_)/.test(code)
