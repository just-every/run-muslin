import assert from 'node:assert/strict'
import test from 'node:test'
import { pages } from './studio-page.mjs'
import { fixture, origin, tellsOfAnswer } from './studio-worker.mjs'

// Run after pnpm run build. The owner sends a request from the studio's own page. Only the mail provider is faked.
const DAY = 86_400_000, FROM = 'stories@example.test'
const MAIL = { MAIL_PROVIDER: 'resend', MAIL_FROM: FROM, MAIL_API_KEY: 'synthetic' }
const scope = { publisher: origin, purpose: 'Launch', channel: 'website', audience: 'Public', territory: 'Worldwide', edits: ['verbatim'], attribution: 'Dana Okafor', disclosure: '' }

async function studio(t, bindings = MAIL) {
  const mail = [], provider = { status: 200 }
  let ahead = 0, cookie
  const f = await fixture(t, ['studio:proof', 'studio:transfer'], undefined, {
    bindings, now: () => Date.now() + ahead, clock: () => new Response(String(ahead)),
    async fetch(call) {
      const message = await call.json()
      if (tellsOfAnswer(message)) return Response.json({ id: 'answer' })
      if (provider.relay) return provider.relay(call.url, message)
      if (provider.status === 200 || provider.status >= 500) mail.push(message)
      return provider.status === 200 ? Response.json({ id: 'message-' + mail.length }) : new Response('{}', { status: provider.status })
    },
  })
  await f.upgradeSchema()
  cookie = await f.sessionFor('owner-native')
  const call = async (action, body) => {
    const response = await f.request('/api/studio/' + action, { body, headers: { Cookie: cookie } })
    return { status: response.status, ...await response.json() }
  }
  const prepare = async (key, contact = key + '@customer.example', choices = [{ id: 'site', language: 'On our website.', scope }]) => call('proof.request.prepare', { key, participant: { name: 'Dana Okafor', contact },
    prompts: ['What changed?'], recordingTerms: 'Private until you choose a use.', choices })
  const letter = ({ requestId, linkId }) => call('proof.request.letter', { requestId, linkId })
  /** Presses Send on the letter as it was read. */
  const press = async (read, more) => call('proof.request.send', { requestId: read.requestId, linkId: read.linkId, key: read.key, intent: read.intent,
    packetSha256: read.packetSha256, kind: read.kind, ...more })
  const answer = async ({ packet }, body) => {
    const link = new URL(packet.url)
    const response = await f.request(link.pathname + '/answer', { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, body: { name: 'Dana Okafor', ...body } })
    assert.equal(response.status, 200)
  }
  return { ...f, mail, provider, call, prepare, letter, press, answer, get cookie() { return cookie },
    async later(ms) { ahead += ms; cookie = await f.sessionFor('owner-native') } }
}

test('the owner gives the company a name, reads the mail and sends it once from the studio', async t => {
  const f = await studio(t), open = await pages(t, f)
  // An account that nobody named does not sign a request.
  await f.storage().prepare("UPDATE oa_operators SET display_name='Owner' WHERE id='owner-native'").run()
  const page = await open('/app?view=stories', { cookie: f.cookie })
  await page.getByText('Nobody has confirmed yet that customers know the company by that name').waitFor()
  await page.getByRole('button', { name: 'Add media' }).click()
  await page.getByRole('button', { name: 'Collect a story' }).click()
  await page.getByLabel('Your company’s name, as customers know it').fill('Brightline HVAC')
  await page.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('heading', { name: 'Collect a story' }).waitFor()
  await page.getByRole('button', { name: 'Close dialog' }).click()
  await page.getByText('Customers read your requests as coming from Brightline HVAC').waitFor()

  await f.call('company.name', { name: 'Brightlin' })
  const old = await f.prepare('dana')
  await f.call('company.name', { name: 'Brightline HVAC' })
  // Written before the name was corrected. Nobody has it yet, so it can still be written anew.
  await page.goto(origin + '/app?view=stories&request=' + old.requestId)
  await page.getByRole('button', { name: 'Write it as Brightline HVAC' }).click()
  await page.getByText('A question from Brightline HVAC', { exact: true }).waitFor()
  const asked = { ...old, packet: { url: await page.getByLabel('Private link').inputValue() } }
  assert.notEqual(asked.packet.url, old.packet.url)
  await page.goto(origin + '/app?view=stories')
  await page.getByRole('button', { name: 'Inspect request: Dana Okafor' }).click()
  await page.getByRole('heading', { name: 'Send it by mail' }).waitFor()
  const dialog = page.locator('dialog')
  const read = await dialog.innerText()
  for (const words of ['From ' + FROM + ' to dana@customer.example', 'Subject: A question from Brightline HVAC', 'What changed?', '[their private link]']) assert.ok(read.includes(words), words)
  assert.ok(!(await dialog.locator('pre').innerText()).includes(asked.packet.url))
  assert.equal(await dialog.getByLabel('Private link').inputValue(), asked.packet.url)
  await dialog.getByRole('button', { name: 'Send this mail' }).click()
  await dialog.getByText('Mailed ·').waitFor()
  assert.equal(f.mail.length, 1)
  assert.deepEqual([f.mail[0].to, f.mail[0].from], [['dana@customer.example'], FROM])
  assert.ok(f.mail[0].text.includes(asked.packet.url))
  // Nothing invites a second press. What cancelling still does is said beside its button.
  await dialog.getByText('A reminder can go 3 days after it').waitFor()
  assert.equal(await dialog.getByRole('button', { name: /^Send/ }).count(), 0)
  // What left can be read again, still without their link.
  await dialog.getByText('Read this mail again').click()
  const again = await dialog.locator('pre').innerText()
  assert.ok(again.includes('What changed?') && again.includes('[their private link]') && !again.includes(asked.packet.url))
  assert.match(await dialog.locator('.cancel').innerText(), /You cannot take back the mail\..+Cancel this request/s)

  const customer = await open(asked.packet.url, { viewport: { width: 390, height: 844 } })
  assert.match(await customer.locator('body').innerText(), /Brightline HVAC sent you this private link/)
  await customer.getByRole('button', { name: 'Open private request' }).click()
  await customer.getByText('Dana Okafor, this private request is from Brightline HVAC.').waitFor()
})

test('beside Send stands which use no link could show', async t => {
  const f = await studio(t), open = await pages(t, f)
  const { requestId } = await f.prepare('dana', undefined, [{ id: 'site', language: 'On our website.', scope }, { id: 'trade', language: 'For our dealers.', scope: { ...scope, audience: 'Our dealers' } }])
  const page = await open('/app?view=stories&request=' + requestId, { cookie: f.cookie, viewport: { width: 390, height: 844 } })
  await page.getByRole('button', { name: 'Send this mail' }).scrollIntoViewIfNeeded()
  assert.match(await page.locator('.mailing').innerText(), /no link of Muslin could show “trade”, even after a yes\. The top of this window says how to change that\.\s+Send this mail/)
  assert.match(await page.locator('.unusable').innerText(), /not for “Our dealers”[\s\S]+Copy into a new request/)
})

test('one yes sends one mail, a reminder waits three days and the third mail is the last', async t => {
  const f = await studio(t), asked = await f.prepare('dana')
  const read = await f.letter(asked)
  assert.equal(read.kind, 'muslin.request.first')
  const pressed = await Promise.all([f.press(read), f.press(read), f.press(await f.letter(asked))])
  assert.ok(pressed.some(({ state }) => state === 'sent'), JSON.stringify(pressed))
  assert.equal((await f.press(read)).disposition, 'recheck')
  assert.equal(f.mail.length, 1)
  const early = await f.letter(asked)
  assert.deepEqual([early.stop.code, early.intent], ['soon', 'follow_up'])
  assert.equal((await f.press(early)).status, 409)
  // A call that names no kind is held for the same three days.
  assert.equal((await f.call('proof.request.send', { ...asked, key: 'raw', intent: 'follow_up' })).status, 409)
  for (const count of [2, 3]) {
    await f.later(3 * DAY)
    const next = await f.letter(asked)
    assert.deepEqual([next.stop, next.kind], [null, 'muslin.request.follow-up'])
    assert.equal((await f.press(next)).state, 'sent')
    assert.equal(f.mail.length, count)
  }
  // The link lives seven days. A new one starts no new count.
  await f.later(3 * DAY)
  assert.equal((await f.letter(asked)).stop.code, 'link')
  const { linkId } = await f.call('proof.request.reissue', asked), over = await f.letter({ ...asked, linkId })
  assert.equal(over.stop.code, 'enough')
  assert.equal((await f.press(over)).status, 409)
  assert.equal(f.mail.length, 3)
})

test('a mail with no clear answer waits until a person says what became of it', async t => {
  const f = await studio(t), open = await pages(t, f), asked = await f.prepare('dana')
  f.provider.status = 502
  const read = await f.letter(asked)
  assert.equal((await f.press(read)).state, 'uncertain')
  f.provider.status = 200
  await f.press(read)
  assert.deepEqual([(await f.letter(asked)).stop.code, (await f.press(await f.letter(asked))).disposition], ['unclear', 'recheck'])
  assert.equal(f.mail.length, 1)

  const page = await open('/app?view=stories', { cookie: f.cookie })
  await page.getByText('Unknown whether the mail left').waitFor()
  await page.getByRole('button', { name: 'Inspect request' }).click()
  await page.getByText('Muslin does not send it again by itself').waitFor()
  await page.getByLabel('What does your mail service say?').selectOption('not_sent')
  await page.getByLabel('Where did you see it?').fill('Not in its list of sent mail')
  await page.getByRole('button', { name: 'Save what I found' }).click()
  // The owner reads that the customer may have it before they send it anew.
  await page.getByText('The customer may already have it').waitFor()
  await page.getByRole('button', { name: 'Send this mail' }).click()
  await page.getByText('Mailed ·').waitFor()
  assert.equal(f.mail.length, 2)
})

test('a no, a pause and a changed letter stop the owner\'s mail as they stop an agent\'s', async t => {
  const f = await studio(t), open = await pages(t, f)
  const first = await f.prepare('dana'), again = await f.prepare('dana-2', 'Dana@customer.example')
  const before = await f.letter(again)
  await f.answer(first, { outcome: 'declined', choices: [] })
  // The yes was for somebody who had not said no.
  assert.equal((await f.press(before)).status, 409)
  const raw = { requestId: again.requestId, linkId: again.linkId, key: 'raw', intent: 'initial' }
  assert.equal((await f.call('proof.request.send', raw)).status, 409)
  assert.equal((await f.press(await f.letter(again), { packetSha256: '0'.repeat(64) })).status, 409)

  const page = await open('/app?view=stories&request=' + again.requestId, { cookie: f.cookie, viewport: { width: 390, height: 844 } })
  const send = page.getByRole('button', { name: 'Send this mail' })
  await send.waitFor()
  assert.ok(await send.isDisabled())
  await page.getByLabel(/They said no the last time/).check()

  const pause = async paused => assert.equal((await f.request('/agents/api/pause', { headers: { Cookie: f.cookie }, body: { paused } })).status, 200)
  await pause(true)
  assert.equal((await f.letter(again)).stop.code, 'paused')
  await send.click()
  await page.getByText('Muslin is paused, so no mail leaves').first().waitFor()
  assert.equal(f.mail.length, 0)
  await pause(false)
  assert.equal((await f.press(await f.letter(again))).state, 'sent')

  // Somebody who took everything back hears no more of that request.
  const eva = await f.prepare('eva'), link = new URL(eva.packet.url)
  await f.answer(eva, { outcome: 'returned', recordingAccepted: true, choices: ['site'], text: 'It works.' })
  await f.request(link.pathname + '/withdraw', { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, body: { name: 'Dana Okafor', key: 'stop', choice: 'private_intake', type: 'withdraw' } })
  assert.equal((await f.letter(eva)).stop.code, 'took_back')
  assert.deepEqual(f.mail.filter(({ to }) => to[0] !== 'owner@example.test').map(({ to }) => to[0]), ['Dana@customer.example'])
})

test('whoever wants no more mail gets none by the button either, in any spelling, after an erasure and after a restore', async t => {
  const f = await studio(t, { ...MAIL, MAIL_PROVIDER: 'rer', MAIL_RELAY_URL: 'https://relay.example.test/api/managed-mail/send' }), open = await pages(t, f)
  let down = true
  f.provider.relay = (url, body) => {
    if (url.endsWith('/send')) return Response.json({ messageId: `<${f.mail.push(body)}@example.test>` }, { status: 202 })
    if (down) return new Response(null, { status: 503 })
    return Response.json(url.endsWith('/status') ? { opted_out: body.emails.filter(email => email.startsWith('elsewhere')), opt_outs: [] } : { invalid: [] })
  }
  // While the relay cannot say whether they stopped, the mail waits and the owner reads why.
  const dana = await f.prepare('dana'), page = await open('/app?view=stories&request=' + dana.requestId, { cookie: f.cookie })
  await page.getByRole('button', { name: 'Send this mail' }).click()
  await page.getByText(/mail relay did not answer.+the request can be sent later/).waitFor()
  assert.equal(f.mail.length, 0)
  down = false
  await page.getByRole('button', { name: 'Send this mail' }).click()
  await page.getByText('Mailed ·').waitFor()
  assert.equal(f.mail.length, 1)

  const held = async (asked, code) => {
    const read = await f.letter(asked)
    assert.equal(read.stop?.code, code)
    for (const sent of [await f.press(read), await f.call('proof.request.send', { requestId: read.requestId, linkId: read.linkId, key: 'by-hand', intent: read.intent })]) {
      assert.equal(sent.status, 422)
      assert.match(sent.error, /Nothing was sent/)
    }
  }
  // What they say on their page ends the reminder, and every other request to them.
  const link = new URL(dana.packet.url)
  await f.request(link.pathname + '/stop', { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, body: {} })
  await f.later(3 * DAY)
  await held(dana, 'no_mail_wanted')
  await held(await f.prepare('dana-2', 'Dana <DANA@Customer.Example>'), 'no_mail_wanted')
  // The relay heard it in another tool, and Muslin keeps it.
  const elsewhere = await f.prepare('elsewhere')
  assert.equal((await f.press(await f.letter(elsewhere))).status, 422)
  await held(elsewhere, 'no_mail_wanted')
  const gone = await f.prepare('gone')
  assert.equal((await f.call('proof.erase', { email: 'gone@customer.example', recordIds: [] })).erased, true)
  await held(gone, 'erased')
  // An older backup knows nothing of the stop. The stop list brings it back.
  const { stops } = await f.call('archive.export', { stops: true })
  await f.storage().prepare("DELETE FROM studio_records WHERE kind='letters'").run()
  assert.equal((await f.call('archive.restore', { stops })).inForce, true)
  await held(dana, 'no_mail_wanted')
  assert.equal(f.mail.length, 1)
})

test('a use past its last day is not offered any more, and a request with nothing else is not mailed', async t => {
  const f = await studio(t), open = await pages(t, f)
  const gone = { id: 'ads', language: 'In our ads.', scope: { ...scope, channel: 'paid', endsAt: '2026-01-01T00:00:00.000Z' } }
  const { stop } = await f.letter(await f.prepare('eli', undefined, [gone]))
  assert.deepEqual([stop.code, stop.says.includes('passed its last day')], ['over', true])
  const both = await f.prepare('fay', undefined, [{ id: 'site', language: 'On our website.', scope }, gone])
  assert.equal((await f.letter(both)).stop, null)
  const link = new URL(both.packet.url), page = await open(link.pathname + link.hash)
  await page.getByRole('button', { name: 'Open private request' }).click()
  await page.getByRole('heading', { name: 'paid ads: its last day has passed, so you cannot allow it any more' }).waitFor()
  await page.getByLabel('website', { exact: true }).check()
  assert.equal(await page.getByLabel(/^paid/).count(), 0)
  await page.getByLabel(/Type your full name/).fill('Dana Okafor')
  await page.getByLabel(/Write in your own words/).fill('It works.')
  await page.getByLabel('I agree to this').check()
  await page.getByRole('button', { name: 'Send my contribution' }).click()
  await page.getByText('Contribution received').waitFor()
  const { response } = await (await f.request(link.pathname + '/view', { headers: { Authorization: 'Bearer ' + link.hash.slice(1) } })).json()
  assert.deepEqual(response.choices.map(({ id }) => id), ['site'])
})

test('an agent mails nobody for uses that are all over, and still reads back what it sent before', async t => {
  const f = await studio(t), endsAt = new Date(Math.floor(Date.now() / DAY) * DAY + 2 * DAY).toISOString()
  await f.allowCustomerMail()
  const agent = name => f.authorize(name, 'studio:read studio:edit studio:proof studio:contact')
  const first = await agent('first'), brief = { ...scope, channel: 'paid', endsAt }
  const [gil, hana] = [await f.prepare('gil', undefined, [{ id: 'ads', language: 'In our ads.', scope: brief }]), await f.prepare('hana', undefined, [{ id: 'ads', language: 'In our ads.', scope: brief }])]
  const mail = ({ requestId, linkId }) => ({ requestId, linkId, intent: 'initial', key: 'first' })
  assert.equal((await f.tool('proof.request.send', mail(gil), first, undefined, 'gil')).state, 'sent')
  await f.later(3 * DAY)
  const later = await agent('later')
  const refused = await f.tool('proof.request.send', mail(hana), later, 'studio_refused', 'hana')
  assert.match(refused.reason, /has passed its last day.+Nothing was sent\. Prepare a new request with a later endsAt/)
  assert.equal((await f.tool('proof.request.send', mail(gil), later, undefined, 'gil-again')).state, 'sent')
  assert.equal(f.mail.length, 1)
})

test('without a mail service the owner copies the link and reads why',async t => {
  const f = await studio(t, {}), open = await pages(t, f), asked = await f.prepare('dana')
  const page = await open('/app?view=stories&request=' + asked.requestId, { cookie: f.cookie, permissions: ['clipboard-read', 'clipboard-write'] })
  await page.getByText('No mail service is set up, so Muslin cannot send this. Copy the link and send it yourself.').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Send this mail' }).count(), 0)
  await page.getByRole('button', { name: 'Copy the link' }).click()
  await page.getByText('Copied.').waitFor()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), asked.packet.url)
  assert.equal((await f.press(await f.letter(asked))).status, 422)
})
