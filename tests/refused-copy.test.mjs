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

test('an open file handoff stops on a lost check, a removal request and a withdrawn use', async t => {
  const f = await fixture(t)
  await f.upgradeSchema()
  const { original, grant } = await swatch(f.native, { channels: ['website', 'organic'], handoffs: ['Partner newsletter/Kim Partner'] })
  const portrait = await f.native('project.edit', { cutId: original.id, format: 'portrait', channel: 'organic' })
  async function download(cut) {
    const file = await f.request('/api/studio/download', { body: { cutId: cut.id, ...newsletter }, headers: { Cookie: f.cookie } })
    assert.equal(file.status, 200)
    await file.arrayBuffer()
    return file.headers.get('X-Muslin-Placement-Id')
  }
  const first = await download(original), twin = await download(original), keep = await download(portrait)
  const tab = await screen(t, f)
  await tab.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin })
  await tab.goto(origin + '/app?view=all')
  const box = id => tab.locator('#placement-' + id).getByRole('checkbox')
  const copy = tab.getByRole('button', { name: 'Copy handoff' }), manual = tab.getByLabel('Files for handoff')
  const clipboard = () => tab.evaluate(() => navigator.clipboard.readText())
  await box(first).check()
  await box(keep).check()
  await tab.evaluate(() => navigator.clipboard.writeText('Unrelated text'))
  await f.native('placement.remove', { placementId: first, request: 'Asked about the first copy alone' })
  await tab.route('**/api/studio/studio', route => route.abort(), { times: 1 })
  await copy.click()
  await tab.getByText(/Could not check Studio/).waitFor()
  assert.equal(await clipboard(), 'Unrelated text')
  assert.equal(await manual.inputValue(), '')
  assert.ok(await box(first).isChecked() && await box(keep).isChecked())

  // The same cut, recipient and bytes cannot stand in for the requested copy.
  await f.start()
  await copy.click()
  const warning = tab.getByRole('alert').filter({ hasText: 'removal requested' })
  assert.ok((await warning.innerText()).includes(first))
  assert.equal(await clipboard(), 'Unrelated text')
  assert.equal(await manual.inputValue(), '')
  assert.equal(await box(first).count(), 0)
  assert.ok(await box(keep).isChecked() && !await box(twin).isChecked())
  await copy.click()
  await tab.getByText(/File list copied/).waitFor()
  const list = await clipboard()
  assert.ok(list.includes(portrait.id + '-' + keep + '.png') && list.includes(portrait.digest))
  assert.ok(!list.includes(first) && !list.includes(twin) && !list.includes(original.digest))

  await box(twin).check()
  await f.native('rights.record_withdrawal', { grantId: grant.id, channel: 'website', reason: 'Website use ended' })
  await copy.click()
  assert.ok((await tab.getByRole('alert').filter({ hasText: /withdrawn/ }).innerText()).includes(twin))
  assert.equal(await clipboard(), list)
  assert.equal(await manual.inputValue(), '')
  await tab.reload()
  await box(keep).waitFor()
  assert.ok(await copy.isDisabled() && !await box(keep).isChecked())
  assert.equal(await tab.getByRole('checkbox', { name: /Include in handoff/ }).count(), 1)
  assert.equal((await f.native('studio', {})).placements.length, 3)
})

test('a file list never guesses a missing name or borrows one from another copy', async t => {
  const f = await fixture(t)
  await f.upgradeSchema()
  const { original: cut } = await swatch(f.native, { handoffs: ['Partner newsletter/Kim Partner'] })
  const save = key => f.request('/api/studio/download', { body: { cutId: cut.id, ...newsletter, key }, headers: { Cookie: f.cookie } })
  async function download(key) {
    const response = await save(key)
    assert.equal(response.status, 200)
    await response.arrayBuffer()
    return response.headers.get('X-Muslin-Placement-Id')
  }
  const old = await download('first'), changed = await download('second'), keep = await download('third')
  const tab = await screen(t, f)
  await tab.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin })
  await tab.goto(origin + '/app?view=all')
  const row = id => tab.locator('#placement-' + id), check = id => row(id).getByRole('checkbox')
  for (const id of [old, changed, keep]) await check(id).check()
  await tab.evaluate(() => navigator.clipboard.writeText('Unrelated text'))

  // Older records have no stored filename, even when the ID, bytes, use and custodian all match.
  const db = f.storage()
  await db.batch([
    db.prepare("UPDATE studio_records SET body=json_remove(body,'$.filename') WHERE id=?").bind(old),
    db.prepare("UPDATE studio_records SET body=json_set(body,'$.filename',?) WHERE id=?").bind(cut.id + '-' + keep + '.png', changed),
  ])
  await f.start()
  for (const key of ['first', 'second']) assert.equal((await save(key)).status, 409)
  const retry = await save('third')
  assert.equal(retry.status, 200)
  assert.equal(retry.headers.get('X-Muslin-Placement-Id'), keep)
  assert.equal(retry.headers.get('Content-Disposition'), 'attachment; filename="' + cut.id + '-' + keep + '.png"')
  await retry.arrayBuffer()
  await tab.getByRole('button', { name: 'Copy handoff' }).click()
  const warning = tab.getByRole('alert').filter({ hasText: old })
  assert.ok((await warning.innerText()).includes(changed))
  assert.equal(await tab.evaluate(() => navigator.clipboard.readText()), 'Unrelated text')
  assert.equal(await tab.locator('textarea.handoff-files').inputValue(), '')
  assert.ok(await check(keep).isChecked())
  await tab.reload()
  await check(keep).waitFor()
  for (const id of [old, changed]) {
    assert.equal(await check(id).count(), 0)
    await row(id).getByRole('button', { name: /Trace placement/ }).click()
    const drawer = tab.getByRole('dialog'), trace = await drawer.innerText()
    assert.ok(trace.includes(id) && trace.includes(cut.digest) && !trace.includes('.png'))
    await drawer.getByRole('button', { name: 'Close' }).click()
  }
  assert.equal((await f.native('studio', {})).placements.length, 3)
})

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
