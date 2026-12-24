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

async function studio(t) {
  const mail = [], provider = { status: 200 }
  let ahead = 0, cookie
  const f = await fixture(t, ['studio:proof', 'studio:contact', 'studio:evidence:status', 'studio:evidence:response'], undefined, {
    bindings: MAIL, now: () => Date.now() + ahead, clock: () => new Response(String(ahead)),
    async fetch(call) {
      const message = await call.json()
      if (tellsOfAnswer(message)) return Response.json({ id: 'answer' })
      if (provider.status === 200 || provider.status >= 500) mail.push(message)
      return provider.status === 200 ? Response.json({ id: 'message-' + mail.length }) : new Response('{}', { status: provider.status })
    },
  })
  await f.upgradeSchema()
  await f.allowCustomerMail()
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
