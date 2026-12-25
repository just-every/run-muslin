import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { pages } from './studio-page.mjs'
import { fixture, origin, tellsOfAnswer } from './studio-worker.mjs'

// Run after pnpm run build. Customers answer on their own page of the emitted Worker. Only the mail provider is faked.
const OWNER = 'owner@example.test', NOTICE = '0045_answer_notices.sql'
const MAIL = { MAIL_PROVIDER: 'resend', MAIL_FROM: 'stories@example.test', MAIL_API_KEY: 'synthetic' }
const scope = { publisher: origin, purpose: 'Launch', channel: 'website', audience: 'Public', territory: 'Worldwide', edits: ['verbatim', 'technical'], attribution: 'Nadia Example', disclosure: 'No payment.' }
const site = { id: 'site', language: 'On our website.', scope }
const shot = async (page, name) => process.env.ANSWER_SHOTS && page.screenshot({ path: join(process.env.ANSWER_SHOTS, name + '.png'), fullPage: true })

async function studio(t, { bindings = MAIL, until } = {}) {
  const mail = [], provider = { status: 200 }
  const f = await fixture(t, ['studio:proof', 'studio:evidence:status', 'studio:evidence:response'], undefined, {
    bindings,
    async fetch(call) {
      const message = await call.json()
      await provider.before?.()
      if (provider.status === 200 || provider.status >= 500) mail.push(message)
      return provider.status === 200 ? Response.json({ id: 'message-' + mail.length }) : new Response('{}', { status: provider.status })
    },
  })
  await f.upgradeSchema(undefined, until)
  const call = async (action, body, as = f.cookie) => {
    const response = await f.request('/api/studio/' + action, { body, headers: { Cookie: as } })
    assert.equal(response.status, 200, action)
    return response.json()
  }
  const pageOf = url => async (path, body) => {
    const link = new URL(url)
    const response = await f.request(link.pathname + '/' + path, { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, body: { name: 'Nadia Example', ...body } })
    assert.ok(response.ok, path + ' ' + response.status)
    return response.json()
  }
  async function ask(key, as) {
    const asked = await call('proof.request.prepare', { key, participant: { name: 'Nadia Example', contact: key + '@customer.example' }, prompts: ['How did the harbour launch go?'],
      recordingTerms: 'Private until you choose a use.', choices: [site] }, as)
    return { ...asked, post: pageOf(asked.packet.url) }
  }
  const yes = { outcome: 'returned', recordingAccepted: true, choices: ['site'], text: 'Every crew was covered on time.' }
  /** The mail leaves after the customer has their answer. */
  async function settled(count) {
    for (let i = 0; i < 100 && mail.length < count; i++) await new Promise(done => setTimeout(done, 20))
    await new Promise(done => setTimeout(done, 100))
    assert.equal(mail.length, count)
    return mail.at(-1)
  }
  const notices = async () => (await f.storage().prepare('SELECT state,attempts,reason FROM studio_answer_notices ORDER BY rowid').all()).results
  const newest = async requestId => (await f.tool('proof.request.status', { requestId })).latestAnswers[0].ownerMail
  return { ...f, mail, provider, call, ask, pageOf, yes, settled, notices, newest }
}

test('whoever asked is mailed once that an answer is there, reads it after signing in, and the mail names nobody', async t => {
  const f = await studio(t), open = await pages(t, f)
  await f.call('company.name', { name: 'Tidewater' })
  const nadia = await f.ask('nadia')
  await nadia.post('answer', f.yes)
  const told = await f.settled(1)
  assert.deepEqual([told.to, told.from, tellsOfAnswer(told)], [[OWNER], MAIL.MAIL_FROM, true])
  assert.match(told.text, /page that Tidewater asked them to open/)
  assert.doesNotMatch(JSON.stringify(told), /nadia|customer\.example|harbour|crew|returned|contribute|website/i)
  // The same answer sent again, another request and the schedule add no second mail.
  await nadia.post('answer', f.yes)
  await f.scheduled()
  await f.scheduled()
  await f.settled(1)
  assert.deepEqual(await f.notices(), [{ state: 'sent', attempts: 1, reason: null }])
  const { latestAnswers, whenAnswered } = await f.tool('proof.request.status', { requestId: nadia.requestId })
  assert.deepEqual([latestAnswers.length, latestAnswers[0].ownerMail.state, Date.parse(latestAnswers[0].ownerMail.at) > 0], [1, 'sent', true])
  assert.match(whenAnswered, /^Muslin writes once to the person who asked/)

  const link = told.text.match(/https:\S+\/app\S+/)[0], at = new URL(link)
  // The link opens nothing for somebody who is not signed in.
  const stranger = await open(at.pathname + at.search)
  assert.doesNotMatch(await stranger.locator('body').innerText(), /Nadia|Every crew/)
  const owner = await open(at.pathname + at.search, { cookie: f.cookie, viewport: { width: 390, height: 844 } })
  await owner.locator('dialog').getByText('Every crew was covered on time.').waitFor()
  await shot(owner, 'answer')

  // A no is told in the same words, also while agents are paused, and so is the answer to a review.
  assert.equal((await f.request('/agents/api/pause', { headers: { Cookie: f.cookie }, body: { paused: true } })).status, 200)
  const omar = await f.ask('omar')
  await omar.post('answer', { outcome: 'declined', recordingAccepted: false, choices: [] })
  const other = await f.settled(2)
  assert.deepEqual([other.subject, other.text.replace(omar.requestId, '')], [told.subject, told.text.replace(nadia.requestId, '')])
  const { response: { receiptId } } = await f.call('proof.response.read', { requestId: nadia.requestId })
  const { sourceId } = await f.call('proof.source.attach', { requestId: nadia.requestId, key: 'page', receiptId })
  const quote = await f.call('proof.story.edit', { requestId: nadia.requestId, sourceId, kind: 'quote', ranges: [{ start: 0, end: 10 }] })
  const { packet } = await f.call('rights.request', { requestId: nadia.requestId, key: 'review', revisionId: quote.id, version: quote.version, choices: [site] })
  await f.pageOf(packet.url)('answer', { outcome: 'changes_requested', comment: 'Please name the harbour.', choices: [] })
  await f.settled(3)
  // The same link shows what they said about the quote as well.
  const reviewed = await open(at.pathname + at.search, { cookie: f.cookie, viewport: { width: 390, height: 844 } })
  await reviewed.locator('dialog').getByText('They asked for changes to a piece you had them check').waitFor()
  await reviewed.locator('dialog').getByText('Please name the harbour.').scrollIntoViewIfNeeded()
  await shot(reviewed, 'answer-to-review')
  // An erasure leaves no note of the answers.
  await f.call('proof.erase', { requestId: nadia.requestId })
  assert.equal((await f.notices()).length, 1)
  await f.scheduled()
  await f.settled(3)
})

test('a colleague hears of answers to their own questions, and the owner once that colleague is gone', async t => {
  const f = await studio(t), open = await pages(t, f)
  await f.storage().prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('colleague','colleague@example.test','Colleague','admin','active',2)").run()
  const theirs = await f.sessionFor('colleague')
  const [first, second] = [await f.ask('nadia', theirs), await f.ask('omar', theirs)]
  await first.post('answer', f.yes)
  assert.deepEqual((await f.settled(1)).to, ['colleague@example.test'])
  // The mail was passed on. The owner reads why the link shows them nothing.
  const page = await open('/app?view=stories&request=' + first.requestId, { cookie: f.cookie })
  await page.getByText('Only the person who asked can open it').waitFor()
  assert.doesNotMatch(await page.locator('body').innerText(), /Every crew/)

  assert.equal((await f.request('/auth/operator/status', { headers: { Cookie: f.cookie }, body: { operatorId: 'colleague', status: 'inactive' } })).status, 200)
  await second.post('answer', f.yes)
  const { to, subject, text } = await f.settled(2)
  assert.deepEqual([to, subject], [[OWNER], 'A customer answered a question from a colleague'])
  assert.match(text, /colleague who asked has no access to this Muslin any more/)
  // Nobody has to let them in again: the owner reads what was answered, and can change nothing there.
  const at = new URL(text.match(/https:\S+/)[0]), left = await open(at.pathname + at.search, { cookie: f.cookie })
  assert.equal(at.searchParams.get('request'), second.requestId)
  await left.locator('dialog').getByText('Every crew was covered on time.').waitFor()
  await left.locator('dialog').getByText('Nadia Example · asked by Colleague').waitFor()
  assert.equal(await left.locator('dialog button:visible').count(), 1)
})

test('a colleague who loses access while a run is sending hears of no further answer', async t => {
  const f = await studio(t)
  await f.storage().prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('colleague','colleague@example.test','Colleague','admin','active',2)").run()
  const theirs = await f.sessionFor('colleague')
  f.provider.status = 422
  for (const key of ['nadia', 'omar']) await (await f.ask(key, theirs)).post('answer', f.yes)
  for (let i = 0; i < 100 && (await f.notices()).filter(row => row.attempts === 1 && row.state === 'due').length < 2; i++) await new Promise(done => setTimeout(done, 20))
  await f.storage().prepare('UPDATE studio_answer_notices SET at=at-3600000').run()
  // Both are due in the same run, and access ends while the first mail is on its way.
  f.provider.status = 200
  f.provider.before = async () => {
    f.provider.before = null
    await f.storage().prepare("UPDATE oa_operators SET status='inactive',version=version+1 WHERE id='colleague'").run()
  }
  await f.scheduled()
  await f.settled(2)
  assert.deepEqual(f.mail.map(({ to }) => to[0]), ['colleague@example.test', OWNER])
})

test('a refused mail is tried again, an unclear one never, and a restore with its stop list tells nobody twice', async t => {
  const f = await studio(t), db = f.storage()
  f.provider.status = 422
  const nadia = await f.ask('nadia')
  await nadia.post('answer', f.yes)
  const row = async (state, attempts) => {
    for (let i = 0; i < 100; i++) {
      const [last] = (await f.notices()).slice(-1)
      if (last?.state === state && last.attempts === attempts) return
      await new Promise(done => setTimeout(done, 20))
    }
    assert.fail(JSON.stringify(await f.notices()))
  }
  await row('due', 1)
  const waits = await f.newest(nadia.requestId)
  assert.equal(waits.state, 'not_sent')
  assert.match(waits.why, /tries again.+Tell the person you work for yourself/)
  // Not at once, but after a while.
  await f.scheduled()
  assert.equal((await f.notices())[0].attempts, 1)
  f.provider.status = 200
  await db.prepare('UPDATE studio_answer_notices SET at=at-3600000').run()
  await f.scheduled()
  await f.settled(1)
  f.provider.status = 502
  const omar = await f.ask('omar')
  await omar.post('answer', f.yes)
  await row('uncertain', 1)
  assert.equal((await f.newest(omar.requestId)).state, 'unknown')
  f.provider.status = 200
  await db.prepare('UPDATE studio_answer_notices SET at=at-3600000').run()
  await f.scheduled()
  await f.settled(2)

  const { stops } = await f.call('archive.export', { stops: true })
  assert.deepEqual(stops.answerMail.map(({ state }) => state), ['sent', 'uncertain'])
  // A backup of the records does not hold what was mailed.
  await db.prepare('DELETE FROM studio_answer_notices').run()
  assert.equal((await f.call('archive.restore', { stops })).inForce, true)
  await f.scheduled()
  await f.settled(2)
})

test('without mail Muslin says so to the owner and to agents, and an update mails nobody about older answers', async t => {
  const f = await studio(t, { bindings: { MAIL_PROVIDER: 'none' } }), open = await pages(t, f), nadia = await f.ask('nadia')
  await nadia.post('answer', f.yes)
  await f.scheduled()
  await f.settled(0)
  const status = await f.tool('proof.request.status', { requestId: nadia.requestId })
  assert.match(status.whenAnswered, /^No mail is set up/)
  assert.deepEqual(status.latestAnswers.map(({ ownerMail }) => ownerMail), [{ state: 'not_sent', why: 'No mail is set up in this Muslin. Tell the person you work for yourself.' }])
  const page = await open('/app?view=stories', { cookie: f.cookie })
  await page.getByText('it cannot write to you when a customer answers. Look here for new answers.').waitFor()
  await shot(page, 'no-mail')

  // The new Worker runs before its migration. The customer's answer is taken all the same.
  const old = await studio(t, { until: NOTICE }), early = await old.ask('early')
  await early.post('answer', old.yes)
  assert.equal((await old.newest(early.requestId)).state, 'not_sent')
  assert.equal((await old.call('proof.request.cancel', { requestId: (await old.ask('other')).requestId })).outcome, 'cancelled')
  await old.settled(0)
  await old.upgradeSchema(NOTICE)
  await old.scheduled()
  await old.settled(0)
  assert.match((await old.newest(early.requestId)).why, /before Muslin began to write about answers/)
  await (await old.ask('next')).post('answer', old.yes)
  await old.settled(1)
})
