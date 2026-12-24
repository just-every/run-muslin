import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { extname, join } from 'node:path'
import { chromium } from '@playwright/test'
import { fixture, origin, tellsOfAnswer } from './studio-worker.mjs'

// The emitted Worker with customers whose uses have a last day, on a clock the journey moves. Only the mail provider is faked.
export const DAY = 86_400_000, MAIL = { MAIL_PROVIDER: 'resend', MAIL_FROM: 'stories@example.test', MAIL_API_KEY: 'synthetic' }
const scopes = ['studio:proof', 'studio:evidence:status', 'studio:evidence:response', 'studio:evidence:rights']
export const use = { purpose: 'Launch', territory: 'Worldwide', audience: 'Public', publisher: origin }
export const NAME = 'Dana Okafor', POST = 'https://bsky.app/profile/tidewater/post/abc'
/** The moment a use stops when it may run for `days` whole days more. */
export const stops = days => new Date(Math.floor(Date.now() / DAY) * DAY + (days + 1) * DAY).toISOString()
export const said = endsAt => new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(Date.parse(endsAt) - 1)
export const shot = async (tab, name) => process.env.USES_SHOTS && tab.screenshot({ path: join(process.env.USES_SHOTS, name + '.png'), fullPage: true })

export async function studio(t, bindings = MAIL) {
  const mail = [], provider = { status: 200 }
  let ahead = 0, statements = 0, token, cookie
  const now = () => Date.now() + ahead
  const f = await fixture(t, scopes, undefined, {
    bindings, now,
    async clock(call) {
      const asked = new URL(call.url).searchParams
      if (asked.has('noting')) await provider.noting?.()
      else statements = Number(asked.get('statements'))
      return new Response(String(ahead))
    },
    async fetch(call) {
      const message = await call.json()
      if (tellsOfAnswer(message)) return Response.json({ id: 'answer' })
      await provider.before?.()
      if (provider.status === 200 || provider.status >= 500) mail.push(message)
      return provider.status === 200 ? Response.json({ id: 'message-' + mail.length }) : new Response('{}', { status: provider.status })
    },
  })
  await f.upgradeSchema()
  token = f.token
  cookie = f.cookie
  // The agent that signs in again later says itself which call is which.
  let calls = 0
  const tool = (action, input, auth = token, refusal) => f.tool(action, input, auth, refusal, auth === token && auth !== f.token ? 'later-' + calls++ : undefined)
  const native = async (action, body, status = 200) => {
    const response = await f.request('/api/studio/' + action, { body, headers: { Cookie: cookie } })
    assert.equal(response.status, status, action)
    return response.json()
  }
  /** Go on `days` days after the start, with an agent and a person who sign in again. */
  async function on(days) {
    ahead = days * DAY
    cookie = await f.sessionFor('owner-native')
    token = await f.authorize('agent-' + days, ['studio:read', 'studio:edit', 'studio:rights', 'studio:delivery', 'studio:removal', ...scopes].join(' '))
  }
  /** One customer is asked for each use in `ends`, with its end or none, and says yes to those in `takes`. */
  const customer = (key, ends, takes) => answered(key, Object.entries(ends).map(([channel, endsAt]) =>
    ({ id: channel, language: `You may use this on ${channel}.`, scope: { ...use, channel, edits: ['verbatim', 'technical'], attribution: NAME, ...endsAt && { endsAt } } })), takes)
  /** The same with each choice written out. */
  async function answered(key, choices, takes = choices.map(({ id }) => id)) {
    const { requestId, linkId } = await tool('proof.request.prepare', { key, participant: { name: NAME, contact: key + '@customer.example' }, prompts: ['What changed?'], recordingTerms: 'Private until you choose a use.', choices })
    const link = (await native('proof.request.packet', { requestId, linkId })).packet.url, at = new URL(link)
    const page = async (path, body) => {
      const response = await f.request(at.pathname + '/' + path, { headers: { Authorization: 'Bearer ' + at.hash.slice(1) }, ...body && { body: { name: NAME, ...body } } })
      assert.ok(response.ok, path + ' ' + response.status)
      return response.json()
    }
    await page('answer', { outcome: 'returned', recordingAccepted: true, choices: takes, text: `The vans leave on time now, says ${key}.` })
    const { response: { receiptId } } = await tool('proof.response.read', { requestId })
    const { sourceId } = await tool('proof.source.attach', { requestId, key, receiptId })
    const { id: assetId } = await tool('asset.ingest', { requestId, sourceId, receiptId })
    const make = (channel, refusal) => tool('variant.make', { assetId, ...use, channel, format: 'contribution' }, undefined, refusal)
    /** They write that one use may run until `endsAt`, or for good, and a person stands behind the letter. */
    const letter = (channel, endsAt, expectedVersion = 0) => native('rights.record_evidence', { requestId, subject: { kind: 'source', id: sourceId }, key: 'letter-' + expectedVersion, expectedVersion, outcome: 'granted',
      authority: { holder: NAME, capacity: 'Wrote it', evidence: 'Letter' }, language: 'Keep it for the year.', scope: { ...use, channel, edits: ['verbatim', 'technical'], attribution: NAME, ...endsAt && { endsAt } } })
    /** They mail other words, and say in the same mail that those may stay on `channel`, until `endsAt` or for good. */
    const mailed = async (channel, endsAt) => {
      const other = await native('proof.source.attach', { requestId, key: 'mail', kind: 'business_evidence', text: 'The office is calmer too.', speaker: NAME, sourceRef: 'Mail 9', custodian: 'Owner', capturedAt: new Date(now()).toISOString(), identityEvidence: 'Known address' })
      await native('rights.record_evidence', { requestId, subject: { kind: 'source', id: other.sourceId }, key: 'mail', expectedVersion: 0, outcome: 'granted',
        authority: { holder: NAME, capacity: 'Wrote it', evidence: 'Mail 9' }, language: 'These words may stay.', scope: { ...use, channel, edits: ['verbatim', 'technical'], attribution: NAME, ...endsAt && { endsAt } } })
      return tool('asset.ingest', { requestId, sourceId: other.sourceId })
    }
    return { requestId, sourceId, assetId, link, page, make, letter, mailed, withdraw: choice => page('withdraw', { key: 'stop-' + choice, choice, type: 'withdraw' }) }
  }
  async function settled(count) {
    for (let i = 0; i < 100 && mail.length < count; i++) await new Promise(done => setTimeout(done, 20))
    await new Promise(done => setTimeout(done, 100))
    assert.equal(mail.length, count)
    return mail.at(-1)
  }
  /** How many database statements the Worker ran for `work`, counted as the meter of an erasure does. */
  async function spent(work) {
    const total = async () => (await f.request('/robots.txt'), statements)
    const before = await total()
    await work()
    return await total() - before
  }
  const notices = async () => (await f.storage().prepare('SELECT state,attempts,reason FROM studio_ending_notices ORDER BY rowid').all()).results
  const daily = async () => (await tool('placement.find', {})).endingUses
  const share = async (cut, more) => tool('placement.publish', { cutId: cut.id, destination: 'Customer page', controller: 'Web desk', ...more })
  const post = async cut => tool('placement.record', { cutId: cut.id, destination: 'Bluesky', controller: 'Social desk', url: POST })
  const status = async path => (await f.request(path, { redirect: 'manual' })).status
  let browser
  /** A page of the Worker in a real browser. */
  async function open(viewport, url) {
    if (!browser) {
      browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
      t.after(() => browser.close())
    }
    const tab = await browser.newPage({ viewport })
    await tab.route('**/*', async route => {
      const asked = route.request(), at = new URL(asked.url()), path = join('dist/client', at.pathname)
      if (at.origin !== origin) return route.abort()
      if (extname(path) && existsSync(path)) return route.fulfill({ path })
      const response = await f.request(at.pathname + at.search, { method: asked.method(), raw: asked.postDataBuffer() ?? undefined, headers: { Cookie: cookie, Authorization: asked.headers().authorization ?? '' } })
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
    })
    await tab.goto(url)
    return tab
  }
  return { ...f, tool, native, on, mail, provider, customer, answered, settled, spent, notices, daily, share, post, status, open, session: () => cookie }
}
