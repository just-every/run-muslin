import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { pages } from './studio-page.mjs'
import { fixture, origin, tellsOfAnswer } from './studio-worker.mjs'

// Run after pnpm run build. The owner and their agent call off requests on the emitted Worker. Only the mail provider is faked.
const DAY = 86_400_000, PHONE = { width: 390, height: 844 }
const MAIL = { MAIL_PROVIDER: 'resend', MAIL_FROM: 'stories@example.test', MAIL_API_KEY: 'synthetic' }
const scope = { publisher: origin, purpose: 'Launch', channel: 'website', audience: 'Public', territory: 'Worldwide', edits: ['verbatim'], attribution: 'Dana Okafor', disclosure: '' }
const shot = async (page, name) => process.env.CANCEL_SHOTS && page.screenshot({ path: join(process.env.CANCEL_SHOTS, name + '.png'), fullPage: true })

async function studio(t, { asks = false } = {}) {
  const mail = [], provider = { status: 200 }
  let ahead = 0, cookie
  const f = await fixture(t, ['studio:proof', 'studio:contact', 'studio:evidence:status', 'studio:evidence:response', 'studio:evidence:source'], undefined, {
    bindings: MAIL, now: () => Date.now() + ahead, clock: () => new Response(String(ahead)),
    async fetch(call) {
      const message = await call.json()
      if (tellsOfAnswer(message)) return Response.json({ id: 'answer' })
      if (provider.status === 200 || provider.status >= 500) mail.push(message)
      return provider.status === 200 ? Response.json({ id: 'message-' + mail.length }) : new Response('{}', { status: provider.status })
    },
  })
  await f.upgradeSchema()
  if (!asks) await f.allowCustomerMail()
  cookie = await f.sessionFor('owner-native')
  const call = async (action, body, as = cookie) => {
    const response = await f.request('/api/studio/' + action, { body, headers: { Cookie: as } })
    return { status: response.status, ...await response.json() }
  }
  const prepare = (key, contact = key + '@customer.example') => call('proof.request.prepare', { key, participant: { name: 'Dana Okafor', contact },
    prompts: ['What changed after the first week?'], recordingTerms: 'Private until you choose a use.', choices: [{ id: 'site', language: 'On our website.', scope }] })
  const send = ({ requestId, linkId }, key = 'first', intent = 'initial') => call('proof.request.send', { requestId, linkId, key, intent })
  /** What the customer's page asks the Worker with the key in their link. */
  const page = ({ packet }) => async (path, body = {}) => {
    const link = new URL(packet.url)
    const response = await f.request(link.pathname + '/' + path, { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, ...path !== 'view' && { body: { name: 'Dana Okafor', ...body } } })
    return { status: response.status, ...await response.json() }
  }
  const yes = { outcome: 'returned', recordingAccepted: true, choices: ['site'], text: 'The vans leave on time now.' }
  return { ...f, mail, provider, call, prepare, send, page, yes, get cookie() { return cookie },
    async later(ms) { ahead += ms; cookie = await f.sessionFor('owner-native') } }
}

test('the owner cancels a mailed request in the studio, and its customer reads that nothing is asked of them any more', async t => {
  const f = await studio(t), open = await pages(t, f)
  const asked = await f.prepare('dana')
  assert.equal((await f.send(asked)).state, 'sent')
  // The customer has the page open and is writing when the owner cancels.
  const writing = await open(asked.packet.url, { viewport: PHONE })
  await writing.getByRole('button', { name: 'Open private request' }).click()
  await writing.getByLabel(/Type your full name/).fill('Dana Okafor')
  await writing.getByLabel(/Write in your own words/).fill('It works.')
  await writing.getByLabel('I agree to this').check()

  const owner = await open('/app?view=stories&request=' + asked.requestId, { cookie: f.cookie, viewport: PHONE }), dialog = owner.locator('dialog')
  await dialog.getByText('You cannot take back the mail.').waitFor()
  await dialog.locator('.cancel').scrollIntoViewIfNeeded()
  await shot(owner, 'owner-before')
  await dialog.getByRole('button', { name: 'Cancel this request' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await owner.locator('#stories').getByText('Cancelled', { exact: true }).waitFor()
  await owner.getByRole('button', { name: 'Inspect request: Dana Okafor' }).click()
  await dialog.getByText('A mail with the private link left, and nobody can take it back.').waitFor()
  assert.equal(await dialog.getByRole('button', { name: /^(Send|Cancel|Make a new link)/ }).count(), 0)
  await dialog.getByRole('button', { name: 'Copy into a new request' }).waitFor()
  // What left can still be read again, without their private link.
  await dialog.getByText('Read this mail again').click()
  const read = await dialog.locator('pre').innerText()
  assert.ok(read.includes('What changed after the first week?') && read.includes('[their private link]') && !read.includes(asked.packet.url))
  await shot(owner, 'owner-after')

  await writing.getByRole('button', { name: 'Send my contribution' }).click()
  await writing.getByText('This question was called off before your answer arrived. Your answer was not taken').waitFor()
  await shot(writing, 'customer-too-late')
  const later = await open(asked.packet.url, { viewport: PHONE })
  await later.getByRole('button', { name: 'Open private request' }).click()
  await later.getByRole('heading', { name: 'This question was called off' }).waitFor()
  assert.match(await later.locator('body').innerText(), /You need not do anything\. This page takes no answer any more, and you get no reminder\./)
  assert.doesNotMatch(await later.locator('body').innerText(), /first week|On our website|recording/)
  await shot(later, 'customer-called-off')
  // They can still say that they want no more mail at all.
  await later.getByRole('button', { name: 'Do not write to me again' }).click()
  await later.getByText('that they should not write to you again. They send you no more requests.').waitFor()
  assert.deepEqual((await f.call('stops.read', {})).stops.map(({ email }) => email), ['dana@customer.example'])

  // The page says no more to somebody without the key, and nothing at all once the link would have run out.
  const link = new URL(asked.packet.url)
  assert.equal((await f.request(link.pathname + '/view', { headers: { Authorization: 'Bearer ' + '0'.repeat(64) } })).status, 404)
  await f.later(8 * DAY)
  assert.equal((await f.page(asked)('view')).status, 404)
  assert.equal(await f.storage().prepare('SELECT count(*) AS n FROM proof_answers').first('n'), 0)
  assert.equal(f.mail.length, 1)
})

test('an agent cancels through its own door, reads what that means, and nothing about the request is sent again', async t => {
  const f = await studio(t)
  const [kept, mailed, unsure, prepared] = [await f.prepare('kept'), await f.prepare('mailed'), await f.prepare('unsure'), await f.prepare('prepared')]
  for (const request of [kept, mailed]) assert.equal((await f.send(request)).state, 'sent')
  f.provider.status = 502
  assert.equal((await f.send(unsure)).state, 'uncertain')
  f.provider.status = 200

  // Reading is no cancelling, and a colleague's request is not theirs to call off.
  const reader = await f.authorize('looks', 'studio:read studio:evidence:status')
  await f.tool('proof.request.cancel', { requestId: mailed.requestId }, reader, 'insufficient_scope')
  await f.storage().prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('colleague','colleague@example.test','Colleague','admin','active',2)").run()
  assert.equal((await f.call('proof.request.cancel', { requestId: mailed.requestId }, await f.sessionFor('colleague'))).status, 404)
  assert.equal((await f.tool('proof.request.status', { requestId: mailed.requestId })).state, 'sent')

  for (const [request, mail] of [[mailed, 'sent'], [unsure, 'unknown'], [prepared, 'not_sent']]) {
    const { requestId } = request, done = await f.tool('proof.request.cancel', { requestId })
    assert.deepEqual([done.outcome, done.state, done.mail, done.opened], ['cancelled', 'cancelled', mail, false])
    assert.match(done.means, mail === 'not_sent' ? /^No mail left\./ : /nobody can take it back/)
    const again = await f.tool('proof.request.cancel', { requestId })
    assert.deepEqual([again.outcome, again.cancelledAt], ['already_cancelled', done.cancelledAt])
    const { state, cancellation } = await f.tool('proof.request.status', { requestId })
    assert.deepEqual([state, cancellation], ['cancelled', { cancelledAt: done.cancelledAt, mail, opened: false, means: done.means }])
  }
  // Whoever thinks of asking the same person again reads that they had a mail already.
  const next = await f.tool('proof.request.prepare', { key: 'next', participant: { name: 'Dana Okafor', contact: 'mailed@customer.example' }, prompts: ['And now?'], recordingTerms: 'Private.', choices: [] })
  assert.deepEqual(next.earlierRequests, [{ requestId: mailed.requestId, state: 'cancelled', mail: 'sent' }])

  const count = f.mail.length
  await f.later(3 * DAY)
  // No reminder and no first mail, by the agent, by a person or with a new link.
  for (const [request, intent] of [[mailed, 'follow_up'], [unsure, 'initial'], [prepared, 'initial']]) {
    const { requestId, linkId } = request, token = await f.authorize('later-' + requestId, 'studio:read studio:edit studio:proof studio:contact')
    const reply = await f.invoke('proof.request.send', { requestId, linkId, key: 'after', intent }, token, 'after-' + requestId)
    assert.notEqual(reply.result?.structuredContent?.state, 'sent')
    const byHand = await f.send(request, 'by-hand', intent)
    assert.ok(byHand.status >= 400 || byHand.disposition === 'recheck', JSON.stringify(byHand))
    for (const action of ['proof.request.reissue', 'proof.request.packet']) assert.deepEqual([(await f.call(action, { requestId, linkId })).status], [409], action)
    assert.match((await f.call('proof.request.letter', { requestId })).error, /was cancelled/)
    assert.equal((await f.call('proof.request.letter', { requestId, linkId })).stop.code, 'cancelled')
  }
  await f.scheduled()
  assert.equal(f.mail.length, count)
  // The one nobody cancelled still gets its reminder.
  assert.equal((await f.send(kept, 'reminder', 'follow_up')).state, 'sent')
})

test('an answer that came first stands, and a customer and an owner at the same moment leave one outcome', async t => {
  const f = await studio(t), open = await pages(t, f)
  const first = await f.prepare('first'), page = f.page(first)
  // The owner has the request open when the answer comes in.
  const owner = await open('/app?view=stories&request=' + first.requestId, { cookie: f.cookie }), dialog = owner.locator('dialog')
  await dialog.getByRole('button', { name: 'Cancel this request' }).waitFor()
  assert.equal((await page('answer', f.yes)).status, 200)
  await dialog.getByRole('button', { name: 'Cancel this request' }).click()
  await dialog.getByRole('heading', { name: 'They answered first' }).waitFor()
  await shot(owner, 'owner-answered-first')
  const late = await f.tool('proof.request.cancel', { requestId: first.requestId })
  assert.deepEqual([late.outcome, late.state, Date.parse(late.answeredAt) > 0], ['already_answered', 'returned', true])
  assert.match(late.means, /nothing was cancelled/)
  assert.equal((await f.tool('proof.response.read', { requestId: first.requestId })).response.originalText, f.yes.text)
  // Their page is still theirs: the receipt, and taking it back.
  assert.equal((await page('view')).response.originalText, f.yes.text)
  assert.equal((await page('withdraw', { key: 'stop', choice: 'private_intake', type: 'withdraw' })).status, 200)
  assert.equal((await f.tool('proof.request.status', { requestId: first.requestId })).withdrawalCount, 1)
  // A no is an answer as well, and stays one.
  const no = await f.prepare('no')
  await f.page(no)('answer', { outcome: 'declined', recordingAccepted: false, choices: [] })
  assert.equal((await f.tool('proof.request.cancel', { requestId: no.requestId })).state, 'declined')

  const seen = new Set()
  for (let n = 0; n < 12; n++) {
    const asked = await f.prepare('race-' + n), wait = ms => new Promise(done => setTimeout(done, ms))
    const [cancelled, answered] = await Promise.all([wait(n % 3 * 4).then(() => f.call('proof.request.cancel', { requestId: asked.requestId })), wait(n % 4 * 3).then(() => f.page(asked)('answer', f.yes))])
    const { state } = await f.tool('proof.request.status', { requestId: asked.requestId })
    assert.deepEqual([cancelled.outcome, answered.status, state], cancelled.outcome === 'cancelled' ? ['cancelled', 410, 'cancelled'] : ['already_answered', 200, 'returned'])
    if (answered.status === 410) assert.equal(answered.code ?? 'cancelled', 'cancelled')
    seen.add(state)
  }
  t.diagnostic('outcomes seen: ' + [...seen].join(', '))
})

test('a yes given to a mail after its request was cancelled sends nothing', async t => {
  const f = await studio(t, { asks: true }), failure = 'com.runeditrun/error'
  /** The agent's mail waits for the owner, who reads it and presses Yes. */
  const waiting = async ({ requestId, linkId }, intent) => {
    const send = () => f.invoke('proof.request.send', { requestId, linkId, key: intent, intent }, f.token, intent + '-' + requestId)
    const { code, approval: { id } } = (await send()).result._meta[failure], path = '/agents/api/approvals/' + id
    assert.equal(code, 'approval_required')
    const { approval } = await (await f.request(path, { headers: { Cookie: f.cookie } })).json()
    return { send, yes: async () => (await f.request(path + '/approve', { headers: { Cookie: f.cookie }, body: { revision: approval.revision, summary_sha256: approval.summary_sha256 } })).json() }
  }
  const [first, second, kept] = [await f.prepare('first'), await f.prepare('second'), await f.prepare('kept')]
  const late = await waiting(first, 'initial')
  assert.equal((await f.tool('proof.request.cancel', { requestId: first.requestId })).mail, 'not_sent')
  assert.notEqual((await late.yes()).approval?.state, 'executed')
  assert.notEqual((await late.send()).result?.structuredContent?.state, 'sent')

  // The same for a reminder of a mail that had left.
  assert.equal((await f.send(second)).state, 'sent')
  await f.later(3 * DAY)
  const token = await f.authorize('media-agent', 'studio:read studio:edit studio:proof studio:contact')
  const held = await f.invoke('proof.request.send', { requestId: second.requestId, linkId: second.linkId, key: 'again', intent: 'follow_up' }, token, 'again')
  const path = '/agents/api/approvals/' + held.result._meta[failure].approval.id
  const { approval } = await (await f.request(path, { headers: { Cookie: f.cookie } })).json()
  assert.equal((await f.call('proof.request.cancel', { requestId: second.requestId })).mail, 'sent')
  const { approval: after } = await (await f.request(path + '/approve', { headers: { Cookie: f.cookie }, body: { revision: approval.revision, summary_sha256: approval.summary_sha256 } })).json()
  assert.notEqual(after?.state, 'executed')
  await f.scheduled()
  assert.equal(f.mail.length, 1)
  const { results } = await f.storage().prepare("SELECT request_id FROM proof_links WHERE revoked_at IS NULL").all()
  assert.deepEqual(results.map(row => row.request_id), [kept.requestId])
})

test('a link that an earlier version made for a cancelled request opens no question here', async t => {
  const f = await studio(t), [asked, answered] = [await f.prepare('dana'), await f.prepare('omar')], db = f.storage()
  for (const request of [asked, answered]) {
    assert.equal((await f.send(request)).state, 'sent')
    assert.equal((await f.call('proof.request.cancel', { requestId: request.requestId })).outcome, 'cancelled')
    // 0.1.31 does not know the cancellation and gives the same request a new link. This one keeps the key of the old one.
    const linkId = crypto.randomUUID()
    await db.prepare(`INSERT INTO proof_links (id,request_id,review_id,token_hash,packet,packet_digest,issued_at,expires_at)
      SELECT ?,request_id,review_id,token_hash,packet,packet_digest,issued_at+1,expires_at FROM proof_links WHERE id=?`).bind(linkId, request.linkId).run()
    request.packet.url = request.packet.url.replace(request.linkId, linkId)
    request.linkId = linkId
  }
  // Preparing it again with the same key hands out no link either.
  const again = await f.prepare('dana')
  assert.deepEqual([again.requestId, again.state, again.packet, again.letter], [asked.requestId, 'cancelled', undefined, undefined])
  const page = f.page(asked)
  const { calledOff, prompts } = await page('view')
  assert.deepEqual([!!calledOff, prompts], [true, undefined])
  assert.equal((await page('answer', f.yes)).status, 410)
  await f.later(3 * DAY)
  for (const intent of ['initial', 'follow_up']) assert.ok((await f.send(asked, 'late-' + intent, intent)).status >= 400)
  assert.equal((await f.call('proof.request.packet', { requestId: asked.requestId, linkId: asked.linkId })).status, 409)
  assert.equal(f.mail.length, 2)
  // Cancelling it again closes the link itself, so that an earlier version does not open it either.
  assert.equal((await f.call('proof.request.cancel', { requestId: asked.requestId })).outcome, 'already_cancelled')
  assert.equal(await db.prepare('SELECT count(*) AS n FROM proof_links WHERE request_id=? AND revoked_at IS NULL').bind(asked.requestId).first('n'), 0)

  // An answer the earlier version took counts, and its customer can take everything back on that page.
  await db.prepare(`INSERT INTO proof_answers (id,request_id,link_id,review_id,fingerprint,outcome,evidence,original,created_at)
    SELECT ?,request_id,id,NULL,'x','returned',?,NULL,? FROM proof_links WHERE id=?`).bind(crypto.randomUUID(), JSON.stringify({ participant: 'Dana Okafor', actor: { method: 'scoped_link_self_attestation', name: 'Dana Okafor' },
    choices: [], recordingTerms: 'Private until you choose a use.', originalText: 'It works.', cameraOperator: '', comment: '' }), Date.now() + 3 * DAY, answered.linkId).run()
  const theirs = f.page(answered)
  assert.equal((await f.call('proof.request.status', { requestId: answered.requestId })).state, 'returned')
  assert.equal((await theirs('view')).response.originalText, 'It works.')
  assert.equal((await f.call('proof.request.reissue', { requestId: answered.requestId, linkId: answered.linkId })).status, 200)
})

test('a request with a yes by mail is not cancelled, and a cancelled one takes no yes', async t => {
  const f = await studio(t), [asked, gone] = [await f.prepare('dana'), await f.prepare('omar')]
  const attach = ({ requestId }) => f.call('proof.source.attach', { requestId, key: 'mail', kind: 'business_evidence', text: 'The vans leave on time now.', speaker: 'Dana Okafor',
    sourceRef: 'Mail 41', custodian: 'Owner', capturedAt: '2026-12-09T09:00:00.000Z', identityEvidence: 'Sent from the address on the order' })
  const record = ({ requestId }, { sourceId }, outcome = 'granted', expectedVersion = 0) => f.call('rights.record_evidence', { requestId, subject: { kind: 'source', id: sourceId }, key: 'letter-' + outcome, expectedVersion, outcome,
    authority: { holder: 'Dana Okafor', capacity: 'Wrote it', evidence: 'Synthetic mail' }, language: 'On your website, yes.', scope })
  for (const request of [asked, gone]) assert.equal((await f.send(request)).state, 'sent')
  assert.equal((await record(asked, await attach(asked))).confirmed, true)
  const refused = await f.call('proof.request.cancel', { requestId: asked.requestId })
  assert.equal(refused.status, 409)
  assert.match(refused.error, /A yes by mail.+not cancelled.+can end that yes on their private page/)
  // That page still takes the no which ends it.
  assert.equal((await f.page(asked)('answer', { outcome: 'declined', recordingAccepted: false, choices: [] })).status, 200)
  assert.equal((await f.call('proof.request.status', { requestId: asked.requestId })).state, 'declined')

  const words = await attach(gone)
  assert.equal((await f.call('proof.request.cancel', { requestId: gone.requestId })).outcome, 'cancelled')
  const late = await record(gone, words)
  assert.equal(late.status, 409)
  assert.match(late.error, /was cancelled.+Nothing was recorded\. Prepare a new request/)
  // A no is written down all the same.
  assert.equal((await record(gone, words, 'declined')).status, 200)

  // A later no to the same use ends the written yes. Then the owner can call the request off in the studio.
  const back = await f.prepare('eva'), source = await attach(back)
  assert.equal((await record(back, source)).confirmed, true)
  assert.equal((await record(back, source, 'declined', 1)).status, 200)
  const open = await pages(t, f), dialog = (await open('/app?view=stories&request=' + back.requestId, { cookie: f.cookie })).locator('dialog')
  await dialog.getByRole('button', { name: 'Cancel this request' }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal((await f.call('proof.request.status', { requestId: back.requestId })).state, 'cancelled')
})

test('a yes to a checked quote counts as an answer, and every link that left says when its request was called off', async t => {
  const f = await studio(t), dana = await f.prepare('dana')
  const { sourceId } = await f.call('proof.source.attach', { requestId: dana.requestId, key: 'mail', kind: 'business_evidence', text: 'The vans leave on time now.', speaker: 'Dana Okafor',
    sourceRef: 'Mail 41', custodian: 'Owner', capturedAt: '2026-12-09T09:00:00.000Z', identityEvidence: 'Sent from the address on the order' })
  const quote = await f.call('proof.story.edit', { requestId: dana.requestId, sourceId, kind: 'quote', ranges: [{ start: 0, end: 8 }] })
  const review = await f.call('rights.request', { requestId: dana.requestId, key: 'review', revisionId: quote.id, version: quote.version, choices: [{ id: 'site', language: 'On our website.', scope }] })
  const checked = f.page(review)
  assert.equal((await checked('answer', { outcome: 'confirmed', choices: ['site'] })).status, 200)
  // Their first question is still open, but what they allowed can only be taken back on this page.
  const kept = await f.tool('proof.request.cancel', { requestId: dana.requestId })
  assert.deepEqual([kept.outcome, kept.state], ['already_answered', 'confirmed'])
  assert.deepEqual((await checked('view')).allowed, ['site'])
  assert.equal((await checked('withdraw', { key: 'stop', choice: 'site', type: 'withdraw' })).status, 200)

  // The mail holds the first link. A newer one took its place, and the customer had opened that.
  const omar = await f.prepare('omar')
  assert.equal((await f.send(omar)).state, 'sent')
  const renewed = await f.call('proof.request.reissue', { requestId: omar.requestId, linkId: omar.linkId })
  assert.equal((await f.page(omar)('view')).status, 404)
  assert.equal((await f.page(renewed)('view')).status, 200)
  const done = await f.tool('proof.request.cancel', { requestId: omar.requestId })
  assert.deepEqual([done.outcome, done.opened], ['cancelled', true])
  for (const link of [omar, renewed]) {
    assert.equal((await f.page(link)('view')).calledOff, done.cancelledAt)
    assert.equal((await f.page(link)('answer', f.yes)).status, 410)
  }

  // A link given by hand leaves no mail. That its page was opened still shows that they know of it.
  const eva = await f.prepare('eva')
  assert.equal((await f.page(eva)('view')).status, 200)
  await f.tool('proof.request.cancel', { requestId: eva.requestId })
  const { earlierRequests } = await f.tool('proof.request.prepare', { key: 'next', participant: { name: 'Dana Okafor', contact: 'eva@customer.example' }, prompts: ['And now?'], recordingTerms: 'Private.', choices: [] })
  assert.deepEqual(earlierRequests, [{ requestId: eva.requestId, state: 'cancelled', opened: true }])
})

test('a restore does not open a cancelled request again, and an erasure takes the note of it along', async t => {
  const f = await studio(t), asked = await f.prepare('dana'), db = f.storage()
  await f.send(asked)
  const before = (await db.prepare('SELECT * FROM proof_links').all()).results
  assert.equal((await f.tool('proof.request.cancel', { requestId: asked.requestId })).outcome, 'cancelled')
  const { stops } = await f.call('archive.export', { stops: true })
  assert.ok(!JSON.stringify(stops).includes('dana@'))
  assert.deepEqual(stops.cancelled.map(({ requestId }) => requestId), [asked.requestId])

  // The backup from before holds the request with its link open, and no word of the cancellation.
  await db.batch([db.prepare("DELETE FROM studio_records WHERE kind='cancellation'"), db.prepare('UPDATE proof_links SET revoked_at=NULL')])
  assert.deepEqual((await db.prepare('SELECT * FROM proof_links').all()).results, before)
  assert.equal((await f.page(asked)('view')).status, 200)
  const put = await f.call('archive.restore', { stops })
  assert.deepEqual([put.inForce, put.added.cancelled], [true, 1])
  const { state, cancellation } = await f.tool('proof.request.status', { requestId: asked.requestId })
  assert.deepEqual([state, cancellation.cancelledAt], ['cancelled', new Date(stops.cancelled[0].at).toISOString()])
  assert.ok((await f.page(asked)('view')).calledOff)
  assert.equal((await f.page(asked)('answer', f.yes)).status, 410)
  await f.later(3 * DAY)
  assert.ok((await f.send(asked, 'reminder', 'follow_up')).status >= 400)
  assert.equal(f.mail.length, 1)
  assert.equal((await f.call('archive.restore', { stops })).added.cancelled, 0)

  assert.equal((await f.call('proof.erase', { requestId: asked.requestId })).erased, true)
  assert.equal(await db.prepare("SELECT count(*) AS n FROM studio_records WHERE kind='cancellation'").first('n'), 0)
  assert.equal((await f.page(asked)('view')).status, 404)
})
