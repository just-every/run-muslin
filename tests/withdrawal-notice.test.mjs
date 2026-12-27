import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { extname, join } from 'node:path'
import test from 'node:test'
import { chromium } from '@playwright/test'
import { NAME, studio as clocked } from './ending-studio.mjs'
import { fixture, origin, tellsOfAnswer } from './studio-worker.mjs'

// Run after pnpm run build. Customers withdraw on their own page of the emitted Worker. Only the mail provider is faked.
const OWNER = 'owner@example.test', NOTICE = '0037_withdrawal_notices.sql'
const MAIL = { MAIL_PROVIDER: 'resend', MAIL_FROM: 'stories@example.test', MAIL_API_KEY: 'synthetic' }
const use = { purpose: 'Launch', territory: 'Worldwide', audience: 'Public' }

async function studio(t, { migrated = true, bindings = MAIL } = {}) {
  const mail = [], provider = { status: 200 }
  const f = await fixture(t, ['studio:proof', 'studio:evidence:status', 'studio:evidence:response', 'studio:evidence:rights'], undefined, {
    bindings,
    async fetch(call) {
      assert.equal(call.url, 'https://api.resend.com/emails')
      const message = await call.json()
      if (tellsOfAnswer(message)) return Response.json({ id: 'answer' })
      if (provider.status === 200 || provider.status >= 500) mail.push(message)
      return provider.status === 200 ? Response.json({ id: 'message-' + mail.length }) : new Response('{}', { status: provider.status })
    },
  })
  await f.upgradeSchema(undefined, migrated ? undefined : NOTICE)

  /** One customer gets their link by hand, says yes to every use offered and can come back to their page. */
  async function customer(key, { name = 'Nadia Example', typed = name, contact = key + '@customer.example', text = `The launch went out on time, says ${key}.`, channels = ['website', 'organic'] } = {}) {
    const scope = channel => ({ ...use, channel, publisher: origin, edits: ['verbatim', 'technical'], attribution: name, disclosure: 'No payment.' })
    const { requestId, linkId } = await f.tool('proof.request.prepare', { key, participant: { name, contact }, prompts: ['What changed?'],
      recordingTerms: 'Private until you choose a use.', choices: channels.map(id => ({ id, language: `You may use this on ${id}.`, scope: scope(id) })) })
    const pageOf = url => async (path, body) => {
      const link = new URL(url)
      const response = await f.request(link.pathname + '/' + path, { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, body: { name: typed, ...body } })
      assert.ok(response.ok, path + ' ' + response.status)
      return response.json()
    }
    const link = (await f.native('proof.request.packet', { requestId, linkId })).packet.url, post = pageOf(link)
    await post('answer', { outcome: 'returned', recordingAccepted: true, choices: channels, text })
    const { response: { receiptId } } = await f.tool('proof.response.read', { requestId })
    const { sourceId } = await f.tool('proof.source.attach', { requestId, key, receiptId })
    const { id: assetId } = await f.tool('asset.ingest', { requestId, sourceId, receiptId })
    const brief = await f.tool('brief.save', { brand: 'Tidewater', product: 'Planner', colour: '#14342b', hook: 'Every crew covered',
      cta: 'See the planner', audience: use.audience, channel: 'website', purpose: use.purpose, claimEvidence: 'Planner page' })
    const cut = async channel => (await f.tool('variant.make', { assetId, briefId: brief.id, ...use, channel, publisher: origin, format: 'contribution', cardFormat: 'square', alt: 'Quote' })).id
    const withdraw = (choice, key = 'stop-' + choice, more = { type: 'withdraw' }) => post('withdraw', { key, choice, ...more })
    /** They check an exact quote on a page of its own and say yes to one more use of it there. */
    const review = async id => {
      const quote = await f.native('proof.story.edit', { requestId, sourceId, kind: 'quote', ranges: [{ start: 0, end: 10 }] })
      const { packet } = await f.native('rights.request', { requestId, key: 'review', revisionId: quote.id, version: quote.version,
        choices: [{ id, language: `You may use this on ${id}.`, scope: scope(id) }] })
      const page = pageOf(packet.url)
      await page('answer', { outcome: 'confirmed', choices: [id] })
      return page
    }
    return { requestId, cut, withdraw, review, link }
  }
  /** The mail leaves after the customer has their answer. */
  async function settled(count) {
    for (let i = 0; i < 100 && mail.length < count; i++) await new Promise(done => setTimeout(done, 20))
    await new Promise(done => setTimeout(done, 100))
    assert.equal(mail.length, count)
    return mail.at(-1)
  }
  const notices = async () => (await f.storage().prepare('SELECT state,attempts,reason FROM studio_withdrawal_notices ORDER BY rowid').all()).results
  const daily = async () => (await f.tool('placement.find', {})).openWithdrawals
  return { ...f, mail, provider, customer, settled, notices, daily }
}
const site = f => async cutId => f.tool('placement.publish', { cutId, destination: 'Customer page', controller: 'Web desk' })
const posted = f => async cutId => f.tool('placement.record', { cutId, destination: 'Bluesky', controller: 'Social desk', url: 'https://bsky.app/profile/tidewater/post/abc' })

test('a withdrawal reaches the owner once by mail, and agents read it first until every copy is down', async t => {
  const f = await studio(t)
  const nadia = await f.customer('nadia')
  const page = await site(f)(await nadia.cut('website')), post = await posted(f)(await nadia.cut('organic'))
  assert.equal(await f.daily(), undefined)
  assert.match((await f.tool('proof.request.status', { requestId: nadia.requestId })).whenWithdrawn, /writes to the owner at once/)

  await nadia.withdraw('website')
  const first = await f.settled(1)
  assert.deepEqual([first.to, first.from, first.subject], [[OWNER], MAIL.MAIL_FROM, 'Nadia Example withdrew their permission'])
  for (const part of ['You may use this on website.', 'Customer page', origin + page.url, 'Closed by Muslin', 'Muslin is the studio where you and your agent keep what customers gave you', 'The launch went out on time, says nadia.',
    'Not withdrawn when this mail was written. They still allowed','https://bsky.app/profile/tidewater/post/abc', origin + '/app?view=all']) assert.ok(first.text.includes(part), part)
  assert.ok(!first.text.includes('Still up'))
  // Whoever has forgotten what Muslin is reads that before the lists.
  assert.ok(first.text.indexOf('Muslin is the studio') < first.text.indexOf('Closed by Muslin'))

  // The same withdrawal again, the schedule and the wider one afterwards.
  await nadia.withdraw('website')
  await nadia.withdraw('website', 'again')
  await f.scheduled()
  await f.settled(1)
  await nadia.withdraw('private_intake')
  const second = await f.settled(2)
  assert.match(second.text, /Everything they gave you[\s\S]+Still up, until somebody takes it down[\s\S]+bsky\.app[\s\S]+Looked after by Social desk/)
  await nadia.withdraw('organic')
  await f.scheduled()
  await f.settled(2)

  // The withdrawal comes before anything else in the daily read, with what is left and how to end it.
  const found = await f.tool('placement.find', {})
  assert.equal(Object.keys(found)[0], 'openWithdrawals')
  const [all, one] = found.openWithdrawals
  assert.deepEqual([all.requestId, all.channel, one.channel, all.ownerMail.state], [nadia.requestId, '*', 'website', 'sent'])
  assert.deepEqual(all.left.map(item => item.placementId).sort(), [page.id, post.id].sort())
  assert.equal(Object.keys(await f.tool('proof.request.status', { requestId: nadia.requestId }))[0], 'openWithdrawals')
  // Another agent without the evidence scope reads what to take down and not whose request it was.
  const library = await f.authorize('library-agent', 'studio:read')
  const [narrow] = (await f.tool('placement.find', {}, library)).openWithdrawals
  assert.deepEqual([narrow.requestId, narrow.left.length], [undefined, 2])

  await f.tool('placement.remove', { placementId: page.id })
  assert.deepEqual((await f.daily()).map(w => w.left.map(item => item.placementId)), [[post.id]])
  await f.tool('placement.remove', { placementId: post.id, request: 'Social desk, asked by mail' })
  assert.equal((await f.daily())[0].left[0].status, 'removal requested')
  await f.tool('placement.reconcile', { placementId: post.id, custodianReceipt: 'Social desk: deleted' })
  assert.equal(await f.daily(), undefined)
  await f.settled(2)
})

test('taking everything back on a page tells the owner of the copies that stood on a yes from an older mail', async t => {
  const f = await studio(t), name = 'Nadia Example', text = 'Friday planning takes ten minutes now.'
  // They wrote a mail first. The page they answer on later belongs to another request.
  const { requestId } = await f.tool('proof.request.prepare', { key: 'mail', participant: { name, contact: 'nadia@customer.example' }, prompts: ['What changed?'], recordingTerms: 'Private until you choose a use.', choices: [] })
  const { sourceId } = await f.tool('proof.source.attach', { requestId, key: 'mail', kind: 'business_evidence', text, speaker: name, sourceRef: 'Mail 41', custodian: 'Owner',
    capturedAt: new Date(Date.now() - 86_400_000).toISOString(), identityEvidence: 'Sent from the address on the order' })
  for (const [at, channel] of ['website', 'organic'].entries()) await f.native('rights.record_evidence', { requestId, subject: { kind: 'source', id: sourceId }, key: channel, expectedVersion: at, outcome: 'granted',
    authority: { holder: name, capacity: 'Wrote it', evidence: 'Mail 41' }, language: 'Yes, on ' + channel, scope: { ...use, channel, publisher: origin, edits: ['verbatim', 'technical'], attribution: name } })
  const { id: assetId } = await f.tool('asset.ingest', { requestId, sourceId })
  const cut = async channel => (await f.tool('variant.make', { assetId, ...use, channel, publisher: origin, format: 'contribution' })).id
  const page = await site(f)(await cut('website')), post = await posted(f)(await cut('organic'))
  const latest = await f.customer('nadia-again', { contact: 'Nadia@customer.example' }), omar = await f.customer('omar', { name: 'Omar Sample' })
  const other = await site(f)(await omar.cut('website'))
  await latest.withdraw('private_intake')
  const { text: mail } = await f.settled(1)
  assert.match(mail, /Still up, until somebody takes it down[\s\S]+bsky\.app[\s\S]+Closed by Muslin/)
  assert.ok(mail.includes(origin + page.url) && !mail.includes(other.url), mail)
  assert.deepEqual((await f.daily())[0].left.map(item => item.placementId).sort(), [page.id, post.id].sort())
  await f.tool('placement.remove', { placementId: page.id })
  await f.tool('placement.remove', { placementId: post.id, request: 'Social desk, asked by mail' })
  await f.tool('placement.reconcile', { placementId: post.id, custodianReceipt: 'Social desk: deleted' })
  assert.equal(await f.daily(), undefined)
  assert.equal((await f.request(other.url)).status, 200)
})

test('a customer takes everything back on their page with one question in between and reads that it counts', async t => {
  const f = await studio(t)
  const nadia = await f.customer('nadia')
  await site(f)(await nadia.cut('website'))
  await posted(f)(await nadia.cut('organic'))
  // Two pictures for the same story: one the customer allowed in a mail, one a photographer allowed.
  const website = { ...use, channel: 'website', publisher: origin }
  for (const [id, holder] of [['oven', 'Nadia Example'], ['hall', 'Pat Photo']]) await f.native('rights.record_evidence', { requestId: nadia.requestId, subject: { kind: 'supporting', id }, key: id, expectedVersion: 0, outcome: 'granted',
    authority: { holder, capacity: 'Took the picture', evidence: 'Mail 42' }, language: 'Yes, on your website', scope: { ...website, edits: ['verbatim', 'technical'], attribution: holder } })
  const pictures = async () => (await f.native('rights.check', { requestId: nadia.requestId, use: website, subjects: ['oven', 'hall'].map(id => ({ kind: 'supporting', id })) })).subjects.map(item => !!item.grantId)
  assert.deepEqual(await pictures(), [true, true])
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  const tab = await browser.newPage()
  await tab.route('**/*', async route => {
    const asked = route.request(), url = new URL(asked.url())
    const response = await f.request(url.pathname, { method: asked.method(), raw: asked.postDataBuffer() ?? undefined, headers: { Authorization: asked.headers().authorization ?? '' } })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
  })
  await tab.goto(nadia.link)
  await tab.getByRole('button', { name: 'Open private request' }).click()
  // What two uses have in common stands there once, and each use keeps what is its own.
  await tab.getByText('Publication uses you allow').waitFor({ timeout: 10_000 })
  const fields = await tab.locator('#content dt').allInnerTexts()
  assert.deepEqual(['Where', 'To whom', 'Until'].map(field => fields.filter(found => found === field).length), [2, 1, 1])
  // Somebody who only presses the button takes back everything, not the first use on a list.
  const form = tab.getByRole('group', { name: 'Take back or change what you allowed' }), press = name => form.getByRole('button', { name, exact: true })
  const visible = async () => (await form.getByRole('button').allInnerTexts()).filter(Boolean)
  // The button says what it does, for each choice.
  const about = form.getByLabel('What it is about'), want = form.getByLabel('What you want')
  assert.deepEqual(await visible(), ['Take everything back'])
  await want.selectOption('narrow')
  assert.deepEqual(await visible(), ['Allow less for everything'])
  await about.selectOption('website')
  assert.deepEqual(await visible(), ['Allow less for this use'])
  await want.selectOption('withdraw')
  assert.deepEqual(await visible(), ['Take back this use'])
  await about.selectOption('private_intake')
  // Everything ends for good, so the page asks once, where a keyboard and a screen reader are led to. A no changes nothing.
  await press('Take everything back').focus()
  await tab.keyboard.press('Enter')
  const sure = form.getByRole('group', { name: 'Take back everything you sent?', description: /may then not use your words.+you cannot undo it here/ })
  assert.ok(await sure.evaluate(box => box === document.activeElement))
  await tab.keyboard.press('Enter')
  assert.equal(f.mail.length, 0)
  await press('No, leave it as it is').click()
  assert.ok(await press('Take everything back').evaluate(button => button === document.activeElement) && !await sure.isVisible())
  assert.equal(await tab.getByText('Taken back: everything').count(), 0)
  await tab.keyboard.press('Enter')
  await tab.keyboard.press('Tab')
  await tab.keyboard.press('Enter')
  await tab.getByText('Taken back: everything').waitFor({ timeout: 10_000 })
  const receipt = await tab.locator('#content').innerText()
  assert.match(receipt, /It counts from this moment/)
  assert.deepEqual(await pictures(), [false, true])
  // First comes what changed, since when, which links are closed and what somebody still has to take down.
  const confirmed = tab.locator('.taken-back')
  for (const come of ['pressed', 'opened again']) {
    const said = await confirmed.innerText()
    assert.match(said, /Everything you sent is taken back\s+In effect since .+ may not use your words, your pictures, your recording or your name any more\. Nobody has to agree\./, come)
    assert.match(said, /Closed, it no longer loads: Customer page \(website\)\.\s+Still to be taken down by .+: Bluesky \(posts that are not ads\)\./, come)
    if (come === 'pressed') {
      assert.ok(await confirmed.evaluate(box => box === document.activeElement))
      await tab.reload()
      await tab.getByRole('button', { name: 'Open private request' }).click()
      await confirmed.waitFor()
    }
  }
  assert.match(receipt, /You allow no use any more/)
  assert.ok(!receipt.includes('You may use this on'))
  const { text } = await f.settled(1)
  assert.match(text, /Everything they gave you/)
  assert.equal((await f.daily())[0].left.length, 2)
})

test('a customer reads on their own page where their words stand, and nothing about anybody else', async t => {
  const f = await studio(t)
  const nadia = await f.customer('nadia'), omar = await f.customer('omar', { name: 'Omar Sample' })
  const link = new URL(nadia.link)
  const view = async () => (await f.request(link.pathname + '/view', { headers: { Authorization: 'Bearer ' + link.hash.slice(1) } })).json()
  assert.deepEqual((await view()).places, [])
  const page = await site(f)(await nadia.cut('website')), organic = await nadia.cut('organic')
  const post = await posted(f)(organic)
  await f.tool('placement.record', { cutId: organic, destination: 'Our newsletter', controller: 'Mail desk' })
  await f.tool('placement.publish', { cutId: await omar.cut('website'), destination: 'Omar\'s page', controller: 'Web desk' })
  const places = async () => Object.fromEntries((await view()).places.map(({ where, state, url }) => [where, [state, url]]))
  const at = 'https://bsky.app/profile/tidewater/post/abc'
  // An address nobody wrote down stays unknown.
  assert.deepEqual(await places(), { 'Customer page': ['shown', origin + page.url], Bluesky: ['recorded', at], 'Our newsletter': ['unknown', null] })
  assert.doesNotMatch(JSON.stringify(await view()), /desk|Omar/)
  await nadia.withdraw('website')
  assert.deepEqual((await places())['Customer page'][0], 'closed')
  // Whoever asks for it plainly reads that it is gone. In a page it leaves a gap, on any website.
  const plain = await f.request(page.url), shown = await f.request(page.url, { headers: { Accept: 'image/avif,image/webp,*/*;q=0.8' } })
  assert.deepEqual([plain.status, await plain.json()], [410, { error: 'Unavailable' }])
  assert.deepEqual([shown.status, shown.headers.get('content-type'), shown.headers.get('cross-origin-resource-policy'), /no-store/.test(shown.headers.get('cache-control'))], [410, 'image/png', 'cross-origin', true])
  const gap = Buffer.from(await shown.arrayBuffer()).toString('base64')
  assert.deepEqual([(await f.daily())[0].stillAllowed.length, /ask the customer once/.test((await f.daily())[0].askAboutTheRest)], [2, true])
  assert.match((await f.settled(1)).text, /Ask them once whether that may stay/)
  await nadia.withdraw('private_intake')
  assert.deepEqual([(await places()).Bluesky[0], (await f.daily())[0].askAboutTheRest], ['to_remove', undefined])
  await f.tool('placement.remove', { placementId: post.id, request: 'Social desk, asked by mail' })
  assert.equal((await places()).Bluesky[0], 'asked')
  await f.tool('placement.reconcile', { placementId: post.id, custodianReceipt: 'Social desk: deleted' })
  assert.equal((await places()).Bluesky[0], 'removed')

  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  const tab = await browser.newPage()
  await tab.route('https://shop.example/**', route => route.fulfill(route.request().resourceType() === 'image'
    ? { status: 410, contentType: 'image/png', body: Buffer.from(gap, 'base64') } : { contentType: 'text/html', body: '<img src="/gone.png" alt="The customer said it">' }))
  await tab.goto('https://shop.example/')
  assert.equal(await tab.locator('img').evaluate(image => image.decode().then(() => image.naturalWidth)), 1)
  await tab.unrouteAll()
  let broken = false
  await tab.route('**/*', async route => {
    const asked = route.request(), url = new URL(asked.url())
    const response = await f.request(url.pathname, { method: asked.method(), raw: asked.postDataBuffer() ?? undefined, headers: { Authorization: asked.headers().authorization ?? '' } })
    const body = Buffer.from(await response.arrayBuffer())
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: broken && url.pathname.endsWith('/view') ? JSON.stringify({ ...JSON.parse(body), places: null }) : body })
  })
  const read = async () => {
    await tab.goto(nadia.link)
    await tab.getByRole('button', { name: 'Open private request' }).click()
    await tab.getByText('Where your words stand').waitFor({ timeout: 10_000 })
    return tab.locator('#content').innerText()
  }
  const text = await read()
  assert.match(text, /Bluesky \(posts that are not ads\), since .+\. Taken down\./)
  assert.match(text, /Customer page \(website\), since .+ Closed\. What was shown there no longer loads/)
  assert.match(text, /Our newsletter .+ still has to be taken down there\. No address was written down/)
  // A list that cannot be read is said to be missing and never looks empty.
  broken = true
  await tab.goto('about:blank')
  assert.match(await read(), /cannot be shown right now/)
})

test('the mail to the owner never holds the customer\'s address, wherever somebody wrote it', async t => {
  const f = await studio(t)
  // In their name, in their own words, in another case and encoded in what an agent wrote.
  const contact = 'nadia+shop@customer.example'
  const named = await f.customer('named', { name: 'Nadia (NADIA+shop@customer.example)', contact, text: 'Write to Nadia+Shop@Customer.example for more.' })
  await f.tool('placement.record', { cutId: await named.cut('organic'), destination: 'Post for ' + contact, controller: 'Desk, list=nadia%2Bshop%40customer.example' })
  await named.withdraw('private_intake')
  await f.settled(1)
  // Recorded with the address in place of a name.
  const bare = await f.customer('bare', { name: 'bare@customer.example' })
  await site(f)(await bare.cut('website'))
  await bare.withdraw('website')
  const last = await f.settled(2)
  assert.equal(last.subject, 'A customer withdrew their permission')
  // Only a plain name opens the owner's mail.
  const sentence = await f.customer('sentence', { name: 'Anna, more at stories.example/anna' })
  await sentence.withdraw('private_intake')
  const { subject, text } = await f.settled(3)
  assert.equal(subject, 'A customer withdrew their permission')
  assert.ok(!text.includes('stories.example'))
  const sent = f.mail.map(message => decodeURIComponent(JSON.stringify(message)).toLowerCase())
  for (const text of sent) assert.ok(!text.includes('customer.example'), text)
  assert.ok(sent[0].includes('[their address]'))
})

test('a refused mail is tried again, an unclear one never, and Pause does not hold it', async t => {
  const f = await studio(t)
  // A phone writes its own apostrophe.
  const [refused, unclear, paused] = [await f.customer('refused', { name: "Nadia O'Neil", typed: 'Nadia O’Neil' }), await f.customer('unclear'), await f.customer('paused')]
  await posted(f)(await refused.cut('organic'))
  const later = () => f.storage().prepare('UPDATE studio_withdrawal_notices SET at=at-86400000').run()
  const tried = async count => {
    for (let i = 0; i < 100 && (await f.notices()).filter(row => !['due', 'sending'].includes(row.state) || row.attempts && row.state === 'due').length < count; i++)
      await new Promise(done => setTimeout(done, 20))
  }
  f.provider.status = 422
  await refused.withdraw('organic')
  await tried(1)
  assert.deepEqual((await f.notices()).map(row => [row.state, row.attempts]), [['due', 1]])
  assert.match((await f.daily())[0].ownerMail.why, /has not left .+ tries again .+ Tell the owner yourself/)
  f.provider.status = 200
  // Not at every turn of the schedule, but later.
  await f.scheduled()
  await f.settled(0)
  await later()
  await f.scheduled()
  await f.settled(1)

  f.provider.status = 502
  await unclear.withdraw('website')
  await f.settled(2)
  f.provider.status = 200
  for (let i = 0; i < 2; i++) { await later(); await f.scheduled() }
  await f.settled(2)
  assert.equal((await f.daily())[0].ownerMail.state, 'unknown')
  // A Worker that stopped in the middle of a send counts as unclear too.
  await f.storage().prepare("UPDATE studio_withdrawal_notices SET state='sending' WHERE state='sent'").run()
  await later()
  await f.scheduled()
  await f.settled(2)
  assert.deepEqual((await f.notices()).map(row => row.state), ['uncertain', 'uncertain'])

  const pause = await f.request('/agents/api/pause', { headers: { Cookie: f.cookie }, body: { paused: true } })
  assert.equal(pause.status, 200)
  f.provider.status = 422
  await paused.withdraw('website')
  await tried(3)
  f.provider.status = 200
  await later()
  await f.scheduled()
  await f.settled(3)
})

test('a narrower use, erasure and a database without the new table each keep the withdrawal true', async t => {
  const f = await studio(t)
  const nadia = await f.customer('nadia')
  await site(f)(await nadia.cut('website'))
  await nadia.withdraw('website', 'less', { type: 'narrow', note: 'First name only.' })
  const mail = await f.settled(1)
  assert.equal(mail.subject, 'Nadia Example asked for a narrower use')
  assert.match(mail.text, /treats the old permission as ended/)
  assert.equal((await f.daily())[0].type, 'narrow')
  // What they change about it the same day is one more mail a day later. A full withdrawal never waits.
  for (const n of [1, 2, 3]) await nadia.withdraw('website', 'less-' + n, { type: 'narrow', note: 'Without ' + n })
  await f.scheduled()
  await f.settled(1)
  assert.match((await f.daily())[0].ownerMail.why, /goes into one more, a day after it/)
  await f.storage().prepare("UPDATE studio_withdrawal_notices SET at=at-86400000 WHERE state='sent'").run()
  await f.scheduled()
  await f.scheduled()
  assert.match((await f.settled(2)).text, /^Nadia Example asked 3 times for a narrower use, the last time on /)
  await nadia.withdraw('website', 'less-4', { type: 'narrow', note: 'Without 4' })
  await nadia.withdraw('website')
  const last = await f.settled(3)
  assert.equal(last.subject, 'Nadia Example withdrew their permission')
  assert.match(last.text, /Before that they asked for a narrower use on /)
  assert.deepEqual(new Set((await f.notices()).map(row => row.state)), new Set(['sent']))
  assert.equal((await f.native('proof.erase', { requestId: nadia.requestId })).erased, true)
  assert.deepEqual([await f.notices(), await f.daily()], [[], undefined])
  await f.scheduled()
  await f.settled(3)

  // A narrower use asked for on the page of a review waits as well. Taking everything back on the first page says it all.
  const omar = await f.customer('omar', { name: 'Omar Example' })
  const review = await omar.review('website')
  // Back to what they asked for first is a change too.
  for (const [n, note] of ['Without A', 'Without B', 'Without A'].entries()) await review('withdraw', { key: 'less-' + n, choice: 'website', type: 'narrow', note })
  await f.settled(4)
  await omar.withdraw('private_intake')
  assert.equal((await f.settled(5)).subject, 'Omar Example withdrew their permission')
  await f.storage().prepare("UPDATE studio_withdrawal_notices SET at=at-86400000 WHERE state='sent'").run()
  await f.scheduled()
  await f.settled(5)
  assert.deepEqual((await f.notices()).map(row => row.state), ['sent', 'sent', 'sent', 'sent'])

  // The new Worker runs before its migration: nobody is mailed, nothing is lost, and the mail goes out once it is applied.
  const old = await studio(t, { migrated: false })
  const early = await old.customer('early')
  const page = await site(old)(await early.cut('website'))
  await early.withdraw('website')
  assert.equal((await old.request(page.url)).status, 410)
  await old.settled(0)
  const [open] = await old.daily()
  assert.deepEqual([open.left.length, open.ownerMail.state], [1, 'not_sent'])
  await old.scheduled()
  await old.upgradeSchema(NOTICE)
  await old.scheduled()
  await old.settled(1)
})

test('the agent\'s own mailbox hears that something changed, never what or who, and only once the owner names it', async t => {
  const agent = 'agent@tidewater.example'
  const f = await studio(t, { bindings: { ...MAIL, AGENT_NOTICE_EMAIL: agent } })
  const heard = () => f.mail.filter(message => message.to[0] === agent)
  const nadia = await f.customer('nadia')
  await f.settled(1)
  await nadia.withdraw('website')
  await f.settled(3)
  assert.deepEqual([heard().length, f.mail.filter(message => message.to[0] === OWNER).length], [2, 1])
  for (const { subject, text } of heard()) {
    assert.equal(subject, 'Something changed in Muslin')
    assert.doesNotMatch(subject + text, /Nadia|nadia|launch went out|customer\.example|website|withdrew|answered the/)
    assert.match(text, /placement\.find.+latestAnswers/)
  }
  assert.match((await f.tool('proof.request.status', { requestId: nadia.requestId })).agentMail, /also writes to the mailbox/)
  // The same again and the schedule add nothing. Pause holds the agent's mail and not the owner's.
  await nadia.withdraw('website', 'again')
  await f.scheduled()
  await f.settled(3)
  const pause = paused => f.request('/agents/api/pause', { headers: { Cookie: f.cookie }, body: { paused } })
  assert.equal((await pause(true)).status, 200)
  await nadia.withdraw('organic')
  await f.settled(4)
  await f.scheduled()
  assert.equal(heard().length, 2)
  assert.equal((await pause(false)).status, 200)
  await f.scheduled()
  await f.settled(5)
  assert.equal(heard().length, 3)
  assert.equal((await f.native('proof.erase', { requestId: nadia.requestId })).erased, true)
  assert.equal(await f.storage().prepare('SELECT count(*) AS n FROM studio_agent_notices').first('n'), 0)

  // Off, and with something that is no address: nothing is written, not even what waits.
  for (const AGENT_NOTICE_EMAIL of ['', 'my agent']) {
    const off = await studio(t, { bindings: { ...MAIL, AGENT_NOTICE_EMAIL } })
    const omar = await off.customer('omar')
    await off.scheduled()
    await off.settled(0)
    assert.equal(await off.storage().prepare('SELECT count(*) AS n FROM studio_agent_notices').first('n'), 0)
    assert.match((await off.tool('proof.request.status', { requestId: omar.requestId })).agentMail, /^Muslin does not write to you/)
  }
})

test('the status of any request names the newest answers to all of them', async t => {
  const f = await studio(t)
  const nadia = await f.customer('nadia'), omar = await f.customer('omar', { name: 'Omar Example', text: 'It held through the winter.' })
  const { latestAnswers } = await f.tool('proof.request.status', { requestId: nadia.requestId })
  assert.deepEqual(latestAnswers.map(({ at, ownerMail, ...answer }) => [answer, new Date(at).toISOString() === at && ownerMail.state === 'sent']), [
    [{ requestId: omar.requestId, participant: 'Omar Example', outcome: 'returned' }, true],
    [{ requestId: nadia.requestId, participant: 'Nadia Example', outcome: 'returned' }, true],
  ])
  assert.equal((await f.native('proof.erase', { requestId: omar.requestId })).erased, true)
  assert.deepEqual((await f.tool('proof.request.status', { requestId: nadia.requestId })).latestAnswers.map(answer => answer.requestId), [nadia.requestId])
})

test('where no mail is set up, agents and the owner\'s screen say so and show what is still open', async t => {
  const f = await studio(t, { bindings: { MAIL_PROVIDER: 'none' } })
  const nadia = await f.customer('nadia')
  const page = await site(f)(await nadia.cut('website')), post = await posted(f)(await nadia.cut('organic'))
  await nadia.withdraw('private_intake')
  await f.settled(0)
  const status = await f.tool('proof.request.status', { requestId: nadia.requestId })
  assert.match(status.whenWithdrawn, /^No mail is set up/)
  assert.match(status.openWithdrawals[0].ownerMail.why, /^No mail is set up.+Tell the owner yourself\.$/)

  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  const tab = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  // The built files and the Worker both answer at the synthetic origin.
  await tab.route('**/*', async route => {
    const asked = route.request(), url = new URL(asked.url()), path = join('dist/client', url.pathname)
    if (url.origin !== origin) return route.abort()
    if (extname(path) && existsSync(path)) return route.fulfill({ path })
    const response = await f.request(url.pathname + url.search, { method: asked.method(), raw: asked.postDataBuffer() ?? undefined, headers: { Cookie: f.cookie } })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
  })
  const open = tab.locator('#withdrawn')
  for (const view of ['cuts', 'stories', 'all']) {
    await tab.goto(`${origin}/app?view=${view}`)
    await open.getByRole('heading', { name: 'Nadia Example withdrew their permission' }).waitFor()
    assert.match(await open.innerText(), /No mail is set up in this Muslin[\s\S]*Everything they gave you|Everything they gave you[\s\S]*No mail is set up in this Muslin/)
  }
  if (process.env.WITHDRAWAL_SHOT) await tab.screenshot({ path: process.env.WITHDRAWAL_SHOT, fullPage: true })
  assert.match(await open.innerText(), /Bluesky[\s\S]*Still up until Social desk takes it down/)
  await open.getByRole('button', { name: 'The code is out' }).click()
  await tab.getByRole('button', { name: 'It is out' }).click()
  await open.getByText('Customer page').waitFor({ state: 'detached' })
  assert.deepEqual((await f.daily())[0].left.map(item => item.placementId), [post.id])
  await f.tool('placement.reconcile', { placementId: post.id, custodianReceipt: 'Deleted' })
  await tab.reload()
  await tab.getByRole('heading', { name: 'Where it went', exact: true }).waitFor()
  assert.equal(await open.locator('*').count(), 0)
  assert.equal((await f.request(page.url)).status, 410)

  // Her request shows what she once allowed as ended, never as if it still stood.
  await tab.goto(`${origin}/app?view=stories`)
  await tab.getByRole('button', { name: 'Inspect request' }).click()
  await tab.getByRole('heading', { name: 'Nadia Example · everything taken back' }).waitFor()
  const request = await tab.locator('dialog[open]').innerText()
  for (const channel of ['website', 'organic']) assert.ok(request.includes(`No longer allowed: You may use this on ${channel}.`), request)
  assert.ok(request.includes('Took back: everything'))
})

test('a person who opens a closed link reads a sentence, also once the customer was erased', async t => {
  const f = await studio(t)
  const nadia = await f.customer('nadia')
  const page = await site(f)(await nadia.cut('website'))
  const post = await f.tool('placement.record', { cutId: await nadia.cut('organic'), destination: 'Bluesky', controller: 'Social desk',
    url: 'https://bsky.app/profile/tidewater/post/abc', href: 'https://tidewater.com/planner' })
  await nadia.withdraw('private_intake')
  const read = async (path, words) => {
    const answer = await f.request(path, { redirect: 'manual', headers: { Accept: 'text/html' } })
    assert.equal(answer.status, 410)
    assert.match(await answer.text(), words)
  }
  const both = async () => {
    await read(page.url, /This link is closed.*What was here has been taken down, or is not open to everyone/)
    await read(post.visitUrl, /This link is closed.*The picture you pressed has been taken down, or is not open to everyone/)
  }
  await both()
  // Her picture and words go at once. The post stays recorded until somebody says that it is down.
  assert.equal((await f.native('proof.erase', { requestId: nadia.requestId })).erased, false)
  await both()
  // A page that shows the picture gets no page in its place.
  assert.equal((await (await f.request(page.url)).json()).error, 'Unavailable')
})

/** Places that came along from another tool, brought in by an agent. `places` gives each its state, as somebody saw it that day. */
async function mover(f) {
  const auth = await f.authorize('mover', 'studio:transfer')
  return async (...records) => {
    const at = new Date(f.now()).toISOString()
    const { result } = await f.invoke('import.apply', { product: 'senja', sourceSet: 'wall', asOf: at, items: records.map(([sourceId, email, places]) => ({
      sourceId, text: 'It paid for itself.', contributor: { name: sourceId, ...email && { email } },
      uses: Object.entries(places).map(([destination, observedState]) => ({ id: destination.toLowerCase().replaceAll(' ', '-'), destination, observedState, observedAt: at })) })) }, auth, 'batch-' + at)
    assert.ok(result.structuredContent?.receipts.every(({ status }) => ['applied', 'reconciled'].includes(status)), JSON.stringify(result))
  }
}
const timed = async t => {
  const f = await clocked(t, { MAIL_PROVIDER: 'none' })
  let days = 0
  const open = async (auth, input = {}) => (await f.tool('placement.find', input, auth)).openWithdrawals
  return { ...f, now: () => Date.now() + days * 86_400_000, on: ahead => f.on(days = ahead), open }
}

test('a withdrawal stays open after the last native copy is down while a place from an older tool is not', async t => {
  const f = await timed(t), move = await mover(f)
  const dana = await f.customer('dana', { website: null }), page = await f.share(await dana.make('website'))
  const omar = await f.customer('omar', { website: null }), other = await f.share(await omar.make('website'))
  await move(['dana', 'Dana@customer.example', { 'Old shop wall': 'live', 'Old leaflet': 'unknown', 'Old fair': 'expired' }], ['someone', 'someone@customer.example', { 'Old poster': 'live' }], ['nobody', undefined, { 'Old banner': 'live' }])
  await dana.withdraw('private_intake')
  await omar.withdraw('private_intake')
  const library = await f.authorize('library', 'studio:read'), rights = await f.authorize('rights', 'studio:read studio:evidence:rights')
  const places = found => found?.map(({ requestId, left, movedIn, takenDown }) => [requestId, left.map(use => use.placementId), movedIn?.places.toSorted(), takenDown])
  // Whoever may not read withdrawals hears of them only while a copy of Muslin's own is to come down.
  assert.equal((await f.open(library)).length, 2)

  await f.tool('placement.remove', { placementId: page.id })
  await f.tool('placement.remove', { placementId: other.id })
  const waits = [[dana.requestId, [], ['Old leaflet', 'Old shop wall'], 1]]
  assert.deepEqual(places(await f.open()), waits)
  assert.deepEqual(places(await f.open(rights)), waits)
  assert.equal(await f.open(library), undefined)
  // The list by horizon still names no request.
  assert.deepEqual((await f.open(undefined, { horizon: new Date(f.now() + 86_400_000).toISOString() })).map(row => ['requestId' in row, row.movedIn.places.length]), [[false, 2]])
  assert.deepEqual(places((await f.tool('proof.request.status', { requestId: dana.requestId })).openWithdrawals), waits)
  // Muslin does not say that anything is live there. Somebody has to look.
  assert.ok((await f.open())[0].movedIn.next)

  await f.start()
  assert.deepEqual(places(await f.open()), waits)
  await f.on(8)
  assert.deepEqual(places(await f.open()), waits)

  // One place after the other is noted as down, and the last one ends it, also over a restart.
  const again = await mover(f)
  await again(['dana', 'Dana@customer.example', { 'Old shop wall': 'removed' }])
  assert.deepEqual(places(await f.open()), [[dana.requestId, [], ['Old leaflet'], 1]])
  await again(['dana', 'Dana@customer.example', { 'Old leaflet': 'removed' }])
  assert.equal(await f.open(), undefined)
  await f.start()
  assert.equal(await f.open(), undefined)
})

test('a withdrawal that only a place from an older tool shows outlasts the week, for nobody but its own reader', async t => {
  const f = await timed(t), move = await mover(f)
  const [dana, settled, gone, none] = [await f.customer('dana', { website: null }), await f.customer('settled', { website: null }), await f.customer('gone', { website: null }), await f.customer('none', { website: null })]
  // A colleague asked this one, so the owner's agent does not read it.
  await f.storage().prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('bram','bram@example.test','Bram','admin','active',2)").run()
  const cookie = await f.sessionFor('bram')
  const bram = async (action, body) => (await f.request('/api/studio/' + action, { headers: { Cookie: cookie }, body })).json()
  const { requestId, linkId } = await bram('proof.request.prepare', { key: 'theirs', participant: { name: NAME, contact: 'theirs@customer.example' }, prompts: ['What changed?'], recordingTerms: 'Private until you choose a use.', choices: [] })
  const link = new URL((await bram('proof.request.packet', { requestId, linkId })).packet.url)
  for (const [path, body] of [['answer', { outcome: 'returned', recordingAccepted: true, choices: [], text: 'It helps.' }], ['withdraw', { key: 'stop', choice: 'private_intake', type: 'withdraw' }]])
    assert.equal((await f.request(link.pathname + '/' + path, { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, body: { name: NAME, ...body } })).status, 200)

  await move(...['dana', 'settled', 'gone', 'theirs'].map(key => [key, key + '@customer.example', { ['Old wall of ' + key]: 'live' }]), ['nobody', undefined, { 'Old banner': 'live' }])
  for (const customer of [dana, settled, gone, none]) await customer.withdraw('private_intake')
  const read = async auth => (await f.open(auth))?.map(row => [row.requestId, row.movedIn?.places]).sort()
  const sorted = (...rows) => rows.sort()
  assert.deepEqual(await read(), sorted([dana.requestId, ['Old wall of dana']], [settled.requestId, ['Old wall of settled']], [gone.requestId, ['Old wall of gone']], [none.requestId, undefined]))

  await f.on(1)
  await (await mover(f))(['settled', 'settled@customer.example', { 'Old wall of settled': 'removed' }])
  // In the first week it is still news. It names no place any more.
  assert.deepEqual((await read()).find(([id]) => id === settled.requestId), [settled.requestId, undefined])
  await f.on(8)
  assert.deepEqual(await read(), sorted([dana.requestId, ['Old wall of dana']], [gone.requestId, ['Old wall of gone']]))
  assert.equal((await f.native('proof.erase', { requestId: gone.requestId })).erased, true)
  assert.deepEqual(await read(), [[dana.requestId, ['Old wall of dana']]])
  assert.equal(await read(await f.authorize('library', 'studio:read')), undefined)
  // The studio's own screen shows every colleague's, as it does for copies made here.
  const { withdrawals } = await f.native('studio', {})
  assert.deepEqual(withdrawals.open.map(row => row.requestId).sort(), [dana.requestId, requestId].sort())

  await f.start()
  assert.deepEqual(await read(), [[dana.requestId, ['Old wall of dana']]])
  await (await mover(f))(['dana', 'dana@customer.example', { 'Old wall of dana': 'removed' }])
  assert.equal(await read(), undefined)
})
