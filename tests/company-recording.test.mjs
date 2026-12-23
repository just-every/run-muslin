import assert from 'node:assert/strict'
import test from 'node:test'
import { played, recordingBrowser } from './recording-browser.mjs'
import { fixture, origin, sha } from './studio-worker.mjs'

// Run after pnpm run build. The owner records a tab with their voice, publishes it and closes it again.
const terms = { channels: ['website'], publishers: [origin], purposes: ['Launch'], audiences: ['Public'], territories: ['Worldwide'], edits: ['text'] }
const use = { channel: 'website', publisher: origin, purpose: 'Launch', territory: 'Worldwide' }
const brief = { brand: 'Brightline HVAC', product: 'Crew board', colour: '#691948', audience: 'Public', channel: 'website', purpose: 'Launch',
  claimEvidence: 'The recording itself', hook: 'Swap a shift in seconds', cta: 'See the crew board' }

/** Opens the dialog, records the demo tab for about two seconds and stops at the preview. */
async function take(studio, { voice }) {
  await studio.goto(origin + '/app')
  await studio.getByRole('button', { name: 'Add media', exact: true }).click()
  await studio.getByRole('button', { name: 'Record a demo' }).click()
  const dialog = studio.locator('dialog[open]'), microphone = dialog.getByLabel('Record my voice with the microphone')
  // Nobody is recorded with sound before they say so.
  assert.equal(await microphone.isChecked(), false)
  assert.match(await dialog.innerText(), /up to 2 minutes, 8 MB at most[\s\S]*private in this studio until you publish it/)
  if (voice) await microphone.check()
  await dialog.getByRole('button', { name: 'Choose a tab or window' }).click()
  return dialog
}
async function finish(dialog, studio) {
  await dialog.getByText(/1:5[78] left · .* of 8 MB used/).waitFor()
  await dialog.getByRole('button', { name: 'Stop recording' }).click()
  await dialog.locator('video').waitFor()
  return played(studio, dialog.locator('video'))
}
async function keep(dialog, whose) {
  await dialog.getByLabel('Whose recording is this?').selectOption(whose)
  await dialog.getByLabel('What it shows').fill('Crew board, version 4')
  await dialog.getByLabel('Who agreed').fill('Our own demo')
  await dialog.getByRole('button', { name: 'Keep this recording' }).click()
  await dialog.waitFor({ state: 'hidden' })
}

test('a company recording with a voice is published as a page that plays, and closes when its use is restricted', async t => {
  const f = await fixture(t)
  await f.upgradeSchema()
  const person = await recordingBrowser(t, f)
  const owner = await person({ Cookie: f.cookie })
  await (await owner.newPage()).goto(origin + '/demo-app')
  const studio = await owner.newPage()
  const dialog = await take(studio, { voice: true })
  await dialog.getByText('Your microphone is on').waitFor()
  const seen = await finish(dialog, studio)
  assert.ok(seen.seconds >= 1 && seen.sound && seen.width, JSON.stringify(seen))
  await keep(dialog, 'Our company made it')

  const [asset] = (await f.native('studio', {})).assets
  assert.deepEqual([asset.origin, asset.mime, asset.provenance.status], ['company', 'video/webm', 'supplied'])
  // Their word that it is theirs is no permission to publish it.
  const refused = await f.request('/api/studio/variant.make', { headers: { Cookie: f.cookie }, body: { ...use, assetId: asset.id,
    briefId: (await f.native('brief.save', brief)).id, format: 'recording', alt: 'A shift moves' } })
  assert.equal(refused.status, 403)
  const grant = await f.native('rights.record_evidence', { assetId: asset.id, holder: 'Brightline HVAC', terms: 'Our website', evidence: 'Our own demo',
    disclosure: 'The names in it are invented.', ...terms })

  await studio.goto(`${origin}/app?view=variants&source=${asset.id}`)
  await studio.getByRole('button', { name: 'Create version' }).click()
  const fill = async values => { for (const [label, value] of Object.entries(values)) await dialog.getByLabel(label, { exact: true }).fill(value) }
  await fill({ Product: 'Crew board', Title: 'Swap a shift <in> seconds', 'What it shows and says, also for people who cannot see or hear it': 'A planner moves a shift from Dana to Omar.' })
  await dialog.getByRole('button', { name: 'Continue' }).click()
  await fill({ 'Words on a button below it (optional)': 'See the crew board', 'Where the button leads, starting with https:// (optional)': 'https://brightline-hvac.com/crew',
    'Where what you say here can be checked': 'The recording itself' })
  for (const name of ['Continue', 'Review', 'Make the page']) await dialog.getByRole('button', { name }).click()
  await dialog.waitFor({ state: 'hidden' })
  // The owner sees the whole player before anything is shared, its controls included.
  const frame = studio.locator('iframe[title="Swap a shift <in> seconds"]')
  const [around, player] = [await frame.boundingBox(), await frame.contentFrame().locator('video').boundingBox()]
  assert.ok(player.y + player.height <= around.y + around.height, JSON.stringify([around, player]))
  await studio.getByRole('button', { name: 'Destination options' }).click()
  await studio.getByRole('button', { name: 'Share link' }).click()
  await fill({ Destination: 'Product page', 'Recipient or custodian': 'Web desk' })
  await dialog.getByRole('button', { name: 'Share link' }).click()
  const address = await studio.getByRole('link', { name: 'View link' }).getAttribute('href')

  const visitor = await (await person({}, { viewport: { width: 390, height: 844 } })).newPage()
  await visitor.goto(origin + address)
  assert.equal(await visitor.getByRole('heading').innerText(), 'Swap a shift <in> seconds')
  await visitor.getByText('A planner moves a shift from Dana to Omar.').waitFor()
  await visitor.getByText('The names in it are invented.').waitFor()
  assert.equal(await visitor.getByRole('link', { name: 'See the crew board' }).getAttribute('href'), 'https://brightline-hvac.com/crew')
  assert.ok(await visitor.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const shown = await played(visitor)
  assert.ok(shown.seconds >= 1 && shown.length < 60 && shown.sound && shown.width, JSON.stringify(shown))

  // The page, the download and the trace are of one version.
  const [placement] = (await f.native('studio', {})).placements
  assert.equal(placement.status, 'available')
  const file = Buffer.from(await (await f.request('/share/' + placement.id)).arrayBuffer())
  assert.equal(sha(file), placement.digest)
  await f.native('rights.record_withdrawal', { grantId: grant.id, channel: 'website', reason: 'The board changed' })
  assert.equal((await visitor.reload()).status(), 410)
  assert.equal(await visitor.locator('video').count(), 0)
  // The owner reads why in their own words, not in file and record numbers.
  await studio.goto(origin + '/app?view=placements')
  const why = await studio.locator('.placement', { hasText: 'Product page' }).innerText()
  assert.match(why, /The permission for “Your website” was withdrawn on .+: The board changed/)
  assert.doesNotMatch(why, /Asset "|grant "/)
})

test('an agent makes the page of a company video, without the details in the file, and says what to use instead', async t => {
  const f = await fixture(t)
  await f.upgradeSchema()
  const part = (id, ...body) => Buffer.concat([Buffer.from(id, 'hex'), Buffer.of(128 + Buffer.concat(body).length), ...body])
  const place = '+48.8584+002.2945/'
  const video = Buffer.concat([part('1a45dfa3', part('4282', Buffer.from('webm'))), Buffer.from('1853806701ffffffffffffff', 'hex'), part('1549a966', part('2ad7b1', Buffer.of(15, 66, 64))),
    part('1654ae6b', part('ae', part('d7', Buffer.of(1)), part('83', Buffer.of(1)), part('86', Buffer.from('V_VP8')), part('e0', part('b0', Buffer.of(64)), part('ba', Buffer.of(36))))),
    part('1254c367', Buffer.from(place)), part('1f43b675', part('e7', Buffer.of(0)), part('a3', Buffer.of(129, 0, 0, 0, 7)))])
  const { id: assetId } = await f.tool('asset.ingest', { name: 'demo.webm', mime: 'video/webm', origin: 'company', bytesBase64: video.toString('base64'), source: 'Crew board', rightsRef: 'Our own demo' })
  const { id: briefId } = await f.tool('brief.save', brief)
  await f.tool('rights.record_evidence', { assetId, holder: 'Brightline HVAC', terms: 'Our website', evidence: 'Our own demo', ...terms })
  // A page adds words. It crops nothing, so a permission without that edit is enough.
  assert.equal((await f.tool('rights.check', { assetId, ...use, audience: 'Public' })).allowed, true)
  const version = { ...use, assetId, briefId, alt: 'A shift moves' }
  assert.match((await f.tool('variant.make', { ...version, format: 'landscape' }, f.token, 'studio_refused')).reason, /Use format recording/)
  assert.match((await f.tool('variant.make', { ...version, format: 'recording', crop: { x: 0, y: 0, width: 1, height: 1 } }, f.token, 'studio_refused')).reason, /shown whole/)
  const first = await f.tool('variant.make', { ...version, format: 'recording', href: 'https://brightline-hvac.com/crew' })
  const edited = await f.tool('project.edit', { cutId: first.id, hook: 'June opening' })
  const { url } = await f.tool('placement.publish', { cutId: edited.id, destination: 'Product page', controller: 'Web desk' })
  const page = await (await f.request(url)).text(), shown = Buffer.from(/base64,([^"]+)/.exec(page)[1], 'base64')
  assert.ok(page.includes('<h1>June opening</h1>') && page.includes('href="https://brightline-hvac.com/crew"'))
  assert.ok(video.includes(place) && !shown.includes(place))
  assert.equal(shown.length, video.length)
})

test('a video keeps every byte when its length cannot be told', async () => {
  const { withLength } = await import('../src/studio/library/webm-length.ts')
  const part = (id, ...body) => Buffer.concat([Buffer.from(id, 'hex'), Buffer.of(128 + Buffer.concat(body).length), ...body])
  const video = time => Buffer.concat([part('1a45dfa3'), Buffer.from('1853806701ffffffffffffff', 'hex'), part('1549a966', part('2ad7b1', Buffer.of(15, 66, 64))),
    part('1f43b675', part('e7', Buffer.from(time, 'hex')), part('a3', Buffer.of(129, 0, 1, 0, 7)))])
  const told = withLength(video('1388'))
  assert.equal(Buffer.from(told).readDoubleBE(told.indexOf(0x44) + 3), 5001)
  // The same moment written in seven bytes.
  assert.deepEqual(withLength(video('00000000001388')), video('00000000001388'))
})

test('a browser that does not say what was chosen asks the person before anything is recorded', async t => {
  const f = await fixture(t)
  await f.upgradeSchema()
  const owner = await (await recordingBrowser(t, f))({ Cookie: f.cookie })
  await owner.addInitScript(() => {
    const settings = MediaStreamTrack.prototype.getSettings
    MediaStreamTrack.prototype.getSettings = function () { const { displaySurface: _, ...rest } = settings.call(this); return rest }
  })
  await (await owner.newPage()).goto(origin + '/demo-app')
  const studio = await owner.newPage(), dialog = await take(studio, { voice: false })
  await dialog.getByText(/does not tell Muslin what you chose\. Is it a single tab or window[\s\S]*Nothing is being recorded yet/).waitFor()
  await dialog.getByRole('button', { name: 'Choose again' }).click()
  await dialog.getByRole('button', { name: 'Choose a tab or window' }).click()
  await dialog.getByRole('button', { name: 'It is one tab or window' }).click()
  assert.ok((await finish(dialog, studio)).seconds >= 1)
})

test('without the microphone a recording goes on only when the person says so, and one of unknown origin stays private', async t => {
  const f = await fixture(t)
  await f.upgradeSchema()
  const person = await recordingBrowser(t, f)
  const owner = await person({ Cookie: f.cookie })
  await owner.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('refused', 'NotAllowedError') }
  })
  await (await owner.newPage()).goto(origin + '/demo-app')
  const studio = await owner.newPage()
  const dialog = await take(studio, { voice: true })
  await dialog.getByText('Your browser did not allow the microphone. Nothing is being recorded yet.').waitFor()
  await dialog.getByRole('button', { name: 'Record without sound' }).click()
  await dialog.getByText('Recording without sound.').waitFor()
  const seen = await finish(dialog, studio)
  assert.ok(seen.seconds >= 1 && !seen.sound, JSON.stringify(seen))
  await keep(dialog, 'I am not sure')

  const [asset] = (await f.native('studio', {})).assets
  assert.equal(asset.origin, 'unverified')
  const post = (action, body) => f.request('/api/studio/' + action, { headers: { Cookie: f.cookie }, body })
  assert.equal((await post('rights.record_evidence', { assetId: asset.id, holder: 'Somebody', terms: 'Website', evidence: 'A mail', ...terms })).status, 422)
  const made = await post('variant.make', { ...use, assetId: asset.id, briefId: (await f.native('brief.save', brief)).id, format: 'recording', alt: 'A board' })
  assert.match((await made.json()).error, /Nobody has said that your company made this recording/)
})
