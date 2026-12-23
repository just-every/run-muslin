import type { Bindings } from '../auth.server.ts'
import { operatorMail } from '../mail.server.mjs'
import { MailValidationError, type MailSender } from '../modules/mail/index.mjs'

/** The sender of mail that really leaves, with its address, or null where none is set up. A local run and a demo send nothing. */
export function outgoing(env: Bindings) {
  const sender = operatorMail(env) as MailSender | undefined
  return sender && env.MAIL_FROM && env.RER_DEMO !== '1' && env.AUTH_LOCAL !== 'true' ? { sender, from: env.MAIL_FROM } : null
}

export const noSender = 'No eligible sender is configured. The packet is still private. The person you work for can copy its link from this request in the studio and send it to the participant themselves'

/** The sender checks its settings and the message before it contacts anyone. Only a fault in a reply comes later. */
export const neverLeft = (code: string) => !/^invalid_(send_result|result_code|provider_message_id|recipient_)/.test(code)

/** Send a notice once. `due` means nothing left and it may be tried again. `uncertain` means it may have left. */
export async function attempt(sender: MailSender, message: Parameters<MailSender['send']>[0]): Promise<['due' | 'sent' | 'uncertain', string | null]> {
  try {
    const { status, code } = await sender.send(message)
    return status === 'accepted' ? ['sent', null] : status === 'rejected' || status === 'rate_limited' ? ['due', code ?? status] : ['uncertain', code ?? status]
  } catch (error) {
    return error instanceof MailValidationError && neverLeft(error.code) ? ['due', error.code] : ['uncertain', 'no_answer']
  }
}
