import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { extname, join } from 'node:path'
import test from 'node:test'
import { chromium } from '@playwright/test'
import { fixture, origin, swatch } from './studio-worker.mjs'

// Run after pnpm run build. Uses pass their last day in the emitted Worker, on a clock the journey moves. Only the mail provider is faked.
const DAY = 86_400_000, MAIL = { MAIL_PROVIDER: 'resend', MAIL_FROM: 'stories@example.test', MAIL_API_KEY: 'synthetic' }
const scopes = ['studio:proof', 'studio:evidence:status', 'studio:evidence:response', 'studio:evidence:rights']
const use = { purpose: 'Launch', territory: 'Worldwide', audience: 'Public', publisher: origin }
const NAME = 'Dana Okafor', POST = 'https://bsky.app/profile/tidewater/post/abc'
/** The moment a use stops when it may run for `days` whole days more. */
const stops = days => new Date(Math.floor(Date.now() / DAY) * DAY + (days + 1) * DAY).toISOString()
const said = endsAt => new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(Date.parse(endsAt) - 1)
const shot = async (tab, name) => process.env.USES_SHOTS && tab.screenshot({ path: join(process.env.USES_SHOTS, name + '.png'), fullPage: true })

async function studio(t, bindings = MAIL) {
  const mail = [], provider = { status: 200 }
  let ahead = 0, token, cookie
  const now = () => Date.now() + ahead
  const f = await fixture(t, scopes, undefined, {
    bindings, now, clock: () => new Response(String(ahead)),
    async fetch(call) {
      const message = await call.json()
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
  async function customer(key, ends, takes = Object.keys(ends)) {
    const { requestId, linkId } = await tool('proof.request.prepare', { key, participant: { name: NAME, contact: key + '@customer.example' }, prompts: ['What changed?'], recordingTerms: 'Private until you choose a use.',
      choices: Object.entries(ends).map(([channel, endsAt]) => ({ id: channel, language: `You may use this on ${channel}.`, scope: { ...use, channel, edits: ['verbatim', 'technical'], attribution: NAME, ...endsAt && { endsAt } } })) })
    const link = (await native('proof.request.packet', { requestId, linkId })).packet.url, at = new URL(link)
    const page = async (path, body) => {
      const response = await f.request(at.pathname + '/' + path, { headers: { Authorization: 'Bearer ' + at.hash.slice(1) }, ...body && { body: { name: NAME, ...body } } })
      assert.ok(response.ok, path + ' ' + response.status)
      return response.json()
    }
    await page('answer', { outcome: 'returned', recordingAccepted: true, choices: takes, text: 'The vans leave on time now.' })
    const { response: { receiptId } } = await tool('proof.response.read', { requestId })
    const { sourceId } = await tool('proof.source.attach', { requestId, key, receiptId })
    const { id: assetId } = await tool('asset.ingest', { requestId, sourceId, receiptId })
    const make = (channel, refusal) => tool('variant.make', { assetId, ...use, channel, format: 'contribution' }, undefined, refusal)
    return { requestId, sourceId, assetId, link, page, make, withdraw: choice => page('withdraw', { key: 'stop-' + choice, choice, type: 'withdraw' }) }
  }
  async function settled(count) {
    for (let i = 0; i < 100 && mail.length < count; i++) await new Promise(done => setTimeout(done, 20))
    await new Promise(done => setTimeout(done, 100))
    assert.equal(mail.length, count)
    return mail.at(-1)
  }
  const notices = async () => (await f.storage().prepare('SELECT state,attempts,reason FROM studio_ending_notices ORDER BY rowid').all()).results
  const daily = async () => (await tool('placement.find', {})).endingUses
  const share = async (cut, more) => tool('placement.publish', { cutId: cut.id, destination: 'Customer page', controller: 'Web desk', ...more })
  const post = async cut => tool('placement.record', { cutId: cut.id, destination: 'Bluesky', controller: 'Social desk', url: POST })
  const status = async path => (await f.request(path, { redirect: 'manual' })).status
  return { ...f, tool, native, on, mail, provider, customer, settled, notices, daily, share, post, status, session: () => cookie }
}

test('uses given for different times each close on their own day, and the owner hears of it once before', async t => {
  const f = await studio(t), first = stops(20), second = stops(60)
  const dana = await f.customer('dana', { organic: first, website: second, paid: null }, ['organic', 'website'])
  const card = await dana.make('organic'), post = await f.post(card)
  const link = await f.share(card, { destination: 'Link in the post', href: 'https://tidewater.com/planner' })
  const page = await f.share(await dana.make('website'))
  await dana.make('paid', 'studio_refused')
  await f.scheduled()
  await f.settled(0)
  assert.equal(await f.daily(), undefined)

  await f.on(8)
  await f.scheduled()
  const told = await f.settled(1)
  assert.deepEqual([told.to, told.subject], [['owner@example.test'], `${NAME}: permission for posts you do not pay for ends on ${said(first)} (UTC)`])
  assert.match(told.text, /Still up\. Somebody has to take these down when that day is over\n.+\n {2}Bluesky\. https:\/\/bsky\.app\/profile\/tidewater\/post\/abc\n {2}Looked after by Social desk\./)
  assert.match(told.text, new RegExp('Muslin closes these by itself[\\s\\S]+Link in the post[\\s\\S]+What else they allow\\n- your website: last day ' + said(second)))
  assert.doesNotMatch(told.text, /customer\.example|Customer page/)
  await f.scheduled()
  await f.settled(1)
  assert.deepEqual(await f.notices(), [{ state: 'sent', attempts: 1, reason: null }])
  const [soon] = await f.daily()
  assert.deepEqual([soon.requestId, soon.channel, soon.state, soon.endsAt, soon.ownerMail.state, soon.left.map(copy => copy.placementId).sort(), soon.stillAllowed],
    [dana.requestId, 'organic', 'ends_soon', first, 'sent', [post.id, link.id].sort(), [{ channel: 'website', lastDay: said(second) + ' (UTC)' }]])
  // An agent that may not read who allowed what is told of the copies and of no request.
  const [narrow] = (await f.tool('placement.find', {}, await f.authorize('library', 'studio:read'))).endingUses
  assert.deepEqual([narrow.requestId, narrow.left.length], [undefined, 2])

  // On the last day it still runs.
  await f.on((Date.parse(first) - Date.now()) / DAY - .01)
  assert.deepEqual([await f.status(link.url), await f.status(link.visitUrl)], [200, 302])
  assert.equal((await dana.page('view')).allowed.length, 2)

  // When that day is over it closes everywhere, and the other use goes on.
  await f.on(21.5)
  assert.deepEqual([await f.status(link.url), await f.status(link.visitUrl), await f.status(page.url)], [410, 410, 200])
  assert.equal((await f.tool('rights.check', { cutId: card.id })).allowed, false)
  await f.tool('placement.publish', { cutId: card.id, destination: 'Another page', controller: 'Web desk' }, undefined, 'studio_refused')
  await dana.make('organic', 'studio_refused')
  await dana.make('website')
  const view = await dana.page('view')
  assert.deepEqual([view.allowed, view.past.map(({ scope }) => scope.channel)], [['website'], ['organic']])
  assert.deepEqual(Object.fromEntries(view.places.map(({ where, state }) => [where, state])), { 'Customer page': 'shown', Bluesky: 'to_remove', 'Link in the post': 'closed' })
  const [over] = await f.daily()
  assert.deepEqual([over.state, over.left.find(copy => copy.placementId === post.id).status], ['ended', 'removal required'])
  assert.match(over.left.find(copy => copy.placementId === post.id).next, /Take it down with the tool that posted it, or ask Social desk/)
  await f.scheduled()
  await f.settled(1)
  // Once the outside copy is gone nobody is reminded any more.
  await f.tool('placement.reconcile', { placementId: post.id, custodianReceipt: 'Deleted' })
  assert.equal(await f.daily(), undefined)
})

test('a refused mail is tried again, an unclear one never, and a use given for a few days is told of at once', async t => {
  const f = await studio(t)
  f.provider.status = 429
  await f.customer('dana', { website: stops(3), organic: null })
  await new Promise(done => setTimeout(done, 300))
  const [{ state, attempts }] = await f.notices()
  assert.deepEqual([state, attempts], ['due', 1])
  await f.scheduled()
  assert.equal((await f.notices())[0].attempts, 1)
  f.provider.status = 503
  await f.on(.1)
  await f.scheduled()
  await f.settled(1)
  assert.match(f.mail[0].text, /Nothing recorded in Muslin shows it[\s\S]+What else they allow\n- posts you do not pay for: no end date/)
  assert.equal((await f.notices())[0].state, 'uncertain')
  f.provider.status = 200
  await f.on(1)
  await f.scheduled()
  await f.settled(1)
  const [use] = await f.daily()
  assert.deepEqual([use.ownerMail.state, use.left, use.stillAllowed], ['unknown', [], [{ channel: 'organic', lastDay: 'no end date' }]])
  // Without a copy outside there is nothing left to do once it is over.
  await f.on(5)
  assert.equal(await f.daily(), undefined)
})

test('a use taken back, allowed for longer or erased is told of no more', async t => {
  const f = await studio(t), end = stops(20)
  const dana = await f.customer('dana', { website: end, organic: end }), longer = await f.customer('longer', { website: end }), gone = await f.customer('gone', { website: end })
  await f.share(await dana.make('website'))
  await dana.withdraw('website')
  await f.settled(1)
  // They say yes for longer in a letter, and a person stands behind it.
  const inWriting = { requestId: longer.requestId, subject: { kind: 'source', id: longer.sourceId }, key: 'longer', expectedVersion: 0, outcome: 'granted', authority: { holder: NAME, capacity: 'Wrote it', evidence: 'Letter' },
    language: 'Keep it for the year.', scope: { ...use, channel: 'website', edits: ['verbatim', 'technical'], attribution: NAME, endsAt: stops(300) } }
  await f.native('rights.record_evidence', inWriting)
  await f.on(10)
  await f.scheduled()
  // What is left of the first one, and the last one.
  await f.settled(3)
  assert.ok(f.mail.slice(1).every(({ subject }) => subject.includes('ends on ' + said(end))), JSON.stringify(f.mail.map(({ subject }) => subject)))
  assert.deepEqual((await f.daily()).map(({ requestId, channel }) => [requestId, channel]).sort(), [[dana.requestId, 'organic'], [gone.requestId, 'website']].sort())
  await dana.withdraw('private_intake')
  await f.settled(4)
  assert.deepEqual((await f.daily()).map(({ requestId }) => requestId), [gone.requestId])
  assert.equal((await f.notices()).length, 2)
  assert.equal((await f.native('proof.erase', { requestId: gone.requestId })).erased, true)
  assert.equal((await f.notices()).length, 1)
  assert.equal(await f.daily(), undefined)
  await f.scheduled()
  await f.settled(4)
})

test('a permission of the company\'s own with an end date is told of while something is up under it', async t => {
  const f = await studio(t), end = stops(10)
  const { grant, original, assetId } = await swatch(f.tool, { endsAt: end.slice(0, 10), handoffs: ['partner-desk/kim'] })
  const download = async () => (await f.request('/api/studio/download', { body: { cutId: original.id, destination: 'partner-desk', controller: 'kim' }, headers: { Cookie: f.session() } })).status
  await f.scheduled()
  await f.settled(0)
  await f.share(original)
  await f.scheduled()
  const { subject, text } = await f.settled(1)
  assert.equal(subject, `Example: permission for your website ends on ${said(end)} (UTC)`)
  assert.match(text, /Muslin closes these by itself[\s\S]+Customer page[\s\S]+write down the new permission/)
  const [use] = await f.daily()
  assert.deepEqual([use.requestId, use.grantId, use.assetId, use.left.length], [undefined, grant.id, assetId, 1])
  await f.scheduled()
  await f.settled(1)

  // A walkthrough and a downloaded copy end with it as a link does.
  const { id: sequenceId } = await f.tool('walkthrough.edit', { title: 'Demo', cta: 'More', href: '/more', cuts: [original.id] })
  const tour = await f.tool('placement.publish', { sequenceId, destination: 'Demo page', controller: 'Web desk' })
  assert.deepEqual([await f.status(tour.url), await download()], [200, 200])
  await f.on(12)
  assert.deepEqual([await f.status(tour.url), await f.status(tour.url + '/media/0'), await download()], [410, 410, 410])
  const [{ state, left }] = await f.daily()
  assert.deepEqual([state, left.find(({ kind }) => kind === 'download').status], ['ended', 'removal required'])
})

test('the customer reads which use has ended and takes back only what still runs, and the studio names what is left', async t => {
  const f = await studio(t, { MAIL_PROVIDER: 'none' }), end = stops(5)
  const dana = await f.customer('dana', { organic: end, website: null }), other = await f.customer('omar', { organic: end })
  await f.post(await dana.make('organic'))
  await f.share(await dana.make('website'))
  await f.share(await other.make('organic'))
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  const open = async (viewport, url) => {
    const tab = await browser.newPage({ viewport })
    await tab.route('**/*', async route => {
      const asked = route.request(), at = new URL(asked.url()), path = join('dist/client', at.pathname)
      if (at.origin !== origin) return route.abort()
      if (extname(path) && existsSync(path)) return route.fulfill({ path })
      const response = await f.request(at.pathname + at.search, { method: asked.method(), raw: asked.postDataBuffer() ?? undefined, headers: { Cookie: f.session(), Authorization: asked.headers().authorization ?? '' } })
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
    })
    await tab.goto(url)
    return tab
  }
  const wide = { width: 1280, height: 900 }, phone = { width: 390, height: 844 }
  const ending = async (viewport, name) => {
    const tab = await open(viewport, origin + '/app?view=all'), section = tab.locator('#ending')
    await section.locator('.card').first().waitFor()
    await shot(tab, name)
    return section.innerText()
  }
  const before = await ending(wide, 'studio-soon')
  assert.match(before, /Dana Okafor: permission for posts you do not pay for ends on.+ \(UTC\)[\s\S]+No mail is set up in this Muslin[\s\S]+Bluesky[\s\S]+Looked after by Social desk, who has to take it down when the last day is over[\s\S]+Also allowed: Your website \(no end date\)/)

  await f.on(8)
  const after = await ending(phone, 'studio-over')
  assert.match(after, /ended on[\s\S]+What stands outside Muslin has to be taken down[\s\S]+Still up until Social desk takes it down/)
  // What Muslin closed by itself needs nobody.
  assert.equal(after.match(/ended on/g).length, 1)

  const read = async (viewport, link, name) => {
    const tab = await open(viewport, link)
    await tab.getByRole('button', { name: 'Open private request' }).click()
    await tab.getByText('Past its last day').waitFor()
    await shot(tab, name)
    return tab
  }
  const page = await read(phone, dana.link, 'customer-phone'), text = await page.locator('#content').innerText()
  assert.match(text, /Past its last day[\s\S]+By itself\. Its last day was .+ \(UTC\)[\s\S]+You need not take this back/)
  assert.match(text, /Bluesky .+ still has to be taken down/)
  assert.match(text, /You take it back\. It has no end date/)
  // Only the use that runs, and everything they sent.
  assert.equal(await page.locator('select').first().locator('option').count(), 2)
  const none = await read(wide, other.link, 'customer-wide')
  assert.match(await none.locator('#content').innerText(), /Take back everything you sent/)
  assert.deepEqual(await none.locator('select').first().locator('option').allInnerTexts(), ['Everything I sent'])
})
