import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { stops, studio, use as campaign } from './ending-studio.mjs'
import { pages } from './studio-page.mjs'
import { screen } from './studio-screen.mjs'
import { fixture, origin, sha } from './studio-worker.mjs'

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

const desk = { destination: 'Window ads', controller: 'Lake Desk' }
const choices = ['website', 'organic', 'paid'].map(channel => ({
  id: channel, language: 'Use my words for the launch on ' + channel,
  scope: { ...campaign, channel, attribution: name, edits: ['verbatim', 'technical'],
    ...channel === 'paid' && { handoffs: ['Window ads/Lake Desk'] } },
}))

test('a second download for the same desk still needs its own removal after only paid use ends', async t => {
  // To check an upgrade and paused reversal, point MUSLIN_DOWNLOAD_PARENT at 0.1.36's saved dist/server.
  const f = await studio(t, {}), previous = process.env.MUSLIN_DOWNLOAD_PARENT
  if (previous) await f.start(previous)
  const story = await f.answered('window', choices)
  const website = await f.share(await story.make('website')), organic = await f.share(await story.make('organic'))
  const paid = await story.make('paid'), ad = await f.share(paid)
  const payload = { cutId: paid.id, ...desk }
  const download = () => f.request('/api/studio/download', { body: payload, headers: { Cookie: f.cookie } })
  const find = () => f.tool('placement.find', { requestId: story.requestId })
  const files = async () => (await find()).items.filter(p => p.kind === 'download')
  const digest = async response => sha(Buffer.from(await response.arrayBuffer()))
  assert.equal(await digest(await download()), paid.digest)
  const [first] = await files()
  const receipt = 'Lake Desk confirmed removal of the first file'
  await f.tool('placement.reconcile', { placementId: first.id, custodianReceipt: receipt })

  // The same POST from a studio without a retry key still issues a real file.
  await f.start()
  const response = await download()
  assert.equal(response.status, 200)
  assert.equal(await digest(response), paid.digest)
  const copies = await files()
  assert.deepEqual(copies.map(p => p.status), ['delivered', 'removed'])
  const [second, original] = copies
  assert.notEqual(second.id, first.id)
  assert.deepEqual([original.id, original.evidence], [first.id, receipt])
  assert.deepEqual([second.cutId, second.grantIds, second.digest], [paid.id, paid.grantIds, paid.digest])
  assert.equal(response.headers.get('x-muslin-placement-id'), second.id)
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename="' + paid.id + '-' + second.id + '.html"')

  await story.withdraw('paid')
  assert.equal((await download()).status, 410)
  assert.equal(await f.status(ad.url), 410)
  await f.tool('placement.remove', { placementId: ad.id })
  const asked = await f.tool('placement.remove', { placementId: second.id, request: 'Asked Lake Desk about the second file' })
  assert.equal(asked.status, 'removal requested')
  const owner = await f.tool('placement.find', { overview: true })
  assert.equal(owner.new.takenBack[0].stillUp, 1)
  // Another operator can find the work from the overview without access to the private request.
  const issue = await f.pair()
  const other = await issue('studio:read', true)
  const check = async () => {
    const report = await f.tool('placement.find', { overview: true }, other)
    assert.deepEqual(report.mustComeDown.map(p => [p.placementId, p.place, p.looksAfter]), [[second.id, desk.destination, desk.controller]])
    const [open] = (await find()).openWithdrawals
    assert.deepEqual(open.left.map(p => [p.placementId, p.status]), [[second.id, 'removal requested']])
    assert.deepEqual(open.stillAllowed.sort(), [website.id, organic.id].sort())
    for (const link of [website, organic]) assert.equal(await digest(await f.request(link.url)), link.digest)
  }
  if (previous) { await f.start(previous); await check() }
  await f.start()
  await check()
  const outside = await f.tool('placement.find', { copies: 'external', horizon: new Date(Date.now() + 86400000).toISOString() })
  assert.deepEqual(outside.items.map(p => [p.id, p.status, p.removal]), [[second.id, 'withdrawn', 'requested']])
  assert.equal(outside.retired, 1)
  await f.tool('placement.reconcile', { placementId: second.id, custodianReceipt: 'Lake Desk confirmed the second file is gone' })
  assert.equal((await find()).openWithdrawals, undefined)
  assert.deepEqual((await files()).map(p => [p.id, p.removal, p.evidence]), [
    [second.id, 'custodian_confirmed', 'Lake Desk confirmed the second file is gone'], [first.id, 'custodian_confirmed', receipt],
  ])
})

test('retrying a lost download keeps one file, opening Download again gives a separately traceable copy', async t => {
  const f = await studio(t, {})
  const story = await f.answered('leaflet', choices.map(c => c.id === 'paid' ? { ...c, scope: { ...c.scope, endsAt: stops(20) } } : c))
  const brief = await f.tool('brief.save', { brand: 'Mug shop', product: 'Mugs', colour: '#483366', hook: 'New mugs', cta: 'See the range',
    claimEvidence: 'The mug catalogue', channel: 'paid', purpose: campaign.purpose, audience: campaign.audience })
  const cut = await f.tool('variant.make', { ...campaign, channel: 'paid', assetId: story.assetId, briefId: brief.id, format: 'contribution', cardFormat: 'square' })
  const tab = await screen(t, f), dialog = tab.locator('dialog')
  const open = async () => {
    await tab.goto(origin + '/app?view=edit&source=' + story.assetId + '&cut=' + cut.id)
    await tab.getByRole('button', { name: 'Destination options' }).click()
    await tab.getByRole('button', { name: 'Download' }).click()
    await dialog.getByLabel('Destination').fill(desk.destination)
    await dialog.getByLabel('Recipient or custodian').fill(desk.controller)
  }
  const press = () => dialog.getByRole('button', { name: 'Download' }).click()
  const save = async () => {
    const [file] = await Promise.all([tab.waitForEvent('download'), press()])
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(sha(await readFile(await file.path())), cut.digest)
    const id = file.suggestedFilename().slice(cut.id.length + 1, -4)
    assert.match(id, /^[a-f0-9]{40}$/)
    await tab.locator('#desk .placement', { hasText: id }).waitFor()
    return id
  }
  const files = async () => (await f.tool('placement.find', { requestId: story.requestId })).items
  let firstRequest
  const retry = change => f.request('/api/studio/download', { body: { ...firstRequest, ...change }, headers: { Cookie: f.cookie } })
  // The Worker already issued the file when the browser lost the reply.
  await tab.route('**/api/studio/download', async route => {
    firstRequest = route.request().postDataJSON()
    await (await retry()).arrayBuffer()
    await route.abort()
  }, { times: 1 })
  await open()
  await press()
  await dialog.getByRole('alert').filter({ hasText: /.+/ }).waitFor()
  const [issued] = await files()
  await f.start()
  const first = await save()
  assert.deepEqual([first, (await files()).length], [issued.id, 1])
  assert.equal((await retry({ campaignId: 'different' })).status, 409)
  await tab.locator('#desk .placement', { hasText: first }).getByRole('button', { name: 'Record request' }).click()
  await dialog.getByLabel('What you asked').fill('Asked Lake Desk to remove just the first file.')
  await dialog.getByRole('button', { name: 'Record request' }).click()
  await dialog.waitFor({ state: 'hidden' })
  const stopped = await retry()
  assert.equal(stopped.status, 409)
  assert.match((await stopped.json()).error, /requested and still unconfirmed/)
  await open()
  const second = await save()
  assert.notEqual(first, second)
  assert.deepEqual((await files()).map(p => [p.id, p.status]), [[second, 'delivered'], [first, 'removal requested']])

  // A colleague returning after expiry has the ID from the file name and the desk's confirmation for only the first file.
  await f.on(22)
  await f.pair()
  const back = await screen(t, f, { headers: { Cookie: await f.sessionFor('admin') } })
  await back.goto(origin + '/app')
  const left = id => back.locator('#ending .placement', { hasText: id })
  await left(second).getByText('removal required').waitFor()
  await left(first).getByRole('button', { name: 'Record removal' }).click()
  const confirm = back.locator('dialog')
  assert.ok((await confirm.innerText()).includes(first))
  await confirm.getByLabel('Confirmation from Lake Desk').fill('Lake Desk removed the first file only.')
  await confirm.getByRole('button', { name: 'Record removal' }).click()
  await left(first).waitFor({ state: 'detached' })
  await left(second).getByText('removal required').waitFor()
  assert.deepEqual((await f.daily())[0].left.map(p => p.placementId), [second])
  const { places } = await story.page('view')
  assert.deepEqual(places.map(p => p.state), ['to_remove', 'removed'])
  for (const privateDetail of [desk.controller, first, second]) assert.ok(!JSON.stringify(places).includes(privateDetail))
})
