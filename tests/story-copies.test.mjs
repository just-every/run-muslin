import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { pages } from './studio-page.mjs'
import { screen } from './studio-screen.mjs'
import { fixture, origin } from './studio-worker.mjs'

// Run after pnpm run build. The customer says who else may get the file, and a card of their words is downloaded for exactly that.
const name = 'Dana Okafor', contact = 'dana@brightline.example.test', words = 'We filled eleven empty slots.'

test('of two yeses to one use a card keeps the name, the notice and the file rights of the one it was made for', async t => {
  const f = await fixture(t)
  await f.upgradeSchema()
  const paid = { purpose: 'Launch', territory: 'Worldwide', audience: 'Public', channel: 'paid', publisher: origin, edits: ['verbatim', 'technical'], attribution: name, disclosure: '' }
  const [narrow, wide] = [{ ...paid, disclosure: 'Dana received a gift.', handoffs: ['Google Ads/Kim Partner'], endsAt: new Date(Math.ceil(Date.now() / 86_400_000 + 40) * 86_400_000).toISOString() }, paid]
  const { requestId, linkId } = await f.native('proof.request.prepare', { key: 'two', participant: { name, contact: 'dana@brightline.example.test' }, prompts: ['What changed?'], recordingTerms: 'Private until you choose a use.',
    choices: [{ id: 'paid', language: 'In ads, as a file too.', scope: narrow }, { id: 'paid-2', language: 'In ads.', scope: wide }] })
  const link = new URL((await f.native('proof.request.packet', { requestId, linkId })).packet.url)
  const answer = await f.request(link.pathname + '/answer', { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, body: { name, outcome: 'returned', recordingAccepted: true, choices: ['paid', 'paid-2'], text: words } })
  const { response: { receiptId } } = await f.native('proof.response.read', { requestId })
  assert.equal(answer.status, 200)
  const { sourceId } = await f.native('proof.source.attach', { requestId, receiptId, key: 'original' })
  const { id: assetId } = await f.native('asset.ingest', { requestId, sourceId, receiptId, medium: 'text' })
  const download = async cutId => {
    const answer = await f.request('/api/studio/download', { headers: { Cookie: f.cookie }, body: { cutId, destination: 'Google Ads', controller: 'Kim Partner' } })
    return [answer.status, answer.ok ? '' : (await answer.json()).error]
  }
  // The studio names the yes it shows. A call that names none gets the first, as before.
  for (const [scope, said, status] of [[narrow, narrow.disclosure, 200], [wide, '', 403], [use(paid), narrow.disclosure, 200]]) {
    const cut = await f.native('variant.make', { ...scope, assetId, format: 'contribution' })
    const [got, why] = await download(cut.id)
    assert.deepEqual([cut.disclosure.includes('gift'), got], [!!said, status])
    if (got === 403) assert.match(why, /Another yes from Dana Okafor \(In ads, as a file too\) covers it\. In Stories, open their request/)
  }
})
const use = ({ purpose, territory, audience, channel, publisher }) => ({ purpose, territory, audience, channel, publisher })

test('a card for paid ads is downloaded for the place and the person the customer allowed, and for no other', async t => {
  const f = await fixture(t)
  await f.upgradeSchema()
  await f.native('company.name', { name: 'Tidewater' })
  const tab = await screen(t, f), dialog = tab.locator('dialog'), press = label => dialog.getByRole('button', { name: label, exact: true }).click()
  const shot = part => process.env.COPIES_SHOTS && tab.screenshot({ path: join(process.env.COPIES_SHOTS, part + '.png') })
  await tab.goto(origin + '/app')
  await tab.getByText('+', { exact: true }).click()
  await tab.getByRole('button', { name: 'Collect a story' }).click()
  for (const [label, value] of [['Participant name', name], ['Participant email', contact], ['Name to show beside their words', name]]) await dialog.getByLabel(label).fill(value)
  await press('Continue')
  await dialog.getByLabel('Terms for recording').fill('Private until you choose a use.')
  await press('Continue')
  await dialog.getByLabel('What for').fill('Launch')
  const part = dialog.getByRole('group', { name: 'Who else may get the file' })
  assert.match(await part.innerText(), /Links of Muslin need none of this/)
  await dialog.getByLabel('Where').first().selectOption('paid')
  assert.match(await part.innerText(), /An ad needs the file itself/)
  // A pair that is not needed goes again. One with a / in it would read as another pair.
  await press('Add who gets the file')
  await press('Add who gets the file')
  await dialog.getByRole('button', { name: 'Remove who gets the file, 2' }).click()
  await dialog.getByLabel('Where the file goes').fill('Google/Ads')
  await dialog.getByLabel('Who gets it').fill('Kim Partner')
  await press('Review')
  assert.match(await dialog.locator('.review').innerText(), /Use 1: Where the file goes[\s\S]*?Leave out the \//)
  await dialog.getByRole('button', { name: 'Edit Use 1: Where the file goes' }).click()
  await part.getByLabel('Where the file goes').fill('Google Ads')
  await shot('form')
  await tab.setViewportSize({ width: 390, height: 844 })
  await part.getByRole('button', { name: 'Add who gets the file' }).scrollIntoViewIfNeeded()
  await shot('copies-phone')
  await tab.setViewportSize({ width: 1280, height: 900 })
  await press('Review')
  await press('Prepare private packet')
  await dialog.getByText('For ' + contact + ' alone').waitFor()

  const link = new URL(await dialog.getByLabel('Private link').inputValue())
  const post = async (path, body) => assert.equal((await f.request(link.pathname + '/' + path, { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, body: { name, ...body } })).status, 200)
  // The customer reads the pair in the mail and on their page before they say yes.
  const [{ id: requestId }] = (await f.native('studio', {})).requests
  const { links } = await f.native('proof.request.status', { requestId })
  assert.match((await f.native('proof.request.packet', { requestId, linkId: links[0].id })).packet.body, /Google Ads\/Kim Partner/)
  const page = await (await pages(t, f))(link.href, { viewport: { width: 390, height: 844 } })
  await page.getByRole('button', { name: 'Open private request' }).click()
  await page.getByText('Google Ads/Kim Partner').waitFor()
  assert.match(await page.locator('#content').innerText(), /Who else gets the file\s+Google Ads\/Kim Partner/)
  await post('answer', { outcome: 'returned', recordingAccepted: true, choices: ['paid'], text: words })

  await tab.goto(origin + '/app?view=stories')
  await tab.getByRole('button', { name: 'Inspect request: ' + name }).click()
  await dialog.getByText('Who else may get the file: Google Ads/Kim Partner').waitFor()
  await press('Make a quote card for paid ads')
  await dialog.getByRole('button', { name: 'Make cards' }).click()
  await dialog.waitFor({ state: 'hidden' })
  const { cuts } = await f.native('studio', {}), cutId = cuts[0].id
  const download = (destination, controller) => f.request('/api/studio/download', { body: { cutId, destination, controller }, headers: { Cookie: f.cookie } })
  const allowed = await download('Google Ads', 'Kim Partner')
  assert.deepEqual([allowed.status, allowed.headers.get('content-type')], [200, 'image/png'])
  await allowed.arrayBuffer()
  for (const pair of [['Google Ads', 'Somebody else'], ['Partner newsletter', 'Kim Partner']]) {
    const refused = await download(...pair), { error } = await refused.json()
    assert.equal(refused.status, 403)
    assert.ok(error.includes(`lists "Google Ads/Kim Partner" under "Who else may get the file". This copy needs "${pair.join('/')}" there. Only Dana Okafor can allow that. In Stories, open their request, choose Copy into a new request`), error)
  }
  await post('withdraw', { key: 'stop', choice: 'paid', type: 'withdraw' })
  const over = await download('Google Ads', 'Kim Partner')
  assert.equal(over.status, 410)
  assert.match((await over.json()).error, /was taken back at .+\. Do not use this again unless Dana Okafor says yes in a new request\./)
})
