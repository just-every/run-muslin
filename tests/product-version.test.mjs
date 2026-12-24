import assert from 'node:assert/strict'
import test from 'node:test'
import { PNG } from 'pngjs'
import { screen } from './studio-screen.mjs'
import { fixture, origin, swatch } from './studio-worker.mjs'

// Run after pnpm run build. Which product version each place shows, for the owner and for an agent.
const site = { channel: 'website', publisher: origin, purpose: 'Launch', territory: 'Worldwide', audience: 'Public' }
const png = new PNG({ width: 40, height: 40 })
png.data.fill(200)
const picture = { name: 'board.png', mime: 'image/png', origin: 'company', rightsRef: 'Approval 7', bytesBase64: PNG.sync.write(png).toString('base64') }

test('every place says which product version it shows, and an unknown one is never taken for current', async t => {
  const f = await fixture(t)
  await f.upgradeSchema()
  const { assetId } = await swatch(f.tool)
  const [{ id: briefId }] = (await f.tool('brand.get', {})).items
  // One source with a version and one without, each in a place of its own.
  const place = async (source, destination, record) => {
    const cut = await f.tool('variant.make', { ...site, assetId: source, briefId, format: 'square', alt: 'Swatch', hook: destination })
    return (await f.tool(record ? 'placement.record' : 'placement.publish', { cutId: cut.id, destination, controller: 'Web desk' })).id
  }
  const source = { ...(await f.native('studio', {})).assets.find(asset => asset.id === assetId) }
  assert.equal(source.evidence?.environment?.build, undefined)
  const old = await place(assetId, 'Front page'), copy = await place(assetId, 'Partner site', true)
  const found = async id => Object.fromEntries((await f.tool('placement.find', {})).items.map(p => [p.id, p.shows]))[id]
  assert.deepEqual(await found(old), { versions: [], current: null, state: 'not noted', says: 'Version not noted' })

  await f.native('product.version', { assetId, version: '4.1' })
  assert.deepEqual(await found(copy), { versions: ['4.1'], current: null, state: 'no current version', says: 'shows 4.1' })
  // An agent says what is out now with its next brief. The owner can say it alone.
  const { id: _id, actor: _actor, createdAt: _at, ...brief } = (await f.native('brand.get', {}))[0]
  await f.tool('brief.save', { ...brief, currentVersion: '4.2' })
  assert.deepEqual(await found(old), { versions: ['4.1'], current: '4.2', state: 'out of date', says: 'shows 4.1, current is 4.2' })

  // A new original keeps its version. The same one sent again with another gets a note.
  const next = await f.native('asset.ingest', { ...picture, source: 'Planner board', productVersion: ' 4.2 ' })
  assert.equal(next.evidence.environment.build, '4.2')
  const again = await f.native('asset.ingest', { ...picture, source: 'Planner board', productVersion: '4.2' })
  assert.equal(again.id, next.id)
  const versions = async () => (await f.storage().prepare("SELECT COUNT(*) AS n FROM studio_records WHERE kind='product-version'").first()).n
  assert.equal(await versions(), 1)
  await f.native('asset.ingest', { ...picture, source: 'Planner board', productVersion: '4.3' })
  assert.equal(await versions(), 2)
  await f.native('asset.ingest', { ...picture, source: 'Planner board', productVersion: '4.2' })
  // Facts that came with it are the same facts when they come again.
  const facts = { ...picture, source: 'Settings page', productVersion: '4.2', evidence: { environment: { url: 'https://brightline-hvac.com' } } }
  const [once, twice] = [await f.native('asset.ingest', facts), await f.native('asset.ingest', facts)]
  assert.equal(twice.id, once.id)
  assert.deepEqual(twice.evidence, { environment: { url: 'https://brightline-hvac.com', build: '4.2' } })
  // A build that came with it is kept as it was sent, and the version is noted beside it.
  const built = { ...picture, source: 'Nightly board', productVersion: '4.2', evidence: { environment: { build: 'abc123' } } }, noted = await versions()
  const [first, same] = [await f.native('asset.ingest', built), await f.native('asset.ingest', built)]
  assert.deepEqual([same.id, same.evidence, await versions()], [first.id, { environment: { build: 'abc123' } }, noted + 1])

  await f.native('rights.record_evidence', { assetId: next.id, holder: 'Example', terms: 'Website', evidence: 'Approval 7', channels: ['website'], publishers: [origin], purposes: ['Launch'],
    audiences: ['Public'], territories: ['Worldwide'], edits: ['crop', 'text'] })
  const fresh = await place(next.id, 'Pricing page')
  assert.equal((await found(fresh)).state, 'current')
  // A version made from several sources can have a note of its own, which counts first.
  const { cutId } = (await f.tool('placement.find', { placementId: fresh })).items[0]
  await f.native('product.version', { cutId, version: '4.0' })
  assert.equal((await found(fresh)).says, 'shows 4.0, current is 4.2')
  await f.native('product.version', { cutId, version: null })
  assert.equal((await found(fresh)).says, 'shows 4.2, the current version')
  const plain = await f.native('asset.ingest', { ...picture, source: 'Another screen' })
  await f.native('rights.record_evidence', { assetId: plain.id, holder: 'Example', terms: 'Website', evidence: 'Approval 7', channels: ['website'], publishers: [origin], purposes: ['Launch'],
    audiences: ['Public'], territories: ['Worldwide'], edits: ['crop', 'text'] })
  const unknown = await place(plain.id, 'Help centre')
  assert.equal((await found(unknown)).state, 'not noted')

  // A customer's written words show no product, on a card or as a page.
  const { requestId, linkId } = await f.native('proof.request.prepare', { key: 'dana', participant: { name: 'Dana Okafor', contact: 'dana@brightline.example.test' }, prompts: ['What changed?'],
    recordingTerms: 'Private until you choose a use.', choices: [{ id: 'site', language: 'You may use this on your website.', scope: { ...site, edits: ['verbatim', 'technical'], attribution: 'Dana Okafor' } }] })
  const link = new URL((await f.native('proof.request.packet', { requestId, linkId })).packet.url)
  const answer = await f.request(link.pathname + '/answer', { headers: { Authorization: 'Bearer ' + link.hash.slice(1) },
    body: { name: 'Dana Okafor', outcome: 'returned', recordingAccepted: true, choices: ['site'], text: 'We filled eleven empty slots.' } })
  assert.equal(answer.ok, true)
  const { response: { receiptId } } = await f.native('proof.response.read', { requestId })
  const { sourceId } = await f.native('proof.source.attach', { requestId, receiptId, key: 'words' })
  const words = await f.native('asset.ingest', { requestId, sourceId, receiptId })
  for (const card of [{}, { cardFormat: 'square', briefId }]) {
    const cut = await f.native('variant.make', { ...site, assetId: words.id, format: 'contribution', ...card })
    const { id } = await f.native('placement.publish', { cutId: cut.id, destination: card.cardFormat ? 'Quote card' : 'Quote page', controller: 'Web desk' })
    assert.deepEqual(await found(id), { versions: [], current: '4.2', state: 'no product', says: 'Shows no product' })
  }

  const tab = await screen(t, f, process.env.VERSION_PHONE ? { width: 390, height: 844 } : {})
  await tab.goto(origin + '/app?view=all')
  const summary = tab.locator('.product-versions')
  await summary.getByText('1 of 4 places shows 4.2 · 2 out of date · 1 without a noted version').waitFor()
  const quote = tab.locator('.placement', { hasText: 'Quote card' })
  assert.equal(await quote.count(), 1)
  assert.doesNotMatch(await quote.innerText(), /version not noted|note version/i)
  if (process.env.VERSION_SHOT) await tab.screenshot({ path: process.env.VERSION_SHOT + '-all.png', fullPage: true })
  await summary.getByRole('button', { name: 'Out of date · 2' }).click()
  const rows = tab.locator('.placement:visible')
  assert.equal(await rows.count(), 2)
  for (const row of await rows.all()) assert.match(await row.innerText(), /Shows 4\.1, current is 4\.2/)
  if (process.env.VERSION_SHOT) await tab.screenshot({ path: process.env.VERSION_SHOT + '-old.png' })
  await summary.getByRole('button', { name: 'Version not noted · 1' }).click()
  await rows.getByRole('button', { name: 'Note version' }).click()
  await tab.getByLabel('Product version or build').fill('4.2')
  if (process.env.VERSION_SHOT) await tab.screenshot({ path: process.env.VERSION_SHOT + '-note.png' })
  await tab.getByRole('button', { name: 'Save' }).click()
  await summary.getByText('2 of 4 places show 4.2 · 2 out of date').waitFor()

  // A removed place does not count, and a new current version turns the others.
  await f.tool('placement.remove', { placementId: old })
  assert.equal((await found(old)).state, 'removed')
  await tab.reload()
  await summary.getByRole('button', { name: 'Change current version' }).click()
  await tab.getByLabel('The version that is out now').fill('4.1')
  await tab.getByRole('button', { name: 'Save' }).click()
  await summary.getByText('1 of 3 places shows 4.1 · 2 out of date').waitFor()

  // Taking a note back makes it unknown again. Erasing a source takes its notes along.
  await f.native('product.version', { assetId: plain.id, version: '' })
  assert.equal((await found(unknown)).state, 'not noted')
  await f.native('placement.remove', { placementId: unknown })
  await f.native('proof.erase', { assetId: plain.id })
  assert.equal((await f.storage().prepare("SELECT COUNT(*) AS n FROM studio_records WHERE kind='product-version' AND json_extract(body,'$.assetId')=?").bind(plain.id).first()).n, 0)
})
