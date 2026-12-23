import assert from 'node:assert/strict'
import test from 'node:test'
import { screen } from './studio-screen.mjs'
import { fixture, origin, swatch } from './studio-worker.mjs'

// Run after pnpm run build. A refused copy names the permission, its field and the exact entry that is missing.
const newsletter = { destination: 'Partner newsletter', controller: 'Kim Partner' }
const ask = f => async body => {
  const response = await f.request('/api/studio/download', { body, headers: { Cookie: f.cookie } })
  return { status: response.status, ...response.status === 200 ? {} : await response.json() }
}

test('a refused download says which pair to add, to which permission', async t => {
  const f = await fixture(t), download = ask(f)
  await f.upgradeSchema()
  const { assetId, original, grant } = await swatch(f.tool, { handoffs: ['press-desk/editor'], endsAt: '2099-01-01T00:00:00Z' })
  assert.equal((await download({ cutId: original.id, destination: 'press-desk', controller: 'editor' })).status, 200)

  const tab = await screen(t, f), dialog = tab.locator('dialog')
  await tab.goto(`${origin}/app?view=edit&source=${assetId}&cut=${original.id}`)
  await tab.getByRole('button', { name: 'Destination options' }).click()
  await tab.getByRole('button', { name: 'Download' }).click()
  await dialog.getByLabel('Destination').fill(newsletter.destination)
  await dialog.getByLabel('Recipient or custodian').fill(newsletter.controller)
  await dialog.getByRole('button', { name: 'Download' }).click()
  await dialog.getByRole('alert').filter({ hasText: 'newsletter' }).waitFor()
  const said = await dialog.getByRole('alert').innerText()
  assert.equal(said, 'The permission from Example (Fixture terms) lists "press-desk/editor" under "Allow copies for destination/recipient pairs". '
    + 'This copy needs "Partner newsletter/Kim Partner" there. If Example agreed to that, open Rights, record a new permission with it, '
    + 'restrict the old one and make the version again. Links made under the old permission close when you restrict it.')
  if (process.env.REFUSED_SHOT) await tab.screenshot({ path: process.env.REFUSED_SHOT + '.png' })
  const refused = await download({ cutId: original.id, ...newsletter })
  assert.deepEqual([refused.status, refused.field, refused.error], [403, 'handoffs', said])
  const slash = await download({ cutId: original.id, destination: 'Partner/newsletter', controller: 'Kim' })
  assert.deepEqual([slash.status, slash.field], [403, 'destination'])
  assert.match(slash.error, /Leave the \/ out of "Destination"/)

  // An agent gets the field, and the permission by its ID. The evidence stays with who may read it.
  const agent = await f.tool('delivery.prepare', { cutId: original.id, destination: 'newsletter', recipientId: 'kim', ctaUrl: 'https://tidewater.example.com/' }, undefined, 'delivery_rights')
  assert.equal(agent.field, 'handoffs')
  assert.ok(agent.reason.startsWith(`Permission ${grant.id} does not list "newsletter/kim" in handoffs`), agent.reason)
  assert.doesNotMatch(agent.reason, /Fixture terms|press-desk/)

  // A permission that ended says so, whatever the pair.
  await f.storage().prepare("UPDATE studio_records SET body=json_set(body,'$.recordedAt','2026-01-01T00:00:00Z','$.endsAt','2026-02-01T00:00:00Z') WHERE id=?").bind(grant.id).run()
  const ended = await download({ cutId: original.id, destination: 'press-desk', controller: 'editor' })
  assert.deepEqual([ended.status, ended.field], [410, 'endsAt'])
  assert.match(ended.error, /ended at 2026-02-01T00:00:00Z\. This copy needs a later date under "Expires at 00:00 UTC"\./)
  await f.native('rights.record_withdrawal', { grantId: grant.id, channel: '*', reason: 'Asked by phone' })
  const stopped = await download({ cutId: original.id, destination: 'press-desk', controller: 'editor' })
  assert.equal(stopped.status, 410)
  assert.match(stopped.error, /was taken back at .+ \(Asked by phone\)\. Ask for a new permission before you use this again\./)
})

test('a customer’s permission names what only they can add', async t => {
  const f = await fixture(t), download = ask(f), name = 'Dana Okafor'
  await f.upgradeSchema()
  const scope = { channel: 'website', publisher: origin, purpose: 'Launch', territory: 'Worldwide', audience: 'Public', edits: ['verbatim'], attribution: name }
  const { requestId, linkId } = await f.native('proof.request.prepare', { key: 'dana', participant: { name, contact: 'dana@brightline.example.test' }, prompts: ['What changed?'],
    recordingTerms: 'Private until you choose a use.', choices: [{ id: 'site', language: 'You may use this on your website.', scope }] })
  const link = new URL((await f.native('proof.request.packet', { requestId, linkId })).packet.url)
  const answer = await f.request(link.pathname + '/answer', { headers: { Authorization: 'Bearer ' + link.hash.slice(1) },
    body: { name, outcome: 'returned', recordingAccepted: true, choices: ['site'], text: 'We filled eleven empty slots.' } })
  assert.equal(answer.ok, true)
  const { response: { receiptId } } = await f.native('proof.response.read', { requestId })
  const { sourceId } = await f.native('proof.source.attach', { requestId, receiptId, key: 'words' })
  const { id: assetId } = await f.native('asset.ingest', { requestId, sourceId, receiptId })
  const { id: cutId } = await f.native('variant.make', { ...scope, assetId, format: 'contribution' })

  const pair = await download({ cutId, ...newsletter })
  assert.deepEqual([pair.status, pair.field], [403, 'handoffs'])
  assert.equal(pair.error, 'The permission from Dana Okafor (You may use this on your website) lists nothing under "Who else may get the file". '
    + 'This copy needs "Partner newsletter/Kim Partner" there. Only Dana Okafor can allow that. In Stories, open their request, choose Copy into a new request, add this and ask them. '
    + 'Then make the version again from their new yes.')
  // The fields as the new request names them, because that is where they are asked.
  for (const [key, field, label] of [['channel', 'channels', 'Where'], ['publisher', 'publishers', 'Shown by'], ['audience', 'audiences', 'To whom'], ['purpose', 'purposes', 'What for'], ['territory', 'territories', 'In which countries']]) {
    const refused = await download({ cutId, ...newsletter, [key]: 'other' })
    assert.deepEqual([refused.status, refused.field], [403, field])
    assert.ok(refused.error.includes(`lists "${scope[key]}" under "${label}". This copy needs "other" there.`), refused.error)
  }
})
