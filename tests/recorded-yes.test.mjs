import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { extname, join } from 'node:path'
import test from 'node:test'
import { chromium } from '@playwright/test'
import { refusals } from '../src/studio/no-elsewhere.ts'
import { heldPolicy } from './agent-crypto.mjs'
import { pages } from './studio-page.mjs'
import { fixture, origin } from './studio-worker.mjs'

// Run after pnpm run build. A yes that came by mail carries a card through the agent door of the emitted Worker.
const NAME = 'Nadia Example', WORDS = 'Friday planning takes ten minutes now.'
const use = { channel: 'website', publisher: origin, purpose: 'Launch', audience: 'Public', territory: 'Worldwide' }
const scope = { ...use, edits: ['verbatim', 'technical'], attribution: 'Nadia E., Example Bakery' }
const day = 86_400_000

async function studio(t) {
  const f = await fixture(t, ['studio:proof', 'studio:evidence:status', 'studio:evidence:response', 'studio:evidence:rights', 'studio:evidence:source', 'studio:evidence:grant', 'studio:transfer'])
  await f.upgradeSchema()
  const versions = new Map()
  const prepare = (key, channels = ['website', 'organic']) => f.tool('proof.request.prepare', { key, participant: { name: NAME, contact: key + '@customer.example' }, prompts: ['What changed?'],
    recordingTerms: 'Private until you choose a use.', choices: channels.map(channel => ({ id: channel, language: `You may use this on ${channel}.`, scope: { ...scope, attribution: NAME, channel } })) })
  const mailed = (requestId, key, more = {}) => f.tool('proof.source.attach', { requestId, key, kind: 'business_evidence', text: WORDS, speaker: NAME, sourceRef: 'Mail 41', custodian: 'Owner',
    capturedAt: '2026-12-09T09:00:00.000Z', identityEvidence: 'Sent from the address on the order', ...more })
  const terms = (requestId, sourceId, more = {}) => ({ requestId, subject: { kind: 'source', id: sourceId }, key: 'record-' + (versions.get(sourceId) ?? 0) + sourceId.slice(0, 8), expectedVersion: versions.get(sourceId) ?? 0, outcome: 'granted',
    authority: { holder: NAME, capacity: 'Wrote it', evidence: 'Mail of 9 December' }, language: 'Sure, put it on your website.', scope, ...more })
  const record = async (requestId, sourceId, more, by = 'tool') => {
    const saved = await f[by]('rights.record_evidence', terms(requestId, sourceId, more))
    versions.set(sourceId, saved.version)
    return saved
  }
  const brief = await f.tool('brief.save', { brand: 'Tidewater', product: 'Planner', colour: '#14342b', hook: 'Every crew covered', cta: 'See the planner', audience: use.audience, channel: 'website', purpose: use.purpose, claimEvidence: 'Planner page' })
  const card = (assetId, more = {}) => f.tool('variant.make', { assetId, briefId: brief.id, ...use, format: 'contribution', cardFormat: 'square', ...more })
  const show = async (assetId, more) => f.tool('placement.publish', { cutId: (await card(assetId, more)).id, destination: 'Home page', controller: 'Web desk' })
  const open = async page => (await f.request(page.url)).status
  const customer = async (request, path, body) => {
    const link = new URL((await f.native('proof.request.packet', { requestId: request.requestId, linkId: request.linkId })).packet.url)
    const response = await f.request(link.pathname + '/' + path, { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, ...path !== 'view' && { body: { name: NAME, ...body } } })
    assert.ok(response.ok, path + ' ' + response.status)
    return response.json()
  }
  const refusal = async (action, input, pattern) => assert.match(JSON.stringify(await f.tool(action, input, f.token, 'studio_refused')), pattern)
  return { ...f, prepare, mailed, terms, record, card, show, open, customer, refusal }
}

test('a yes given by mail carries a card for exactly what it states once a person stands behind it', async t => {
  const f = await studio(t)
  const { requestId } = await f.prepare('mail')
  // Words without the evidence never become a card, and one refusal names all that is missing.
  const bare = await f.mailed(requestId, 'bare', { speaker: 'Somebody', identityEvidence: undefined, capturedAt: undefined })
  await f.refusal('asset.ingest', { requestId, sourceId: bare.sourceId }, /Source date is missing[\s\S]+speaker must be[\s\S]+identityEvidence is missing/)
  const { sourceId } = await f.mailed(requestId, 'mail')
  await f.refusal('asset.ingest', { requestId, sourceId }, /No yes is recorded/)
  await f.record(requestId, sourceId, { authority: { holder: 'Her colleague', capacity: 'Friend', evidence: 'Said so' } })
  await f.refusal('asset.ingest', { requestId, sourceId }, /not from the person who said the words/)

  // The policy of this studio lets agents act freely. What an agent wrote down still opens nothing by itself.
  const saved = await f.record(requestId, sourceId)
  assert.equal(saved.confirmed, false)
  assert.ok(saved.next.includes(`${origin}/app?view=stories&request=${requestId} and press This is their yes`), saved.next)
  await f.refusal('asset.ingest', { requestId, sourceId }, /waits for a person/)
  // The owner sees in the list who waits for them, and the address opens that one.
  const listed = async () => (await f.native('studio', {})).requests.map(({ name, state, writtenYes }) => ({ name, state, writtenYes }))
  assert.deepEqual(await listed(), [{ name: NAME, state: 'prepared', writtenYes: 'waits' }])
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  const tab = await browser.newPage()
  await tab.route('**/*', async route => {
    const asked = route.request(), url = new URL(asked.url()), path = join('dist/client', url.pathname)
    if (url.origin !== origin) return route.abort()
    if (extname(path) && existsSync(path)) return route.fulfill({ path })
    const response = await f.request(url.pathname + url.search, { method: asked.method(), raw: asked.postDataBuffer() ?? undefined, headers: { Cookie: f.cookie } })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
  })
  await tab.goto(`${origin}/app?view=stories&request=${requestId}`)
  await tab.getByRole('button', { name: 'This is their yes' }).waitFor()
  assert.match(await tab.locator('#stories').innerText(), /A yes waits for you to read it/)
  // Read first, then press. The list behind it follows at once, and nothing is asked twice.
  const { records } = await f.native('rights.recorded', { requestId })
  const waiting = records.find(row => row.recordId === saved.id)
  assert.deepEqual([waiting.words, waiting.language, waiting.authority.evidence, waiting.scope.attribution, waiting.confirmed],
    [WORDS, 'Sure, put it on your website.', 'Mail of 9 December', scope.attribution, false])
  await tab.getByText(`Nothing goes online by itself, and ${NAME} gets no mail`).waitFor()
  await tab.getByRole('button', { name: 'This is their yes' }).click()
  await tab.getByText('You confirmed this yes. Nothing is online yet.').waitFor()
  await tab.locator('#stories').getByText('You confirmed their yes').waitFor()
  // A no by mail stands in the list as their answer, also to a request that was opened.
  const other = await f.prepare('letter-no'), { sourceId: refusal } = await f.mailed(other.requestId, 'refusal', { text: 'No, thank you.' })
  await f.customer(other, 'view')
  await f.record(other.requestId, refusal, { outcome: 'declined', language: 'No, thank you.' })
  assert.equal((await listed()).find(row => row.state === 'opened').writtenYes, 'no')
  // An agent reads the same beside the state, before it sends a reminder.
  for (const [id, answer] of [[requestId, 'confirmed'], [other.requestId, 'no']])
    assert.equal((await f.tool('proof.request.status', { requestId: id })).writtenAnswer, answer)
  await tab.goto(`${origin}/app?view=stories&request=${other.requestId}`)
  await tab.locator('#stories').getByText('Said no in a mail or a call').waitFor()
  // A yes kept without words is read and confirmed too. The studio then promises no card.
  const picture = await f.prepare('picture'), kept = await f.mailed(picture.requestId, 'picture', { text: undefined, sourceRef: 'Mail of 9 December, with the picture' })
  await f.record(picture.requestId, kept.sourceId)
  await tab.goto(`${origin}/app?view=stories&request=${picture.requestId}`)
  await tab.getByText('no card can show anything from it').waitFor()
  await tab.getByRole('button', { name: 'This is their yes' }).click()
  await tab.getByText('You confirmed this yes. Nothing is online yet.').waitFor()
  assert.deepEqual(await tab.locator('dialog').getByRole('button', { name: /^(Prepare a card|Make a quote card)/ }).allInnerTexts(), [])
  assert.equal((await f.native('proof.erase', { requestId: picture.requestId })).erased, true)
  await browser.close()

  const asset = await f.tool('asset.ingest', { requestId, sourceId })
  for (const more of [{ channel: 'organic' }, { purpose: 'Another' }, { audience: 'Investors' }])
    await f.refusal('variant.make', { ...{ assetId: asset.id, ...use, format: 'contribution' }, ...more }, /does not cover/)
  const card = await f.card(asset.id)
  assert.equal(card.disclosure, scope.attribution)
  const page = await f.show(asset.id)
  assert.equal(await f.open(page), 200)

  // Taken back by mail: this card closes like any other, and saying yes again needs a new yes from a person.
  const [grant] = (await f.tool('grant.find', { assetId: asset.id })).items
  assert.equal(grant.terms, 'Sure, put it on your website.')
  const { affected } = await f.tool('rights.record_withdrawal', { grantId: grant.id, channel: 'website', reason: 'Mail of 20 December' })
  assert.deepEqual(affected.map(use => use.id), [page.id])
  assert.equal(await f.open(page), 410)
  await f.record(requestId, sourceId)
  await f.tool('variant.make', { assetId: asset.id, ...use, format: 'contribution' }, f.token, 'studio_refused')
  await f.record(requestId, sourceId, { language: 'Fine, use it again.' }, 'native')
  assert.equal(await f.open(await f.show(asset.id)), 200)
  assert.equal(await f.open(page), 410)

  assert.equal((await f.native('proof.erase', { requestId })).erased, true)
  assert.equal((await f.storage().prepare('SELECT count(*) AS n FROM proof_grant_confirmations').first()).n, 0)
})

test('what the customer does on their page ends a mailed yes from before, and only that', async t => {
  const f = await studio(t)
  const request = await f.prepare('page', ['website', 'organic']), { requestId } = request
  const { receiptId } = await f.customer(request, 'answer', { outcome: 'returned', recordingAccepted: true, choices: ['website'], text: WORDS })
  const { sourceId } = await f.tool('proof.source.attach', { requestId, key: 'page', receiptId })
  const asset = await f.tool('asset.ingest', { requestId, sourceId, receiptId })
  await f.refusal('asset.ingest', { requestId, sourceId }, /Send its receiptId/)
  const website = await f.show(asset.id)
  // They did not tick this one on the page and wrote later that it is fine.
  await f.tool('variant.make', { assetId: asset.id, ...use, channel: 'organic', format: 'contribution' }, f.token, 'studio_refused')
  await f.record(requestId, sourceId, { language: 'Posts are fine too.', scope: { ...scope, channel: 'organic' } }, 'native')
  const post = await f.show(asset.id, { channel: 'organic' })
  assert.deepEqual([await f.open(website), await f.open(post)], [200, 200])
  // The same use twice: on the page and by mail. Taking it back once ends both.
  await f.record(requestId, sourceId, { language: 'And the website, as I said.', scope: { ...scope, attribution: NAME, endsAt: new Date(Date.now() + 90 * day).toISOString() } }, 'native')
  assert.equal(await f.open(website), 200)
  await f.customer(request, 'withdraw', { key: 'stop', choice: 'website', type: 'withdraw' })
  assert.deepEqual([await f.open(website), await f.open(post)], [410, 200])
  await f.tool('variant.make', { assetId: asset.id, ...use, format: 'contribution' }, f.token, 'studio_refused')
  await f.customer(request, 'withdraw', { key: 'all', choice: 'private_intake', type: 'withdraw' })
  assert.equal(await f.open(post), 410)
  await f.record(requestId, sourceId, { scope: { ...scope, channel: 'organic' } }, 'native')
  await f.tool('variant.make', { assetId: asset.id, ...use, channel: 'organic', format: 'contribution' }, f.token, 'studio_refused')
})

test('no yes by mail stands against a no that is later or has no date, wherever the no was given', async t => {
  const f = await studio(t)
  // Said yes by mail on 9 December and the owner confirmed it. Each no below ends that yes, and only for this person.
  const yes = async (key, more) => {
    const request = await f.prepare(key), { requestId } = request, { sourceId } = await f.mailed(requestId, key, more)
    await f.record(requestId, sourceId, {}, 'native')
    const asset = await f.tool('asset.ingest', { requestId, sourceId }), page = await f.show(asset.id)
    assert.equal(await f.open(page), 200)
    return { ...request, sourceId, asset, page }
  }
  const others = await yes('others')

  // In an export of another product, under the address this person was asked at. A no from before their yes changes nothing.
  const imported = async (key, item) => {
    const { receipts } = await f.tool('import.apply', { product: 'senja', sourceSet: 'wall', asOf: '2026-12-01T00:00:00Z',
      items: [{ sourceId: key, text: 'Older words of ' + key, contributor: { name: NAME, email: key.toUpperCase() + '@customer.example' }, ...item }] })
    assert.equal(receipts[0].status, 'applied', JSON.stringify(receipts))
  }
  const said = (decision, version, recordedAt) => ({ permissions: [{ sourceId: 'mail', version, action: 'publication', decision, ...recordedAt && { recordedAt } }] })
  const export_ = await yes('export')
  await imported('export', said('declined', 1, '2026-12-08T09:00:00Z'))
  assert.equal(await f.open(export_.page), 200)
  await imported('export', said('withdrawn', 2, '2026-12-10T09:00:00Z'))
  assert.equal(await f.open(export_.page), 410)
  await imported('export', said('allowed', 3, '2026-12-11T09:00:00Z'))
  assert.equal(await f.open(export_.page), 200)
  for (const [key, date, status] of [['before', '2026-12-08', 200], ['same-day', '2026-12-09', 410], ['month', '2026-12', 410], ['order', '3/4/2026', 410], ['undated', undefined, 410]]) {
    const { page } = await yes(key)
    await imported(key, { legacyConsent: { choice: 'No', ...date && { date } } })
    assert.equal(await f.open(page), status, key)
  }

  // On the page of another request to the same address.
  const twice = await yes('twice'), again_ = await f.tool('proof.request.prepare', { key: 'second', participant: { name: NAME, contact: 'Twice@customer.example' }, prompts: ['And now?'], recordingTerms: 'Private until you choose.', choices: [] })
  await f.customer(again_, 'answer', { outcome: 'declined' })
  assert.equal(await f.open(twice.page), 410)

  // On another record of the same request: a letter about other words of theirs.
  const letter = await yes('letter'), { sourceId: more } = await f.mailed(letter.requestId, 'more')
  await f.record(letter.requestId, more, { outcome: 'declined', language: 'Please stop using my words on your website.' })
  assert.equal(await f.open(letter.page), 410)
  // Writing the same mail down once more is no newer yes.
  await f.record(letter.requestId, letter.sourceId, {}, 'native')
  assert.equal(await f.open(letter.page), 410)

  // On their page, between the day of the mail and the day somebody wrote it down.
  const page = await f.prepare('between')
  await f.customer(page, 'answer', { outcome: 'returned', recordingAccepted: true, choices: ['website'], text: 'Another answer.' })
  await f.customer(page, 'withdraw', { key: 'stop', choice: 'website', type: 'withdraw' })
  const { sourceId } = await f.mailed(page.requestId, 'between')
  assert.equal((await f.record(page.requestId, sourceId, {}, 'native')).refusedSince, true)
  const asset = await f.tool('asset.ingest', { requestId: page.requestId, sourceId })
  await f.tool('variant.make', { assetId: asset.id, ...use, format: 'contribution' }, f.token, 'studio_refused')
  assert.equal((await f.native('studio', {})).requests.find(row => row.id === page.requestId).writtenYes, 'ended')
  // Their mail from after that is a yes of its own.
  const { sourceId: again } = await f.mailed(page.requestId, 'again', { capturedAt: new Date().toISOString(), text: 'You can use this again.' })
  assert.equal((await f.record(page.requestId, again, {}, 'native')).refusedSince, undefined)
  assert.equal(await f.open(await f.show((await f.tool('asset.ingest', { requestId: page.requestId, sourceId: again })).id)), 200)
  assert.equal(await f.open(others.page), 200)
  // The records that hold a no are found without reading the others.
  const plan = (await f.storage().prepare(`EXPLAIN QUERY PLAN SELECT body FROM studio_import WHERE ${refusals}`).all()).results
  assert.match(JSON.stringify(plan), /USING INDEX studio_import_refusals/)
})

/** A customer said yes to the website on their page, and it is up. */
async function shown(f, key, channels = ['website']) {
  const request = await f.prepare(key), { requestId } = request
  const { receiptId } = await f.customer(request, 'answer', { outcome: 'returned', recordingAccepted: true, choices: channels, text: WORDS })
  const { sourceId } = await f.tool('proof.source.attach', { requestId, key: 'page', receiptId })
  const asset = await f.tool('asset.ingest', { requestId, sourceId, receiptId }), page = await f.show(asset.id)
  assert.equal(await f.open(page), 200)
  return { request, requestId, receiptId, sourceId, asset, page, view: () => f.customer(request, 'view') }
}

test('a use taken back in a mail is over on the page, in every check and in the list, and an old mail is told apart', async t => {
  const f = await studio(t), { requestId, sourceId, asset, page, view } = await shown(f, 'back')
  const written = async () => (await f.native('studio', {})).requests.find(row => row.id === requestId).writtenYes
  const checked = () => f.tool('rights.check', { requestId, subjects: [{ kind: 'source', id: sourceId }], use })
  await f.record(requestId, sourceId, { scope: { ...scope, channel: 'organic' } }, 'native')
  assert.deepEqual([(await view()).allowed, (await view()).allowedByLetter.map(item => item.scope.channel), (await checked()).eligible], [['website'], ['organic'], true])

  const { items } = await f.tool('grant.find', { assetId: asset.id })
  for (const { id, channels: [channel] } of items) await f.tool('rights.record_withdrawal', { grantId: id, channel, reason: 'Mail of 20 December' })
  assert.equal(await f.open(page), 410)
  assert.deepEqual([(await view()).allowed, (await view()).allowedByLetter, (await checked()).eligible, await written()], [[], [], false, 'ended'])
  assert.equal((await f.tool('proof.response.read', { requestId })).endedUses, 'all')

  // The mail from before, written down once more. Only a person can tell whether it is the old one, so they are told.
  const again = await f.record(requestId, sourceId, { scope: { ...scope, channel: 'organic' } })
  assert.match(again.takenBack, /took this use back on 20\d\d-[\s\S]+Only a yes from after that counts/)
  assert.equal(await written(), 'waits')
  const { records } = await f.native('rights.recorded', { requestId })
  assert.deepEqual(records.map(record => [record.withdrawnAt.length, record.refusedSince]), [[1, true], [1, false]])
  assert.equal((await checked()).eligible, false)
  await f.native('rights.confirm_evidence', { requestId, recordId: again.id })
  assert.deepEqual([await written(), (await view()).allowedByLetter.length], ['confirmed', 1])
})

test('a no in a letter about nothing else ends the yes from the page, and a later yes opens it again', async t => {
  const f = await studio(t), { requestId, page, view, sourceId } = await shown(f, 'letter')
  const { sourceId: letter } = await f.mailed(requestId, 'letter', { text: 'Please take my words off your website.' })
  await f.record(requestId, letter, { outcome: 'declined', language: 'Please take my words off your website.', scope: { ...scope, channel: 'organic' } })
  assert.deepEqual([await f.open(page), (await view()).allowed, (await f.tool('proof.response.read', { requestId })).stillAllowed], [200, ['website'], ['website']])
  await f.record(requestId, letter, { outcome: 'declined', language: 'Please take my words off your website.' })
  assert.deepEqual([await f.open(page), (await view()).allowed], [410, []])
  // Stories offers no card or text for it any more, so the answer says what still stands.
  assert.deepEqual((({ endedUses, stillAllowed }) => [endedUses, stillAllowed])(await f.tool('proof.response.read', { requestId })), ['all', []])
  // Somebody else's yes in the same letter is not theirs.
  await f.record(requestId, letter, { authority: { holder: 'Bo Example', capacity: 'Photographer', evidence: 'The same mail' } }, 'native')
  assert.equal(await f.open(page), 410)

  // Their own later yes counts as they gave it, with its end. It does not bring back the yes from before.
  const endsAt = new Date(Date.now() + 5 * day).toISOString()
  await f.record(requestId, letter, { language: 'You can show them again this week.', scope: { ...scope, attribution: NAME, endsAt } }, 'native')
  const again = await f.show((await f.tool('asset.ingest', { requestId, sourceId: letter })).id)
  const { allowed, allowedByLetter } = await view()
  assert.deepEqual([await f.open(page), await f.open(again), allowed, allowedByLetter.map(use => use.scope?.endsAt ?? use.endsAt)], [410, 200, [], [endsAt]])

  // The day of their page says nothing about a mail written down beside it, so whoever writes it down reads when they said no.
  const beside = await f.record(requestId, sourceId, { language: 'Sure, use it.' }, 'native')
  assert.match(beside.takenBack, /Only a yes from after that counts/)
})

test('a no to one exact piece ends the cards of that piece and leaves the rest', async t => {
  const f = await studio(t), { requestId, page, view, sourceId } = await shown(f, 'piece')
  const checked = async (id, revision) => (await f.tool('rights.check', { requestId, subjects: [{ kind: 'source', id }], use, ...revision && { revision } })).eligible
  const written = async () => (await f.native('studio', {})).requests.find(row => row.id === requestId).writtenYes
  const { id, version } = await f.native('proof.story.edit', { requestId, sourceId, kind: 'quote', ranges: [{ start: 0, end: WORDS.length }] }), revision = { id, version }
  assert.equal(await checked(sourceId, revision), true)
  const { sourceId: letter } = await f.mailed(requestId, 'not-that', { text: 'Not that part, please.' })
  await f.record(requestId, letter, { outcome: 'declined', language: 'Not that part, please.', revision })
  assert.deepEqual([await checked(sourceId, revision), await checked(sourceId), await f.open(page), (await view()).allowed], [false, true, 200, ['website']])

  // The same for a yes that came by mail: a no to a part of it leaves the whole.
  const { sourceId: mail } = await f.mailed(requestId, 'whole', { text: 'It saves us an hour every day.' })
  await f.record(requestId, mail, {}, 'native')
  const part = await f.native('proof.story.edit', { requestId, sourceId: mail, kind: 'quote', ranges: [{ start: 0, end: 'It saves us an hour every day.'.length }] }), card = await f.show((await f.tool('asset.ingest', { requestId, sourceId: mail })).id)
  const exact = { id: part.id, version: part.version }
  const same = async () => [await f.open(card), await checked(mail), await checked(mail, exact), await written()]
  assert.deepEqual(await same(), [200, true, true, 'confirmed'])
  await f.record(requestId, letter, { outcome: 'declined', language: 'Nor that one.', revision: exact })
  assert.deepEqual(await same(), [200, true, false, 'confirmed'])
  // Whoever writes down a yes to that piece from the older mail reads that it no longer counts.
  assert.equal((await f.record(requestId, mail, { revision: exact })).refusedSince, true)
  await f.record(requestId, mail, { outcome: 'declined', language: 'Not that part.', revision: exact })
  assert.deepEqual(await same(), [200, true, false, 'confirmed'])
})

test('a customer who sent a piece back and then confirmed it with its terms allows it again', async t => {
  const f = await studio(t), { requestId, sourceId } = await shown(f, 'sent-back')
  const { id, version } = await f.native('proof.story.edit', { requestId, sourceId, kind: 'quote', ranges: [{ start: 0, end: WORDS.length }] })
  const checked = async () => (await f.tool('rights.check', { requestId, subjects: [{ kind: 'source', id: sourceId }], use, revision: { id, version } })).eligible
  const review = async (key, answer) => f.customer({ requestId, ...await f.native('rights.request', { requestId, key, revisionId: id, version,
    choices: [{ id: 'website', language: 'You may use this on website.', scope: { ...scope, attribution: NAME } }] }) }, 'answer', answer)
  assert.equal(await checked(), true)
  await review('first', { outcome: 'declined', choices: [] })
  assert.equal(await checked(), false)
  await review('second', { outcome: 'confirmed', choices: ['website'] })
  assert.equal(await checked(), true)
})

test('a use taken back once is over for every yes from before, and only a later yes opens it', async t => {
  const f = await studio(t), { requestId, page, view, sourceId } = await shown(f, 'every')
  const checked = async sourceId =>(await f.tool('rights.check', { requestId, subjects: [{ kind: 'source', id: sourceId }], use })).eligible
  const kept = async (key, more) => {
    const { sourceId } = await f.mailed(requestId, key, more), saved = await f.record(requestId, sourceId, {}, 'native')
    return { sourceId, saved, asset: await f.tool('asset.ingest', { requestId, sourceId }) }
  }
  // Words that are here already are not kept twice, and the answer names where they are.
  const { sourceId: twin } = await f.mailed(requestId, 'twin')
  await f.record(requestId, twin, {}, 'native')
  await f.refusal('asset.ingest', { requestId, sourceId: twin }, new RegExp('already holds exactly these words with sourceId ' + sourceId))
  const mail = await kept('mail', { text: 'It saves us an hour.' }), second = await f.show(mail.asset.id)
  const [grant] = (await f.tool('grant.find', { assetId: mail.asset.id })).items
  await f.tool('rights.record_withdrawal', { grantId: grant.id, channel: 'website', reason: 'Mail of 20 December' })
  assert.deepEqual([await f.open(second), await f.open(page), (await view()).allowed, (await view()).allowedByLetter], [410, 410, [], []])

  // Another mail from before that day, only written down now, is no new yes.
  const older = await kept('older', { capturedAt: '2026-12-10T09:00:00.000Z', text: 'Sure, use it.' })
  assert.equal(older.saved.refusedSince, true)
  assert.equal(await checked(older.sourceId), false)
  await f.tool('variant.make', { assetId: older.asset.id, ...use, format: 'contribution' }, f.token, 'studio_refused')
  const newer = await kept('newer', { capturedAt: new Date().toISOString(), text: 'You can use it again.' })
  assert.deepEqual([newer.saved.refusedSince, await checked(newer.sourceId), await f.open(await f.show(newer.asset.id)), await f.open(page)], [undefined, true, 200, 410])
})

test('a no counts although a yes nobody confirmed stands before it, and an earlier end hides no yes', async t => {
  const f = await studio(t), { requestId, page, view, sourceId } = await shown(f, 'mistaken')
  const checked = async () => (await f.tool('rights.check', { requestId, subjects: [{ kind: 'source', id: sourceId }], use })).eligible
  const written = async () => (await f.native('studio', {})).requests.find(row => row.id === requestId).writtenYes
  // An agent wrote the letter down as a yes by mistake, and then as the no that it is.
  const { sourceId: letter } = await f.mailed(requestId, 'letter', { text: 'Please take my words off your website.' })
  await f.record(requestId, letter)
  await f.record(requestId, letter, { outcome: 'declined', language: 'Please take my words off your website.' })
  assert.deepEqual([await f.open(page), (await view()).allowed, await checked()], [410, [], false])

  // Whoever said no gives a new yes. That is no earlier end of the old one, so a person reads it first.
  const until = new Date(Date.now() + 9 * day).toISOString()
  const again = await f.record(requestId, sourceId, { language: 'For another week, then.', scope: { ...scope, attribution: NAME, endsAt: until } })
  assert.equal(await written(), 'waits')
  await f.native('rights.confirm_evidence', { requestId, recordId: again.id })
  assert.deepEqual([await written(), await checked()], ['confirmed', true])
  // An earlier end that an agent writes down counts at once and leaves the confirmed yes in place until that day.
  await f.record(requestId, sourceId, { language: 'Only until Friday.', scope: { ...scope, attribution: NAME, endsAt: new Date(Date.now() + 3 * day).toISOString() } })
  assert.deepEqual([await written(), await checked()], ['confirmed', true])
})

test('taking everything back on the page is final for the request, and the studio asks for a new one', async t => {
  const f = await studio(t), { requestId, request } = await shown(f, 'final')
  await f.customer(request, 'withdraw', { key: 'all', choice: 'private_intake', type: 'withdraw' })
  const { sourceId } = await f.mailed(requestId, 'later', { capturedAt: new Date(Date.now() + 1_000).toISOString() })
  const saved = await f.record(requestId, sourceId, {}, 'native')
  assert.equal(saved.refusedSince, true)
  assert.match(saved.next, /final for it[\s\S]+prepare a new request/)
  const { records: [record] } = await f.native('rights.recorded', { requestId })
  assert.deepEqual([record.final, record.refusedSince], [true, true])
  assert.equal((await f.native('studio', {})).requests.find(row => row.id === requestId).writtenYes, 'ended')
})

test('a customer who declined and then said yes by mail sees that yes on their page and takes everything back there', async t => {
  const f = await studio(t), request = await f.prepare('declined'), { requestId } = request
  await f.customer(request, 'answer', { outcome: 'declined' })
  const { sourceId } = await f.mailed(requestId, 'mail', { capturedAt: new Date().toISOString() })
  const link = new URL((await f.native('proof.request.packet', { requestId, linkId: request.linkId })).packet.url)
  const withdraw = () => f.request(link.pathname + '/withdraw', { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, body: { name: NAME, key: 'all', choice: 'private_intake', type: 'withdraw' } })
  // Before that they gave nothing, so there is nothing to take back.
  assert.equal((await withdraw()).status, 404)
  await f.record(requestId, sourceId, {}, 'native')
  const page = await f.show((await f.tool('asset.ingest', { requestId, sourceId })).id), view = await f.customer(request, 'view')
  assert.deepEqual([view.allowedByLetter.map(item => item.language), view.places.map(place => [place.where, place.state])], [['Sure, put it on your website.'], [['Home page', 'shown']]])

  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  const tab = await browser.newPage()
  await tab.route('**/*', async route => {
    const asked = route.request(), url = new URL(asked.url())
    const response = await f.request(url.pathname, { method: asked.method(), raw: asked.postDataBuffer() ?? undefined, headers: { Authorization: asked.headers().authorization ?? '' } })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
  })
  await tab.goto(link.href)
  await tab.getByRole('button', { name: 'Open private request' }).click()
  await tab.getByRole('heading', { name: /^You also allow, as .+ wrote down from a mail/ }).waitFor()
  await tab.getByText('Can be seen there.').waitFor()
  await tab.getByRole('button', { name: 'Take everything back', exact: true }).click()
  await tab.getByRole('button', { name: 'Yes, take everything back' }).click()
  await tab.getByText('Taken back: everything').waitFor()
  assert.ok(!(await tab.locator('body').innerText()).includes('You also allow'))
  await browser.close()
  assert.equal(await f.open(page), 410)
  assert.deepEqual([(await f.customer(request, 'view')).everythingEnded, (await withdraw()).status], [true, 200])
  const { subjects: [ended] } = await f.native('rights.check', { requestId, use, subjects: [{ kind: 'source', id: sourceId }] })
  assert.deepEqual(ended.issues, ['The participant requested withdrawal of the private intake.'])
})

test('an end date given later keeps the card up until that day and closes it then', async t => {
  const f = await studio(t)
  const request = await f.prepare('dated'), { requestId } = request
  const { receiptId } = await f.customer(request, 'answer', { outcome: 'returned', recordingAccepted: true, choices: ['website', 'organic'], text: WORDS })
  const { sourceId } = await f.tool('proof.source.attach', { requestId, key: 'page', receiptId })
  const asset = await f.tool('asset.ingest', { requestId, sourceId, receiptId }), page = await f.show(asset.id), post = await f.show(asset.id, { channel: 'organic' })
  const granted = { ...scope, attribution: NAME }, soon = new Date(Date.now() + 4_000).toISOString()
  // An agent may shorten a yes by itself. It names the edits in another order and the customer's own words.
  await f.record(requestId, sourceId, { language: 'Until the end of March, please.', scope: { ...granted, edits: ['technical', 'verbatim'], endsAt: new Date(Date.now() + 90 * day).toISOString() } })
  assert.equal(await f.open(page), 200)
  const later = await f.show(asset.id)
  // Their own page names the day as well, and nobody has to read a shorter yes before it counts.
  assert.ok(Math.abs(Date.parse((await f.customer(request, 'view')).dates.website.endsAt) - Date.now() - 90 * day) < 60_000)
  assert.equal((await f.native('studio', {})).requests[0].writtenYes, null)
  assert.ok(Math.abs(Date.parse((await f.tool('grant.find', { assetId: asset.id })).items.find(grant => grant.channels[0] === 'website').endsAt) - Date.now() - 90 * day) < 60_000)
  // Taking the date away again is a yes, so an agent's word is not enough.
  await f.record(requestId, sourceId, { language: 'Only until tonight.', scope: { ...granted, endsAt: soon } })
  await f.record(requestId, sourceId, { language: 'You may use this on website.', scope: granted })
  await new Promise(done => setTimeout(done, Math.max(0, Date.parse(soon) - Date.now()) + 50))
  assert.deepEqual([await f.open(page), await f.open(later), await f.open(post)], [410, 410, 200])
  const { records } = await f.native('rights.recorded', { requestId })
  await f.native('rights.confirm_evidence', { requestId, recordId: records.at(-1).recordId })
  assert.equal(await f.open(page), 200)
  await f.record(requestId, sourceId, { outcome: 'declined', language: 'Please stop.', scope: granted })
  assert.equal(await f.open(page), 410)
})

test('a customer says on their page how to name them, and only that name stands on the card', async t => {
  const f = await studio(t)
  const request = await f.prepare('named'), { requestId, linkId } = request
  const link = new URL((await f.native('proof.request.packet', { requestId, linkId })).packet.url)
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  const tab = await browser.newPage()
  await tab.route('**/*', async route => {
    const asked = route.request(), url = new URL(asked.url())
    const response = await f.request(url.pathname, { method: asked.method(), raw: asked.postDataBuffer() ?? undefined, headers: { Authorization: asked.headers().authorization ?? '' } })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
  })
  await tab.goto(link.href)
  await tab.getByRole('button', { name: 'Open private request' }).click()
  await tab.getByLabel(/^Type your full name/).fill(NAME)
  await tab.getByLabel(/^Write in your own words/).fill(WORDS)
  await tab.getByLabel('I agree to this').check()
  await tab.getByLabel('website', { exact: true }).check()
  await tab.getByLabel(/^Name me as \(optional\).+Leave it empty to be named as Nadia Example/).fill(' Nadia, a baker in Leeds ')
  await tab.getByRole('button', { name: 'Send my contribution' }).click()
  await tab.getByText('Contribution received').waitFor({ timeout: 10_000 })
  assert.match(await tab.locator('#content').innerText(), /Named as\s+Nadia, a baker in Leeds/)

  const { response } = await f.tool('proof.response.read', { requestId })
  assert.deepEqual([response.nameAs, response.choices.map(choice => choice.scope.attribution)], ['Nadia, a baker in Leeds', ['Nadia, a baker in Leeds']])
  const { sourceId } = await f.tool('proof.source.attach', { requestId, key: 'page', receiptId: response.receiptId })
  const asset = await f.tool('asset.ingest', { requestId, sourceId, receiptId: response.receiptId })
  const card = await f.card(asset.id)
  assert.equal(card.disclosure, 'Nadia, a baker in Leeds')
  assert.ok(!JSON.stringify([card.alt, card.hook, card.disclosure]).includes(NAME))
  const page = await f.show(asset.id)
  assert.equal(await f.open(page), 200)
  // The name is part of the yes, so an end date goes with it.
  await f.record(requestId, sourceId, { language: 'Until the summer.', scope: { ...scope, attribution: response.nameAs, endsAt: new Date(Date.now() + 90 * day).toISOString() } })
  assert.equal(await f.open(page), 200)

  // Without a wish the answer holds nothing new, and a name without an answer is refused.
  const plain = await f.prepare('plain')
  const saved = await f.customer(plain, 'answer', { outcome: 'returned', recordingAccepted: true, choices: ['website'], text: WORDS, nameAs: '  ' })
  assert.deepEqual([Object.hasOwn(saved, 'nameAs'), saved.choices[0].scope.attribution], [false, NAME])
  const no = await f.prepare('no')
  await assert.rejects(f.customer(no, 'answer', { outcome: 'declined', nameAs: 'N.' }), /answer 400/)

  // A no asks for nothing but the press.
  await tab.goto(new URL((await f.native('proof.request.packet', { requestId: no.requestId, linkId: no.linkId })).packet.url).href)
  await tab.getByRole('button', { name: 'Open private request' }).click()
  await tab.getByRole('button', { name: 'Decline' }).click()
  await tab.getByRole('heading', { name: 'Declined' }).waitFor({ timeout: 10_000 })
  assert.equal((await f.tool('proof.request.status', { requestId: no.requestId })).state, 'declined')
})

test('a yes to a picture or a logo that an agent wrote down opens nothing until a person has read it', async t => {
  const f = await studio(t), request = await f.prepare('files'), { requestId } = request
  const subject = { kind: 'supporting', id: 'shop-window' }, logo = { kind: 'logo', id: 'bakery-mark' }, studioOf = async () => (await f.native('studio', {})).requests.find(row => row.id === requestId)
  const write = (about, key, expectedVersion, more = {}) => f.tool('rights.record_evidence', { ...f.terms(requestId, about.id, more), subject: about, key, expectedVersion })
  const check = async about => {
    const { subjects } = await f.tool('rights.check', { requestId, use, subjects: [about] })
    const found = subjects.at(-1)
    return found.issues.length ? found.issues : 'allowed'
  }
  const waits = ['A recorded yes waits for a person to read it.']
  const saved = await write(subject, 'window', 0)
  await write(logo, 'mark', 0, { authority: { holder: 'Pat Painter', capacity: 'Drew the logo', evidence: 'Licence of 9 December' }, language: 'Put the mark on your website.' })
  assert.deepEqual([saved.confirmed, await check(subject), await check(logo)], [false, waits, waits])
  assert.match(saved.next, /This is their yes/)
  assert.equal((await studioOf()).fileWaits, true)
  const waiting = (await f.tool('placement.find', { overview: true })).waitsForOwner
  assert.deepEqual(waiting.map(row => [row.requestId, row.about, row.uses.map(({ use, writtenDownOn }) => [use, writtenDownOn])]),
    [[requestId, 'a picture, a logo or another file for this story', Array(2).fill(['website', new Date().toISOString().slice(0, 10)])]])

  const tab = await (await pages(t, f))(`/app?view=stories&request=${requestId}`, { cookie: f.cookie }), dialog = tab.locator('dialog')
  await dialog.getByRole('heading', { name: 'A yes to a picture or another file your agent or a colleague wrote down' }).waitFor()
  assert.match(await dialog.innerText(), /shop-window[\s\S]+Sure, put it on your website\.[\s\S]+Mail of 9 December[\s\S]+This does not count yet/)
  await tab.locator('#stories').getByText('A yes to a picture or another file waits for you to read it').waitFor()
  await dialog.locator('section', { hasText: 'shop-window' }).getByRole('button', { name: 'This is their yes' }).click()
  await dialog.getByText('You confirmed this yes. Nothing is online yet.').waitFor()
  assert.deepEqual([await check(subject), await check(logo)], ['allowed', waits])
  await dialog.locator('section', { hasText: 'bakery-mark' }).getByRole('button', { name: 'This is their yes' }).click()
  await tab.locator('#stories').getByText('A yes to a picture or another file waits for you to read it').waitFor({ state: 'detached' })
  assert.equal(await check(logo), 'allowed')

  // A no counts at once. It ends what the same person allowed and leaves another holder's yes.
  await write(subject, 'window-no', 1, { outcome: 'declined', language: 'Please leave the window out.' })
  assert.notEqual(await check(subject), 'allowed')
  assert.equal(await check(logo), 'allowed')
})

test('an owner who approves the call reads the words and the yes first, and then it counts', async t => {
  const f = await studio(t)
  const request = await f.prepare('asked'), { requestId } = request
  await f.customer(request, 'answer', { outcome: 'returned', recordingAccepted: true, choices: ['website'], text: 'Another answer.' })
  await f.customer(request, 'withdraw', { key: 'stop', choice: 'website', type: 'withdraw' })
  const { sourceId: before } = await f.mailed(requestId, 'before'), { sourceId } = await f.mailed(requestId, 'mail', { capturedAt: new Date().toISOString() })
  const issue = await f.pair(heldPolicy()), auth = await issue('studio:rights studio:proof studio:edit studio:delivery')
  const headers = { Cookie: await f.sessionFor('owner-native') }
  const call = (action, payload, key = action) => f.rpc(auth, 'tools/call', { name: 'muslin.' + action, arguments: { payload, idempotency_key: key } })
  // The mail of 9 December is older than what they took back since, and the owner reads that before they decide.
  const older = (await call('rights.record_evidence', f.terms(requestId, before, { scope: { ...scope, handoffs: ['Partner newsletter/Kim Partner'] } }), 'before')).result._meta['com.runeditrun/error']
  const { approval: { summary: { text } } } = await (await f.request('/agents/api/approvals/' + older.approval.id, { headers })).json()
  assert.match(text, /This yes will not count/)
  assert.match(text, /Who else may get the file: .*Partner newsletter\/Kim Partner/)
  const { approval: { id } } = (await call('rights.record_evidence', f.terms(requestId, sourceId))).result._meta['com.runeditrun/error']
  const { approval } = await (await f.request('/agents/api/approvals/' + id, { headers })).json()
  assert.equal(approval.summary.target.name, NAME)
  for (const part of [WORDS, 'Sure, put it on your website.', 'Mail of 9 December', 'Named as: ' + scope.attribution, 'Until: they take it back', 'took something back on their own page', 'You may use this on website.'])
    assert.ok(approval.summary.text.includes(part), part)
  assert.ok(!approval.summary.text.includes('@customer.example') && !approval.summary.text.includes('will not count'))
  const { revision, summary_sha256 } = approval
  const done = await (await f.request(`/agents/api/approvals/${id}/approve`, { headers, body: { revision, summary_sha256 } })).json()
  assert.equal(done.approval.state, 'executed')
  assert.equal(done.approval.did, 'This is written down and counts. It puts nothing online by itself.')
  // The one who asked is the one who may use it, and the owner reads whose words go out before they do.
  const asset = await f.native('asset.ingest', { requestId, sourceId })
  const cut = await f.native('variant.make', { assetId: asset.id, ...use, format: 'contribution' })
  const publish = (await call('placement.publish', { cutId: cut.id, destination: 'Home page', controller: 'Web desk' })).result._meta['com.runeditrun/error']
  const { approval: { summary } } = await (await f.request('/agents/api/approvals/' + publish.approval.id, { headers })).json()
  for (const line of ['Words of the customer ' + NAME, 'Their yes was not given on their page. It was recorded from: Mail of 9 December'])
    assert.ok(summary.items.includes(line), JSON.stringify(summary.items))
})
