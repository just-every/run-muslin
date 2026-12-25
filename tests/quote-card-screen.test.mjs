import assert from 'node:assert/strict'
import test from 'node:test'
import { screen } from './studio-screen.mjs'
import { fixture, origin } from './studio-worker.mjs'

// Run after pnpm run build. From a customer's answer to finished quote cards, and from their withdrawal to closed ones.
const answer = 'We filled eleven empty slots in the first month.\r\nNobody had to pick up the phone twice, says Zoë from Kraków.'
const name = 'Dana Okafor'
const scope = (channel, edits) => ({ purpose: 'Launch', territory: 'Worldwide', audience: 'Public', channel, publisher: origin, edits,
  attribution: 'Dana Okafor, Brightline HVAC', disclosure: 'Dana received a free month.' })

async function answered(f, choices, text = answer) {
  const { requestId, linkId } = await f.native('proof.request.prepare', { key: 'dana', participant: { name, contact: 'dana@brightline.example.test' }, prompts: ['What changed?'],
    recordingTerms: 'Private until you choose a use.', choices: choices.map(([channel, ...edits]) => ({ id: channel, language: `You may use this on ${channel}.`, scope: scope(channel, edits) })) })
  const link = new URL((await f.native('proof.request.packet', { requestId, linkId })).packet.url)
  const post = async (path, body) => {
    const response = await f.request(link.pathname + '/' + path, { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, body: { name, ...body } })
    assert.ok(response.ok, path + ' ' + response.status)
  }
  await post('answer', { outcome: 'returned', recordingAccepted: true, choices: choices.map(([channel]) => channel), text })
  return { withdraw: choice => post('withdraw', { key: 'stop', choice, type: 'withdraw' }) }
}
const shot = (tab, part) => process.env.QUOTE_SHOT && tab.screenshot({ path: process.env.QUOTE_SHOT + part + '.png', fullPage: !part.startsWith('dialog') })

test('an exact part of an answer becomes a card in every shape, and closes when the customer takes it back', async t => {
  const f = await fixture(t)
  await f.upgradeSchema()
  await f.native('company.name', { name: 'Tidewater' })
  const dana = await answered(f, [['website', 'verbatim', 'excerpt', 'technical'], ['organic', 'verbatim', 'technical'], ['paid', 'verbatim']])
  const tab = await screen(t, f, process.env.QUOTE_PHONE ? { width: 390, height: 844 } : {})
  const inspect = async () => {
    await tab.goto(origin + '/app?view=stories')
    await tab.getByRole('button', { name: 'Inspect request: ' + name }).click()
    await tab.locator('dialog').getByText('No quote card for paid ads').waitFor()
  }
  await inspect()
  assert.match(await tab.locator('dialog').innerText(),
    /No quote card for paid ads: Dana Okafor did not allow their words to be shown as a picture of the words, or changed only in size, sound level or file type\. Ask them for that in a new request\./)
  await shot(tab, 'dialog-inspect')

  await tab.getByRole('button', { name: 'Make a quote card for your website' }).click()
  const dialog = tab.locator('dialog')
  await dialog.getByRole('heading', { name: 'Make a quote card' }).waitFor()
  assert.equal(await dialog.getByLabel('Your brand name').inputValue(), 'Tidewater')
  // A mark that starts inside a word takes the whole word. The words themselves cannot be typed over.
  await dialog.getByLabel('Their words').evaluate(box => {
    if (!box.readOnly) throw Error('The words can be changed')
    box.setSelectionRange(box.value.indexOf('obody'), box.value.indexOf('wice,'))
  })
  await dialog.getByRole('button', { name: 'Use only the marked part' }).click()
  assert.equal(await dialog.locator('blockquote').innerText(), '“Nobody had to pick up the phone twice”')
  await dialog.getByLabel('Your brand name').fill('Tidewater Planner')
  await dialog.getByLabel('Brand colour').fill('#0b6e99')
  await shot(tab, 'dialog-make')
  await dialog.getByRole('button', { name: 'Make cards' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await tab.waitForLoadState('networkidle')
  await shot(tab, 'made')
  const { cuts, briefs, assets } = await f.native('studio', {})
  assert.deepEqual(cuts.map(cut => cut.format).sort(), ['landscape', 'portrait', 'square'])
  for (const cut of cuts) {
    assert.equal(cut.alt, 'Nobody had to pick up the phone twice · Dana received a free month. · Dana Okafor, Brightline HVAC')
    assert.equal(cut.mime, 'image/png')
    assert.deepEqual(cut.use.edits, ['excerpt', 'technical'])
  }
  assert.deepEqual([briefs.length, assets.length], [1, 1])

  // Without a yes to parts only the whole words are offered. The brand is known by now and no second brief is kept.
  await inspect()
  await tab.getByRole('button', { name: 'Make a quote card for posts you do not pay for' }).click()
  await dialog.getByRole('heading', { name: 'Make a quote card' }).waitFor()
  assert.match(await dialog.innerText(), /They allowed their words only whole\. To use a part, ask them in a new request to allow their words in parts\./)
  assert.equal(await dialog.getByRole('button', { name: 'Use only the marked part' }).count(), 0)
  assert.deepEqual([await dialog.getByLabel('Your brand name').inputValue(), await dialog.getByLabel('Brand colour').inputValue()], ['Tidewater Planner', '#0b6e99'])
  await dialog.getByLabel('Square').uncheck()
  await dialog.getByRole('button', { name: 'Make cards' }).click()
  await dialog.waitFor({ state: 'hidden' })
  const all = await f.native('studio', {})
  assert.deepEqual([all.cuts.length, all.briefs.length], [5, 1])
  assert.deepEqual(all.cuts.filter(cut => cut.use.channel === 'organic').map(cut => cut.format).sort(), ['landscape', 'portrait'])

  const page = async use => (await f.native('placement.publish', { cutId: all.cuts.find(cut => cut.use.channel === use).id, destination: use + ' page', controller: 'Web desk' })).url
  const site = await page('website'), post = await page('organic')
  assert.equal((await f.request(site)).status, 200)

  // The owner writes down a copy on another site with its address, and takes the link of their own page with them.
  const { id: cutId, use: { assetIds: [assetId] } } = all.cuts.find(cut => cut.use.channel === 'website')
  await tab.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin })
  await tab.goto(`${origin}/app?view=variants&source=${assetId}&cut=${cutId}`)
  await tab.getByRole('button', { name: 'Destination options' }).first().click()
  await tab.getByRole('button', { name: 'Log external copy' }).click()
  await dialog.getByLabel('Destination (the customer reads it on their page)').fill('Partner blog')
  await dialog.getByLabel('Recipient or custodian').fill('Kim Partner')
  await dialog.getByLabel('Its web address').fill('https://bsky.app/profile/kimpartner/post/abc')
  await dialog.getByRole('button', { name: 'Log external copy' }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal((await f.native('studio', {})).placements.find(p => p.destination === 'Partner blog').url, 'https://bsky.app/profile/kimpartner/post/abc')
  // The card goes by the customer it is from, and a link that is up is not marked as something to act on.
  const own = tab.locator('.placement', { hasText: 'website page' })
  await tab.getByRole('heading', { name: 'Dana Okafor · quote card' }).waitFor()
  await own.locator('.pill.ok', { hasText: 'link works' }).waitFor()
  await own.getByRole('button', { name: 'Copy link' }).click()
  await own.getByRole('button', { name: 'Link copied' }).waitFor()
  assert.equal(await tab.evaluate(() => navigator.clipboard.readText()), origin + site)
  await shot(tab, 'places')

  await dana.withdraw('website')
  assert.equal((await f.request(site)).status, 410)
  assert.equal((await f.request(post)).status, 200)
  // What is left to do can be done right where the withdrawal is told.
  await tab.goto(origin + '/app?view=stories')
  const left = tab.locator('#withdrawn .placement', { hasText: 'Partner blog' })
  await left.getByRole('button', { name: 'Record request' }).click()
  await dialog.getByLabel('What you asked Kim Partner, how and when').fill('Asked by phone today')
  await dialog.getByRole('button', { name: 'Record request' }).click()
  await left.getByText('Kim Partner was asked and has not confirmed.').waitFor()
  await shot(tab, 'left')
  await left.getByRole('button', { name: 'Record removal' }).click()
  await dialog.getByLabel('Confirmation from Kim Partner').fill('Gone since noon')
  await dialog.getByRole('button', { name: 'Record removal' }).click()
  await left.waitFor({ state: 'detached' })
})

test('words too long for a card are said to be, with the way out the customer left open', async t => {
  const f = await fixture(t)
  await f.upgradeSchema()
  await answered(f, [['website', 'verbatim', 'excerpt', 'technical'], ['organic', 'verbatim', 'technical'], ['paid', 'exact_confirmation', 'technical']], 'We plan every crew in one place now. '.repeat(20).trim())
  const tab = await screen(t, f), dialog = tab.locator('dialog')
  for (const [channel, said] of [['your website', /A card holds up to 512 characters, and these are 739\. Mark a shorter part\./], ['posts you do not pay for', /They allowed only the whole words, so these do not fit on a card\./]]) {
    await tab.goto(origin + '/app?view=stories')
    await tab.getByRole('button', { name: 'Inspect request: ' + name }).click()
    await dialog.getByText('No quote card for paid ads: Dana Okafor wants to confirm the finished piece first.').waitFor()
    await tab.getByRole('button', { name: 'Make a quote card for ' + channel }).click()
    await dialog.getByLabel('Your brand name').fill('Tidewater Planner')
    await dialog.getByRole('button', { name: 'Make cards' }).click()
    await dialog.getByRole('alert').filter({ hasText: said }).waitFor()
  }
  assert.equal((await f.native('studio', {})).cuts.length, 0)
})
