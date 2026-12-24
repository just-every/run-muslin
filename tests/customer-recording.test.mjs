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
  await studio.getByRole('button', { name: 'Prepare recording for your website' }).click()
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

test('the page says until when it plays a recording, and keeps every message where it covers nothing', async t => {
  const { f, ask } = await asked(t), { requestId, url } = await ask('dana')
  const person = await recordingBrowser(t, f)
  const page = await (await person({}, { viewport: { width: 390, height: 844 }, locale: 'en-US', timezoneId: 'Europe/Berlin' })).newPage()
  const content = page.locator('#content'), status = page.getByRole('status'), load = page.getByRole('button', { name: 'Load your recording' })
  const open = async () => {
    await page.goto('about:blank')
    await page.goto(url)
    await page.getByRole('button', { name: 'Open private request' }).click()
    await content.locator('.card').first().waitFor()
  }
  await open()
  const time = String.raw`[A-Z][a-z]+ \d+, 20\d\d at \d+:\d\d [AP]M GMT\+[12]`
  assert.match(await content.innerText(), new RegExp(`Filming notes[\\s\\S]+You can decline\\.[\\s\\S]+Answer by ${time}\\.`))
  await page.getByLabel(/^Add sound or film/).setInputFiles({ name: 'dana.wav', mimeType: 'audio/wav', buffer: wav(200_000) })
  await page.getByLabel('Preview your take').waitFor()
  // What is missing stands under the button they pressed, in sight, and scrolls away with it.
  await page.getByRole('button', { name: 'Send my contribution' }).click()
  await status.filter({ hasText: 'Type your full name' }).waitFor()
  const box = async () => (await status.boundingBox()).y, buttons = await page.getByRole('button', { name: 'Decline' }).boundingBox(), at = await box()
  assert.ok(at >= buttons.y + buttons.height && at < buttons.y + buttons.height + 40, `${at} under ${JSON.stringify(buttons)}`)
  await page.evaluate(() => scrollBy(0, -300))
  assert.equal(Math.round(await box() - at), 300)
  await send(page)

  // The receipt is in sight with its message, and what helped before the answer is put away.
  const heading = page.getByRole('heading', { name: 'Your receipt' })
  assert.ok(await heading.evaluate(it => it === document.activeElement))
  const said = await status.boundingBox(), receipt = await heading.boundingBox()
  assert.ok(said.y >= 0 && said.y + said.height <= receipt.y && receipt.y < 400, JSON.stringify([said, receipt]))
  const text = await content.innerText()
  assert.match(text, /What you were asked\s+What changed\?/)
  assert.doesNotMatch(text, /Filming notes|You can decline|\d:\d\d:\d\d/)
  assert.match(text, new RegExp(`Receipt \\S+\\s+${time}`))
  assert.match(text, new RegExp(`Load your recording\\s+This page plays it until ${time}\\. Your receipt stays after that\\.`))
  const button = await load.boundingBox(), next = await page.getByRole('heading', { name: 'What happens with your answer' }).boundingBox()
  assert.ok(next.y - button.y - button.height >= 16, 'the button touches the next heading')
  await load.click()
  await page.getByLabel('dana.wav').waitFor()

  // Once the time to answer is over the recording is not played any more. The page says so and keeps the rest.
  await f.storage().prepare('UPDATE proof_links SET expires_at=? WHERE request_id=?').bind(Date.now() - 1, requestId).run()
  await open()
  assert.match(await content.innerText(), new RegExp(`This page does not play the recording any more\\. It did until ${time}\\. To hear or see it again, write to `))
  assert.equal(await load.count(), 0)
  await page.getByRole('button', { name: 'Take everything back' }).waitFor()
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
  await studio.getByRole('button', { name: 'Prepare text for your website' }).waitFor()
  assert.equal(await studio.getByRole('button', { name: 'Prepare recording for your website' }).count(), 0)
})
