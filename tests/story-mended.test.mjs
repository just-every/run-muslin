import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { screen } from './studio-screen.mjs'
import { fixture, origin } from './studio-worker.mjs'

// Run after pnpm run build. What no link could show is said before and after a request is prepared, and mended in a copy of it.
const name = 'Dana Okafor', contact = 'dana@brightline.example.test', noLink = /Even after a yes, no link of Muslin could show/
const day = 86_400_000, end = new Date(Date.now() + 40 * day).toISOString().slice(0, 10) + 'T00:00:00.000Z'
const scope = { publisher: 'Tidewater', purpose: 'Launch', channel: 'website', territory: 'Worldwide', audience: 'Public', edits: ['verbatim', 'technical'], attribution: 'Dana Okafor, Brightline HVAC', disclosure: 'Dana received a free month.' }

async function studio(t, viewport) {
  const f = await fixture(t)
  await f.upgradeSchema()
  await f.native('company.name', { name: 'Tidewater' })
  const tab = await screen(t, f, viewport), dialog = tab.locator('dialog'), prepared = []
  tab.on('request', asked => { if (asked.url().endsWith('/proof.request.prepare')) prepared.push(asked.postDataJSON()) })
  return { f, tab, dialog, prepared, press: label => dialog.getByRole('button', { name: label, exact: true }).click(),
    inspect: async () => { await tab.goto(origin + '/app?view=stories'); await tab.getByRole('button', { name: 'Inspect request: ' + name }).first().click() },
    shot: part => process.env.MENDED_SHOTS && tab.screenshot({ path: join(process.env.MENDED_SHOTS, part + '.png') }) }
}
const ask = (f, more) => f.native('proof.request.prepare', { key: 'dana', participant: { name, contact }, prompts: ['What changed?', 'Who noticed first?'], filmingNotes: 'By the vans.',
  recordingTerms: 'Private until you choose a use.', ...more })

test('an audience no link can check is said at once, and the prepared request can be cancelled where it stands', async t => {
  const { tab, dialog, prepared, press, shot } = await studio(t, { width: 390, height: 844 })
  await tab.goto(origin + '/app')
  await tab.getByText('+', { exact: true }).click()
  await tab.getByRole('button', { name: 'Collect a story' }).click()
  for (const [label, value] of [['Participant name', name], ['Participant email', contact], ['Name to show beside their words', name]]) await dialog.getByLabel(label).fill(value)
  await press('Continue')
  await dialog.getByLabel('Terms for recording').fill('Private until you choose a use.')
  await press('Continue')
  await dialog.getByLabel('What for').fill('Launch')
  assert.deepEqual(await dialog.getByLabel('To whom').locator('option').allInnerTexts(), ['Everybody', 'Only people in this studio', 'Somebody else'])
  assert.equal(await dialog.getByLabel('Who exactly').count(), 0)
  await dialog.getByLabel('To whom').selectOption('Somebody else')
  await dialog.getByText('No link of Muslin can be used for this, even after a yes').waitFor()
  await dialog.getByLabel('Who exactly').fill('Our dealers')
  await shot('audience-phone')
  await press('Review')
  assert.match(await dialog.locator('.review').innerText(), /Use 1: Who exactly[\s\S]*?Our dealers\s+No link of Muslin can be used for this/)
  await press('Prepare private packet')
  await dialog.getByText(noLink).waitFor()
  assert.equal(prepared[0].choices[0].scope.audience, 'Our dealers')
  await shot('prepared-phone')
  await press('Cancel this request')
  await dialog.waitFor({ state: 'hidden' })
  await tab.goto(origin + '/app?view=stories')
  await tab.getByText('Cancelled, never mailed').waitFor()
})

test('what no link could show stands beside the mail until it is mended in a copy', async t => {
  const { f, tab, dialog, prepared, press, inspect, shot } = await studio(t)
  const asked = await ask(f, { choices: [
    { id: 'website', language: 'Show it to our visitors.', scope: { ...scope, audience: 'Anyone who visits our website' } },
    { id: 'paid', language: 'Show it in ads.', scope: { ...scope, channel: 'paid', edits: ['verbatim', 'excerpt'], endsAt: end, handoffs: ['Google Ads/Tidewater'] } },
  ] })
  // The advice can be followed in the studio and by an agent.
  assert.match(asked.managedIssues[0].issue, /not for “Anyone who visits our website”\. If the holder agrees, record a new permission with the audience Public, or ask the customer for it in a new request\. Then make the version again/)
  await inspect()
  await dialog.getByText(noLink).waitFor()
  assert.match(await dialog.innerText(), /could show “website”\.[\s\S]+copy this into a new request and correct it there\. Then cancel this one\./)
  await shot('inspect')
  await press('Copy into a new request')
  await dialog.getByRole('heading', { name: 'Collect a story' }).waitFor()
  assert.deepEqual([await dialog.getByLabel('Participant name').inputValue(), await dialog.getByLabel('Participant email').inputValue()], [name, contact])
  await press('Continue')
  await press('Continue')
  assert.equal(await dialog.getByLabel('Who exactly').inputValue(), 'Anyone who visits our website')
  await shot('copied')
  await dialog.getByLabel('To whom').first().selectOption('Everybody')
  await press('Review')
  await press('Prepare private packet')
  await dialog.getByText('For ' + contact + ' alone').waitFor()
  await dialog.locator('.mailing h3').waitFor()
  assert.equal(await dialog.getByText(noLink).count(), 0)
  // Nothing was typed but the one thing that was wrong.
  const { key, ...copied } = prepared[0]
  assert.deepEqual(copied, { participant: { name, contact }, prompts: ['What changed?', 'Who noticed first?'], filmingNotes: 'By the vans.', recordingTerms: 'Private until you choose a use.', choices: [
    { id: 'website', language: 'Show it to our visitors.', scope: { ...scope } },
    { id: 'paid', language: 'Show it in ads.', scope: { ...scope, channel: 'paid', edits: ['verbatim', 'excerpt'], endsAt: end, handoffs: ['Google Ads/Tidewater'] } },
  ] })
})

test('the list says that everything was taken back', async t => {
  const { f, tab, dialog, inspect } = await studio(t)
  const { packet } = await ask(f, { choices: [{ id: 'website', language: 'On your website.', scope }] }), link = new URL(packet.url)
  const post = (path, body) => f.request(link.pathname + '/' + path, { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, body: { name, ...body } })
  assert.equal((await post('answer', { outcome: 'returned', recordingAccepted: true, choices: ['website'], text: 'The vans leave on time now.' })).status, 200)
  const row = tab.locator('#stories .tools')
  await tab.goto(origin + '/app?view=stories')
  assert.match(await row.innerText(), /Answered/)
  assert.equal((await post('withdraw', { key: 'all', choice: 'private_intake', type: 'withdraw' })).status, 200)
  await inspect()
  assert.match(await row.innerText(), /Took everything back/)
  await dialog.getByText(name + ' · everything taken back').waitFor()
})

test('the list says that a customer asked to allow less, until they take everything back', async t => {
  const { f, tab, dialog, inspect } = await studio(t)
  const { packet } = await ask(f, { choices: [{ id: 'website', language: 'On your website.', scope }] }), link = new URL(packet.url)
  const post = async (path, body) => assert.equal((await f.request(link.pathname + '/' + path, { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, body: { name, ...body } })).status, 200)
  await post('answer', { outcome: 'returned', recordingAccepted: true, choices: ['website'], text: 'The vans leave on time now.' })
  await post('withdraw', { key: 'less', choice: 'private_intake', type: 'narrow', note: 'Only until May.' })
  const row = tab.locator('#stories .tools')
  await inspect()
  assert.match(await row.innerText(), /Asked to allow less/)
  await dialog.getByText(name + ' · asked to allow less').waitFor()
  await post('withdraw', { key: 'all', choice: 'private_intake', type: 'withdraw' })
  await inspect()
  assert.match(await row.innerText(), /Took everything back/)
  await dialog.getByText(name + ' · everything taken back').waitFor()
})
