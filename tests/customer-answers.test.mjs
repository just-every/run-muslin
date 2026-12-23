import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { extname, join } from 'node:path'
import test from 'node:test'
import { chromium } from '@playwright/test'
import { autonomousPolicy } from './agent-crypto.mjs'
import { heldMail, meta } from './held-mail.mjs'
import { fixture, origin } from './studio-worker.mjs'

// Run after pnpm run build. One customer answers on more than one page: the first request and the reviews that follow.
const words = 'The launch went out on time.'

/** Answers as the customer does, on the private page behind one link. */
const pageOf = (f, url, name) => async (path, body) => {
  const link = new URL(url)
  const response = await f.request(link.pathname + '/' + path, { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, body: body && { name, ...body } })
  assert.ok(response.ok, path + ' ' + response.status)
  return response.json()
}

/** The answer kept as a source, and an exact quote from it that a review can show. */
async function quoted(f, requestId) {
  const { response: { receiptId } } = await f.native('proof.response.read', { requestId })
  const { sourceId } = await f.native('proof.source.attach', { requestId, receiptId, key: 'source' })
  return { ...await f.native('proof.story.edit', { requestId, sourceId, kind: 'quote', ranges: [{ start: 0, end: 10 }] }), sourceId }
}

test('a mail that waits outlives an answer to another mail and never follows a customer who took everything back', async t => {
  const f = await heldMail(t, ['nadia'])
  const { requestId, linkId } = f.prepared.nadia
  const { packet } = await f.native('proof.request.packet', { requestId, linkId })
  const first = pageOf(f, packet.url, 'Synthetic customer')
  await first('answer', { outcome: 'returned', recordingAccepted: true, choices: [], text: words })
  const quote = await quoted(f, requestId)
  const review = async key => f.native('rights.request', { requestId, key, revisionId: quote.id, version: quote.version, choices: [] })
  const one = await review('one'), two = await review('two'), three = await review('three')
  for (const [name, { linkId }] of Object.entries({ two, three })) f.prepared[name] = { requestId, linkId }
  const waiting = await f.ask('two'), late = await f.ask('three')

  await pageOf(f, one.packet.url, 'Synthetic customer')('answer', { outcome: 'confirmed', choices: [] })
  assert.equal((await waiting.approve()).state, 'executed')
  assert.equal(f.mailed('nadia'), 1)

  await first('withdraw', { key: 'stop', choice: 'private_intake', type: 'withdraw' })
  assert.notEqual((await late.approve()).state, 'executed')
  const refused = meta(await f.send('three', undefined, { key: 'again' }), 'error')
  assert.equal(refused.code, 'studio_refused')
  // Nor does the owner's own click send it.
  await assert.rejects(f.native('proof.request.send', { requestId, linkId: three.linkId, key: 'by-hand', intent: 'initial' }))
  assert.equal(f.mailed('nadia'), 1)
})

test('taking everything back is a no to being asked again, and a no here ends a mail that waits elsewhere', async t => {
  const f = await heldMail(t, ['nadia', 'omar'], autonomousPolicy())
  const answer = async (prepared, ...said) => pageOf(f, (await f.native('proof.request.packet', prepared)).packet.url, 'Synthetic customer')(...said)
  const anew = async (key, contact) => {
    f.prepared[key] = await f.native('proof.request.prepare', { key, participant: { name: 'Synthetic customer', contact },
      prompts: ['And now?'], recordingTerms: 'Private until you choose a use.', choices: [] })
    return f.ask(key)
  }
  const allows = async ({ request: { arguments: asked } }) =>
    (await f.issue.pull('native-approval-read', { manager: asked.actor, approval: asked.id, decision: asked.decision })).ask.allows

  const [first, waiting, omar] = [await f.ask('nadia'), await anew('next', 'Nadia@example.test'), await f.ask('omar')]
  assert.match(await allows(waiting), /request for their story/)
  await answer(f.prepared.nadia, 'answer', { outcome: 'returned', recordingAccepted: true, choices: [], text: words })
  await answer(f.prepared.nadia, 'withdraw', { key: 'stop', choice: 'private_intake', type: 'withdraw' })
  // The owner said yes to writing to somebody who had not said no. Nothing goes out on that.
  for (const held of [first, waiting]) assert.notEqual((await held.approve({ yes: 'standing' })).state, 'executed')
  assert.match(await allows(await anew('later', 'nadia@example.test')), /customer who declined/)
  // One customer's no leaves the mail to another alone.
  assert.equal((await omar.approve({ yes: 'once' })).state, 'executed')
  assert.deepEqual(['nadia', 'Nadia', 'omar'].map(f.mailed), [0, 0, 1])
})

test('every page tells the customer, the agent and the owner the same about what is still allowed', async t => {
  const f = await fixture(t, ['studio:proof', 'studio:evidence:status', 'studio:evidence:response', 'studio:evidence:rights'])
  await f.upgradeSchema()
  const name = 'Nadia Example'
  const use = channel => ({ purpose: 'Launch', territory: 'Worldwide', audience: 'Public', publisher: origin, channel })
  const choice = (id, channel) => ({ id, language: `You may use this on ${channel}.`,
    scope: { ...use(channel), edits: ['verbatim', 'excerpt', 'technical'], attribution: name, disclosure: 'No payment.' } })
  const { requestId, linkId } = await f.tool('proof.request.prepare', { key: 'nadia', participant: { name, contact: 'nadia@customer.example' },
    prompts: ['What changed?'], recordingTerms: 'Private until you choose a use.', choices: [choice('site', 'website')] })
  const { packet } = await f.native('proof.request.packet', { requestId, linkId })
  const first = pageOf(f, packet.url, name)
  await first('answer', { outcome: 'returned', recordingAccepted: true, choices: ['site'], text: words })
  const quote = await quoted(f, requestId)
  // The review's terms carry an ID that the first answer used as well.
  const { packet: letter, reviewId } = await f.native('rights.request', { requestId, key: 'review', revisionId: quote.id, version: quote.version,
    choices: [choice('site', 'newsletter'), choice('post', 'organic')] })
  const review = pageOf(f, letter.url, name)
  await review('answer', { outcome: 'confirmed', choices: ['site', 'post'] })

  const eligible = async channel => (await f.native('rights.check', { requestId, revision: { id: quote.id, version: quote.version }, use: use(channel) })).eligible
  const ended = async review => (await f.tool('proof.response.read', { requestId, ...(review && { reviewId }) })).endedUses
  const allowed = async page => {
    const { allowed, allowedElsewhere, everythingEnded } = await page('view')
    return [allowed, allowedElsewhere.map(item => item.scope.channel), everythingEnded]
  }
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  const read = async (url, headers) => {
    const tab = await browser.newPage({ viewport: { width: 390, height: 844 } })
    await tab.route('**/*', async route => {
      const asked = route.request(), at = new URL(asked.url()), path = join('dist/client', at.pathname)
      if (at.origin !== origin) return route.abort()
      if (extname(path) && existsSync(path)) return route.fulfill({ path })
      const { authorization } = asked.headers()
      const response = await f.request(at.pathname + at.search, { method: asked.method(), raw: asked.postDataBuffer() ?? undefined,
        headers: { ...headers, ...(authorization && { Authorization: authorization }) } })
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
    })
    await tab.goto(url)
    return tab
  }
  const receipt = async url => {
    const tab = await read(url)
    await tab.getByRole('button', { name: /open/i }).first().click()
    await tab.getByRole('heading', { name: 'Your receipt' }).waitFor()
    const text = await tab.locator('body').innerText()
    await tab.close()
    return text
  }

  // Taken back on the review: the first answer, which used the same ID, still stands.
  await review('withdraw', { key: 'newsletter', choice: 'site', type: 'withdraw' })
  assert.deepEqual([await eligible('website'), await eligible('newsletter'), await eligible('organic')], [true, false, true])
  assert.deepEqual([await ended(), await ended(true)], ['some', 'some'])
  const studio = await read(`${origin}/app?view=stories`, { Cookie: f.cookie })
  await studio.getByRole('button', { name: 'Inspect request' }).click()
  await studio.getByText('Took back: site, for a piece they checked').waitFor()
  const inspected = await studio.locator('dialog[open]').innerText()
  assert.ok(inspected.includes('You may use this on website.') && !inspected.includes('No longer allowed'), inspected)
  await studio.close()

  // A no by letter to the post counts on every page, until a newer letter allows it again.
  const wrote = (outcome, expectedVersion) => f.native('rights.record_evidence', { requestId, subject: { kind: 'source', id: quote.sourceId }, key: outcome, expectedVersion,
    authority: { holder: name, capacity: 'Speaker', evidence: 'Synthetic letter' }, outcome, language: 'About the post.', scope: choice('post', 'organic').scope })
  await wrote('declined', 0)
  assert.equal(await eligible('organic'), false)
  assert.deepEqual(await allowed(review), [[], ['website'], false])
  assert.deepEqual(await allowed(first), [['site'], [], false])
  await wrote('granted', 1)
  assert.equal(await eligible('organic'), true)
  assert.deepEqual(await allowed(review), [['post'], ['website'], false])

  // Taken back on the first page: the review's other use is still live, and nobody says that none is.
  await first('withdraw', { key: 'website', choice: 'site', type: 'withdraw' })
  assert.deepEqual([await eligible('website'), await eligible('organic')], [false, true])
  assert.deepEqual([await ended(), await ended(true)], ['some', 'some'])
  assert.deepEqual(await allowed(first), [[], ['organic'], false])
  assert.deepEqual(await allowed(review), [['post'], [], false])
  const partly = await receipt(packet.url)
  assert.match(partly, /You allow none of the uses on this page any more\.[\s\S]*You also allow, on another page you were sent[\s\S]*You may use this on organic\./)

  // Everything taken back there ends the review's uses, and its page says so.
  await first('withdraw', { key: 'all', choice: 'private_intake', type: 'withdraw' })
  assert.equal(await eligible('organic'), false)
  assert.deepEqual([await ended(), await ended(true)], ['all', 'all'])
  for (const page of [first, review]) assert.deepEqual(await allowed(page), [[], [], true])
  const over = await receipt(letter.url)
  assert.match(over, /You allow no use any more\.[\s\S]*You took back everything you sent, on the page where you first answered/)
  assert.ok(!over.includes('Publication uses you allow') && !over.includes('Take back or change'), over)

  // Who answered is told only to an agent that may read the answers.
  const status = async token => (await f.tool('proof.request.status', { requestId }, token)).latestAnswers
  const plain = await status(await f.authorize('status-agent', 'studio:proof studio:read studio:evidence:status'))
  assert.equal(plain.length, 2)
  assert.ok(!JSON.stringify(plain).includes(name))
  assert.ok((await status()).every(answer => answer.participant === name))
})
