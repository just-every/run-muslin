import assert from 'node:assert/strict'
import test from 'node:test'
import { played, recordingBrowser } from './recording-browser.mjs'
import { fixture, origin } from './studio-worker.mjs'

// Run after pnpm run build. What a customer can send on their page can also be published.
const name = 'Dana Okafor', MiB = 1024 * 1024
const scope = { purpose: 'Launch', territory: 'Worldwide', audience: 'Public', publisher: origin, channel: 'website', edits: ['verbatim'], attribution: name, disclosure: 'No payment.' }

async function asked(t) {
  const f = await fixture(t, ['studio:proof', 'studio:evidence:response'])
  await f.upgradeSchema()
  return { f, async ask(key) {
    const { requestId, linkId } = await f.native('proof.request.prepare', { key, participant: { name, contact: key + '@example.test' },
      prompts: ['What changed?'], recordingTerms: 'Private until you choose a use.', choices: [{ id: 'site', language: 'You may use this on your website.', scope }] })
    return { requestId, url: (await f.native('proof.request.packet', { requestId, linkId })).packet.url }
  } }
}

/** A sound file that is exactly this long. */
function wav(size) {
  const file = Buffer.alloc(size, 7)
  file.write('RIFF', 0); file.writeUInt32LE(size - 8, 4); file.write('WAVEfmt ', 8)
  for (const [at, value] of [[16, 16], [24, 48000], [28, 96000], [40, size - 44]]) file.writeUInt32LE(value, at)
  for (const [at, value] of [[20, 1], [22, 1], [32, 2], [34, 16]]) file.writeUInt16LE(value, at)
  file.write('data', 36)
  return file
}

async function send(page) {
  await page.getByLabel('Type your full name').fill(name)
  await page.getByLabel('I agree to this').check()
  await page.getByLabel('website', { exact: true }).check()
  await page.getByRole('button', { name: 'Send my contribution' }).click()
  await page.getByRole('heading', { name: 'Your receipt' }).waitFor()
}

/** The owner's own steps from an answer to a page anybody can open. */
async function publish(studio, requestId) {
  await studio.goto(`${origin}/app?view=stories&request=${requestId}`)
  await studio.getByRole('button', { name: 'Prepare recording for website' }).click()
  await studio.getByRole('button', { name: 'Destination options' }).first().click()
  await studio.getByRole('button', { name: 'Share link' }).click()
  const dialog = studio.locator('dialog[open]')
  await dialog.getByLabel('Destination').fill('Stories page')
  await dialog.getByLabel('Recipient or custodian').fill('Web desk')
  await dialog.getByRole('button', { name: 'Share link' }).click()
  return origin + await studio.getByRole('link', { name: 'View link' }).getAttribute('href')
}

test('a customer reads the limit before they record, and what they send plays on a public page', async t => {
  const { f, ask } = await asked(t), { requestId, url } = await ask('dana')
  const person = await recordingBrowser(t, f)
  const page = await (await person({}, { viewport: { width: 390, height: 844 } })).newPage()
  await page.goto(url)
  await page.getByRole('button', { name: 'Open private request' }).click()
  await page.getByText('You can record up to 2 minutes, 8 MB at most.').waitFor()
  await page.getByRole('button', { name: 'Start recording' }).click()
  await page.getByText(/1:5[78] left\. .* of 8 MB used\./).waitFor()
  await page.getByRole('button', { name: 'Stop recording' }).click()
  await page.getByLabel('Preview your take').waitFor()
  await send(page)

  const link = await publish(await (await person({ Cookie: f.cookie })).newPage(), requestId)
  const visitor = await (await person()).newPage()
  await visitor.goto(link)
  const shown = await played(visitor)
  assert.ok(shown.seconds >= 1 && shown.length < 60 && shown.sound && shown.width, JSON.stringify(shown))

  // Asked for as a picture, it names the format that carries what a customer allowed.
  const { id: assetId } = (await f.native('studio', {})).assets.find(asset => asset.mime.startsWith('video/'))
  const picture = await f.request('/api/studio/variant.make', { headers: { Cookie: f.cookie }, body: { assetId, format: 'landscape' } })
  assert.match((await picture.json()).error, /customer's recording\. Use format contribution/)
})

test('a file at the limit can be published, and a larger one is refused before it is sent', async t => {
  const { f, ask } = await asked(t), { requestId, url } = await ask('dana')
  const person = await recordingBrowser(t, f)
  const page = await (await person()).newPage(), sent = []
  page.on('request', request => request.url().endsWith('/answer') && sent.push(request))
  const [fits, over] = [8, 9].map(size => ({ name: size + '.wav', mimeType: 'audio/wav', buffer: wav(size * MiB) }))
  await page.goto(url)
  await page.getByRole('button', { name: 'Open private request' }).click()
  const file = page.getByLabel('Add sound or film if you like, no photos (WAV, WebM or MP4, up to 8 MB)')
  await file.setInputFiles(over)
  await page.getByText('9.wav is 9 MB, and this page takes up to 8 MB. It was not added.').waitFor()
  assert.deepEqual([await file.inputValue(), await page.getByLabel('Preview your take').count(), sent.length], ['', 0, 0])
  await file.setInputFiles(fits)
  await page.getByLabel('Preview your take').waitFor()
  await send(page)

  const link = await publish(await (await person({ Cookie: f.cookie })).newPage(), requestId)
  const visitor = await (await person()).newPage()
  await visitor.goto(link)
  assert.ok((await played(visitor)).seconds >= 1)
})

test('a recording over the limit that arrives anyway is kept, and the studio says what to do', async t => {
  const { f, ask } = await asked(t), { requestId, url } = await ask('dana')
  const link = new URL(url), form = new FormData()
  form.append('payload', JSON.stringify({ name, outcome: 'returned', recordingAccepted: true, text: 'It went out on time.', choices: ['site'], comment: '' }))
  form.append('original', new File([wav(12 * MiB)], 'long.wav', { type: 'audio/wav' }))
  const body = new Response(form)
  const answer = await f.request(link.pathname + '/answer', { raw: Buffer.from(await body.arrayBuffer()),
    headers: { Authorization: 'Bearer ' + link.hash.slice(1), 'Content-Type': body.headers.get('Content-Type') } })
  assert.ok(answer.ok, String(answer.status))

  const { response: { receiptId } } = await f.native('proof.response.read', { requestId })
  const { sourceId } = await f.native('proof.source.attach', { requestId, receiptId, key: 'source' })
  const refused = await f.request('/api/studio/asset.ingest', { headers: { Cookie: f.cookie }, body: { requestId, sourceId, receiptId, medium: 'recording' } })
  assert.deepEqual([refused.status, (await refused.json()).error.split('.')[0]], [422, 'This recording is 12 MB'])
  const person = await recordingBrowser(t, f)
  const studio = await (await person({ Cookie: f.cookie })).newPage()
  await studio.goto(`${origin}/app?view=stories&request=${requestId}`)
  await studio.getByText('Their recording is 12 MB. Muslin can publish one of up to 8 MB.').waitFor()
  await studio.getByRole('button', { name: 'Prepare text for website' }).waitFor()
  assert.equal(await studio.getByRole('button', { name: 'Prepare recording for website' }).count(), 0)
})
