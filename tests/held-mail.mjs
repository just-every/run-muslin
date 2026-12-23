import { heldPolicy } from './agent-crypto.mjs'
import { fixture } from './studio-worker.mjs'

export const DAY = 86_400_000
/** What a tool reply carries beside its content: error, receipt. */
export const meta = (reply, key) => reply.result._meta['com.runeditrun/' + key]

/** Customer requests whose mail waits up to 30 days for a person, on the built Worker with a clock the journey moves.
 * Business keys last five minutes and each carries a consent of its own. Only the mail provider is faked. */
export async function heldMail(t, names, policy = { ...heldPolicy(), rules: heldPolicy().rules.map(rule => rule.do === 'approval' ? { ...rule, wait: 'P30D' } : rule) }) {
  const mail = []
  let ahead = 0, cookie
  const now = () => Date.now() + ahead
  const f = await fixture(t, ['studio:proof', 'studio:contact'], undefined, {
    now, clock: () => new Response(String(ahead)),
    bindings: { MAIL_PROVIDER: 'resend', MAIL_FROM: 'stories@example.test', MAIL_API_KEY: 'synthetic' },
    async fetch(call) { return Response.json({ id: 'message-' + mail.push(JSON.stringify((await call.json()).to)) }) },
  })
  await f.upgradeSchema()
  // One prepared request for each answer, with the longest link a request may have.
  const prepared = {}
  for (const name of names)
    prepared[name] = await f.tool('proof.request.prepare', { key: name, ttlSeconds: 30 * 86400,
      participant: { name: 'Synthetic customer', contact: name + '@example.test' }, prompts: ['What changed?'],
      recordingTerms: 'Private until you choose a use.', choices: [] })
  const issue = await f.pair(policy)
  const signIn = async () => { cookie = await f.sessionFor('owner-native') }
  const person = async (path, body) => (await f.request('/agents/api/' + path, { headers: { Cookie: cookie }, body })).json()
  const bearer = claims => {
    const iat = Math.floor(now() / 1000)
    return issue('studio:proof studio:contact', false, { iat, exp: iat + 300, consent: crypto.randomUUID(), ...claims })
  }
  /** The agent sends one customer their mail. */
  async function send(name, auth, { key = 'first', intent = 'initial' } = {}) {
    const { requestId, linkId } = prepared[name]
    return f.rpc(auth ?? await bearer(), 'tools/call', { name: 'muslin.proof.request.send',
      arguments: { payload: { requestId, linkId, key, intent }, idempotency_key: key === 'first' ? name : name + '-' + key } })
  }
  /** The agent asks to send one customer their mail and is told to wait for a person. */
  async function ask(name, claims, message) {
    const { approval: { id, expires_at }, business_request: request } = meta(await send(name, await bearer(claims), message), 'error')
    const decide = async (action, extra) => {
      const { revision, summary_sha256 } = (await person('approvals/' + id)).approval
      const answer = await person(`approvals/${id}/${action}`, { revision, summary_sha256, ...extra })
      return answer.approval ?? answer
    }
    return { id, request, expires: Date.parse(expires_at), approve: extra => decide('approve', extra), reject: () => decide('reject'),
      again: () => send(name, undefined, message) }
  }
  await signIn()
  return {
    ...f, issue, policy, now, ask, send, bearer, person, prepared,
    page: async path => (await f.request(path, { headers: { Cookie: cookie } })).text(),
    mailed: name => mail.filter(to => to.includes(name + '@')).length,
    get sent() { return mail.length },
    /** Move the clock without a new policy envelope. */
    async wait(ms) { ahead = ms; await signIn() },
    /** Move the clock and let Business sign its policy again. */
    async later(ms) { ahead = ms; await issue.renew(); await signIn() },
  }
}
