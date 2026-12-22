import { createMailSender } from './modules/mail/index.mjs'

export function operatorMail(env) {
 if (env.RER_DEMO === '1' || env.AUTH_LOCAL === 'true') {
  return createMailSender({ provider: 'development', mode: 'development' })
 }
 if (!env.MAIL_PROVIDER || env.MAIL_PROVIDER === 'development' || env.MAIL_PROVIDER === 'none') return undefined
 const deliver = (message, dependencies) => createMailSender({ provider: env.MAIL_PROVIDER, mode: 'production', apiKey: env.MAIL_API_KEY, ...(env.MAIL_PROVIDER === 'rer' ? { relayUrl: env.MAIL_RELAY_URL } : {}), ...(env.MAIL_PROVIDER === 'cloudflare' ? { accountId: env.MAIL_ACCOUNT_ID } : {}) }, env.MAIL_PROVIDER === 'cloudflare' ? { EMAIL: env.EMAIL } : dependencies).send(message)
 return {
  async send(message) {
   if (env.MAIL_PROVIDER !== 'rer' || message.kind === undefined) return deliver(message)
   // An older relay refuses the whole request over a field it does not know, before it sends anything.
   // Only that answer is safe to send again: after a timeout or a server error the mail may have left.
   let status
   const result = await deliver(message, { fetch: async (...request) => {
    const response = await fetch(...request)
    status = response.status
    return response
   } })
   if (result.status !== 'rejected' || status !== 400 && status !== 422) return result
   const { kind, ...unlabelled } = message
   console.warn('The mail relay refused a message that says its kind. Sending it without', JSON.stringify({ deliveryId: message.deliveryId, kind }))
   return deliver(unlabelled)
  },
 }
}
