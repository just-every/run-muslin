import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { screen } from './studio-screen.mjs'
import { fixture, origin } from './studio-worker.mjs'

// Run after pnpm run build. A copy of a request asks for what the old one asked, and says what it leaves behind.
const name = 'Dana Okafor', contact = 'dana@brightline.example.test', other = 'Dana Okafor, Brightline HVAC', paid = 'Dana was paid for this.'
const on = days => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10), noon = on(40) + 'T12:00:00.000Z', starts = on(3) + 'T09:30:00.000Z'
const scope = { publisher: 'Tidewater', purpose: 'Launch', channel: 'website', territory: 'Worldwide', audience: 'Public', edits: ['verbatim'], attribution: 'Dana O.', disclosure: '' }
const use = (id, more) => ({ id, language: 'You may show it.', scope: { ...scope, ...more } })

/** The form that a copy of this request opens, on its first step. */
async function copied(t, more, { viewport, before } = {}) {
  const f = await fixture(t)
  await f.upgradeSchema()
  await f.native('company.name', { name: 'Tidewater' })
  const { packet } = await f.native('proof.request.prepare', { key: 'dana', participant: { name, contact }, prompts: ['What changed?'], recordingTerms: 'Private.', ...more })
  const link = new URL(packet.url)
  await before?.(body => f.request(link.pathname + '/answer', { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, body: { name, recordingAccepted: true, outcome: 'returned', ...body } }))
  const tab = await screen(t, f, viewport), dialog = tab.locator('dialog'), press = label => dialog.getByRole('button', { name: label, exact: true }).click()
  const asked = tab.waitForRequest(request => request.url().endsWith('/proof.request.prepare'))
  asked.catch(() => {})
  await tab.goto(origin + '/app?view=stories')
  await tab.getByRole('button', { name: 'Inspect request: ' + name }).click()
  await press('Copy into a new request')
  await dialog.getByRole('heading', { name: 'Collect a story' }).waitFor()
  return { tab, dialog, press, group: at => dialog.locator('.uses fieldset').nth(at - 1),
    uses: async () => { await press('Continue'); await press('Continue') },
    shot: part => process.env.MENDED_SHOTS && tab.screenshot({ path: join(process.env.MENDED_SHOTS, part + '.png') }),
    send: async () => {
      await press('Review')
      await press('Prepare private packet')
      const sent = (await asked).postDataJSON()
      await dialog.getByText('For ' + contact + ' alone').waitFor()
      return sent
    } }
}

test('each use keeps an ID of its own', async t => {
  const { uses, send } = await copied(t, { choices: [use('a'), use('b', { purpose: 'Fair' }), use('c', { channel: 'website-2' })] })
  await uses()
  const ids = (await send()).choices.map(({ id }) => id)
  assert.equal(new Set(ids).size, 3, ids.join())
})

test('a use ends at the same moment until another day is chosen', async t => {
  const { uses, send, group } = await copied(t, { choices: [use('website', { endsAt: noon }), use('paid', { channel: 'paid', endsAt: noon })] })
  await uses()
  assert.match(await group(1).innerText(), /the same moment as in the request you copied/)
  await group(2).getByLabel('Last day').fill(on(50))
  assert.doesNotMatch(await group(2).innerText(), /the same moment as in the request you copied/)
  assert.deepEqual((await send()).choices.map(({ scope }) => scope.endsAt), [noon, on(51) + 'T00:00:00.000Z'])
})

test('a use asked in parts is not asked word for word', async t => {
  const { uses, send, group, press, shot } = await copied(t, { choices: [use('website', { edits: ['excerpt'] }), use('paid', { channel: 'paid' })] })
  await uses()
  const whole = group(1).getByLabel('You may show their words whole, word for word')
  assert.equal(await whole.isChecked(), false)
  assert.equal(await group(2).getByLabel('You may show their words whole').count(), 0)
  await shot('copied-parts')
  // A use that shows nothing of their words is no use.
  await group(1).getByLabel('You may show short parts').uncheck()
  await press('Review')
  assert.match(await group(1).page().locator('.review').innerText(), /Choose at least one way/)
  await group(1).page().getByRole('button', { name: /^Edit Use 1: You may show short parts/ }).click()
  await group(1).getByLabel('You may show short parts').check()
  await press('Add another use')
  assert.deepEqual((await send()).choices.map(({ scope }) => scope.edits), [['excerpt'], ['verbatim'], ['verbatim', 'technical']])
})

test('each use keeps its own name and what is said beside it', async t => {
  const { dialog, uses, send, group, press, shot } = await copied(t, { choices: [use('website'), use('paid', { channel: 'paid', attribution: other, disclosure: paid })] })
  assert.equal(await dialog.getByLabel('Name to show beside their words').first().isVisible(), false)
  await uses()
  const said = async at => [await group(at).getByLabel('Name to show beside their words').inputValue(), await group(at).getByLabel('To be said beside it').inputValue()]
  assert.deepEqual([await said(1), await said(2)], [['Dana O.', ''], [other, paid]])
  await shot('copied-apart')
  await press('Add another use')
  assert.deepEqual(await said(3), [other, paid])
  await press('Remove use 3')
  assert.deepEqual((await send()).choices.map(({ scope }) => [scope.attribution, scope.disclosure]), [['Dana O.', ''], [other, paid]])
})

test('the form names what a copy leaves behind and what it keeps unseen', async t => {
  const given = { connection: 'Dana received a free month.', evidence: 'Invoice 12.', wording: 'Dana got a free month.', condition: 'unconditional' }
  const { dialog, send, group, shot, press } = await copied(t, { disclosure: given,
    choices: [use('spring-site', { edits: ['verbatim', 'exact_confirmation'], startsAt: starts, disclosure: given.wording })] }, { viewport: { width: 390, height: 844 },
    before: async answer => assert.equal((await answer({ choices: ['spring-site'], text: 'The vans leave on time.', nameAs: 'D. Okafor' })).status, 200) })
  const notes = dialog.locator('.carried')
  assert.match(await notes.innerText(), /new link[\s\S]+seven days/)
  assert.match(await notes.innerText(), /asked to be named as “D\. Okafor”/)
  assert.match(await notes.innerText(), /“Dana received a free month\.”[\s\S]+only while that sentence/)
  assert.match(await notes.innerText(), /new IDs/)
  await shot('copied-notes-phone')
  await press('Continue')
  assert.equal(await notes.isVisible(), false)
  await press('Continue')
  assert.match(await group(1).innerText(), /starts on [\s\S]+finished piece/)
  await group(1).locator('.kept').scrollIntoViewIfNeeded()
  await shot('copied-kept-phone')
  const sent = await send()
  assert.deepEqual(sent.disclosure, given)
  assert.deepEqual([sent.choices[0].scope.startsAt, sent.choices[0].scope.edits], [starts, ['verbatim', 'exact_confirmation']])
})
