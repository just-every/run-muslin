import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { convertV4MiniflareOptions, Miniflare } from 'miniflare'
import { unstable_splitSqlQuery } from 'wrangler'
import { createPortability } from '@runeditrun/rer/modules/portability'
import { exportArchive, importArchive } from '@runeditrun/rer/modules/portability/files'
import { wholeRestores } from '../scripts/installer/backups.mjs'
import { commandAdapter } from '../scripts/installer/local.mjs'
import policy from '../src/studio/portability.json' with { type: 'json' }
import { screen } from './studio-screen.mjs'
import { fixture, origin, sha, swatch } from './studio-worker.mjs'

async function backups(t) {
  const root = await mkdtemp(join(tmpdir(), 'muslin-restore-'))
  t.after(() => rm(root, { recursive: true }))
  const save = async (studio, name) => {
    await exportArchive(await createPortability({ db: studio.storage(), policy }), join(root, name), [])
    return join(root, name)
  }
  const open = path => fixture(t, [], undefined, { restore: async db => importArchive(await createPortability({ db, policy }), path, []) })
  /** The command a person runs refuses before it opens or makes a database, and says what to do. */
  const refused = async (path, journal, reason, what) => {
    const before = (await readdir(root)).sort()
    await assert.rejects(commandAdapter.portability.import({ root, target: 'local', path, journal }), error => {
      assert.deepEqual([error.code, error.exitCode], ['restore_refused', 4], what)
      assert.match(error.message, /Nothing was changed.*Import the later backup alone.*stop list/s)
      assert.match(error.message, reason, what)
      return true
    }, what)
    assert.deepEqual((await readdir(root)).sort(), before)
  }
  return { root, save, open, refused }
}
const erasure = /\(erasure_epoch\): somebody was erased between/, stop = /\(later_stops\): customers took something back or something was stopped between/

const archivist = (studio, id = 'archive-agent') => studio.authorize(id, 'studio:archive', 'muslin-archive')

async function download(tab, assetId, cut, desk) {
  const dialog = tab.locator('dialog')
  await tab.goto(origin + '/app?view=edit&source=' + assetId + '&cut=' + cut.id)
  await tab.locator('[aria-current=true]').getByRole('button', { name: 'Destination options' }).click()
  await tab.getByRole('button', { name: 'Download' }).click()
  await dialog.getByLabel('Destination').fill(desk.destination)
  await dialog.getByLabel('Recipient or custodian').fill(desk.controller)
  const [file, reply] = await Promise.all([tab.waitForEvent('download'), tab.waitForResponse(r => r.url().endsWith('/api/studio/download')),
    dialog.getByRole('button', { name: 'Download' }).click()])
  await dialog.waitFor({ state: 'hidden' })
  const id = await reply.headerValue('X-Muslin-Placement-Id'), filename = file.suggestedFilename()
  const digest = sha(await readFile(await file.path())), body = reply.request().postDataJSON()
  assert.equal(await reply.headerValue('Content-Disposition'), 'attachment; filename="' + filename + '"')
  assert.equal(filename, cut.id + '-' + id + '.png')
  assert.equal(digest, cut.digest)
  assert.deepEqual([body.cutId, body.destination, body.controller], [cut.id, desk.destination, desk.controller])
  return { id, filename, digest, body }
}

test('a logged address survives handoff and recovery without becoming publication evidence', async t => {
  const f = await fixture(t), { save, open } = await backups(t)
  await f.upgradeSchema()
  await f.storage().prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('reed','reed@example.test','Reed','admin','active',2)").run()
  const desk = { destination: 'Quay digest', controller: 'Sedge Desk' }
  const url = 'https://quay.example.com/proof-17', second = 'https://quay.example.com/proof-18'
  const { assetId, original: web, grant } = await swatch(f.native, {
    channels: ['website', 'organic'], terms: 'Website and organic', placements: [desk.destination, url, second],
    handoffs: [desk.destination + '/' + desk.controller],
  })
  const organic = await f.native('project.edit', { cutId: web.id, channel: 'organic' })
  assert.equal(organic.digest, web.digest)
  const tab = await screen(t, f, { headers: { Cookie: await f.sessionFor('reed') } })
  const file = await download(tab, assetId, organic, desk)
  await tab.goto(origin + '/app?view=edit&source=' + assetId + '&cut=' + web.id)
  await tab.locator('[aria-current=true]').getByRole('button', { name: 'Destination options' }).click()
  await tab.getByRole('button', { name: 'Log external copy' }).click()
  const dialog = tab.getByRole('dialog')
  await dialog.getByLabel('Destination').fill(desk.destination)
  await dialog.getByLabel('Recipient or custodian').fill(desk.controller)
  await dialog.getByLabel('Its web address').fill(url)
  await dialog.getByRole('button', { name: 'Log external copy' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await tab.close()

  // Another operator finds the existing record. A different address cannot replace it.
  const [first] = await f.native('placement.find', { url })
  assert.deepEqual([first.actor, first.status, first.receipt], ['reed', 'delivered', undefined])
  const record = input => f.native('placement.record', { cutId: web.id, ...desk, ...input })
  assert.equal((await record({ url })).id, first.id)
  const conflict = await f.request('/api/studio/placement.record', {
    headers: { Cookie: f.cookie }, body: { placementId: first.id, url: second },
  })
  assert.equal(conflict.status, 409)
  const other = await record({ url: second }), unknown = await record({})
  const twin = await record({ cutId: organic.id, url })
  const link = await f.native('placement.publish', { cutId: web.id, ...desk })
  const copies = [first, other, unknown, twin, file, link]
  assert.equal(new Set(copies.map(p => p.id)).size, copies.length)
  function check(archive, { id }, cut, status, observedState = 'unconfirmed') {
    const p = archive.snapshot.placements.find(p => p.id === id)
    assert.deepEqual([p.details.status, p.observedState], [status, observedState], id)
    assert.deepEqual([p.edit.id, p.details.digest, p.destination, p.controller], [cut.id, cut.digest, desk.destination, desk.controller])
    assert.deepEqual(p.grants, [{ id: grant.id, version: 1 }])
    assert.equal(p.details.url, undefined)
    return p.details
  }
  const archive = await f.native('archive.export', {})
  assert.equal(archive.snapshot.placements.length, copies.length)
  assert.equal(check(archive, first, web, 'delivered').actor, 'reed')
  check(archive, other, web, 'delivered')
  check(archive, unknown, web, 'recorded')
  check(archive, twin, organic, 'delivered')
  assert.equal(check(archive, file, organic, 'delivered').filename, file.filename)
  check(archive, link, web, 'available', 'live')
  const { historyId } = await f.native('archive.restore', { archive, sha256: archive.sha256 })
  const before = await save(f, 'quay.rer')

  await f.native('rights.record_withdrawal', { grantId: grant.id, channel: 'website', reason: 'Web use ended' })
  const asked = await f.native('placement.remove', { placementId: first.id, request: 'Please remove proof 17' })
  const evidence = 'Sedge Desk confirmed proof 18 was removed'
  await f.native('placement.reconcile', { placementId: other.id, custodianReceipt: evidence })
  const { stops } = await f.native('archive.export', { stops: true })
  const restored = await open(before)
  assert.equal((await restored.native('archive.restore', { stops })).inForce, true)
  await restored.start()
  const current = await restored.native('archive.export', {})
  assert.equal(check(current, first, web, 'removal requested').request.at, asked.request.at)
  assert.equal(check(current, other, web, 'removed', 'removed').removal, 'custodian_confirmed')
  assert.equal(check(await f.native('archive.export', {}), other, web, 'removed', 'removed').evidence, evidence)
  check(current, unknown, web, 'removal required')
  check(current, twin, organic, 'delivered')
  check(current, file, organic, 'delivered')
  check(current, link, web, 'blocked', 'disabled')
  assert.equal((await restored.request(link.url)).status, 410)
  const withdrawn = current.snapshot.rightsHistory.filter(e => e.action === 'withdrawn' && e.grant.id === grant.id)
  assert.deepEqual(withdrawn.map(e => e.details.channel), ['website'])
  assert.equal((await restored.native('rights.check', { cutId: web.id })).allowed, false)
  assert.equal((await restored.native('rights.check', { cutId: organic.id })).allowed, true)
  const { items } = await restored.tool('placement.find', { assetId })
  assert.deepEqual([first, other, unknown, twin].map(p => items.find(item => item.id === p.id).url), [url, second, null, url])
  assert.deepEqual(await restored.native('archive.export', { historyId }), archive)
  const agent = await archivist(restored)
  assert.equal((await restored.tool('archive.export', {}, agent, undefined, 'after-stops')).sha256, current.sha256)
  for (const read of [restored.native, (action, input) => restored.tool(action, input, agent)]) {
    const { matches } = await read('archive.search', { historyId, query: first.id })
    const row = matches.find(p => p.kind === 'placements' && p.reference === first.id)
    assert.match(row.summary, /\bunconfirmed\b/)
    assert.doesNotMatch(row.summary, /\blive\b/)
  }

  // The same bytes on the surviving channel are a logged copy and an issued file. Only the latter can be handed on.
  const back = await screen(t, restored)
  await back.goto(origin + '/app?view=all')
  const entry = p => back.locator('#placement-' + p.id)
  await entry(file).getByRole('checkbox').check()
  assert.equal(await entry(twin).getByRole('checkbox').count(), 0)
  await entry(twin).getByRole('button', { name: /Trace placement/ }).click()
  const trace = await back.getByRole('dialog').innerText()
  for (const fact of [twin.id, organic.id, organic.digest, url]) assert.ok(trace.includes(fact), fact)
  assert.match(trace, /\b(?:unconfirmed|unverified|not confirmed|not verified)\b/i)
  assert.doesNotMatch(trace, /\blive\b/i)
})

test('a current backup and an older one with later stops both keep a requested download out of handoffs', async t => {
  const f = await fixture(t), { save, open, refused } = await backups(t)
  await f.upgradeSchema()
  const desk = { destination: 'Autumn mailer', controller: 'Harbor Desk' }
  const { assetId, original: cut } = await swatch(f.native, { handoffs: [desk.destination + '/' + desk.controller] })
  const tab = await screen(t, f)
  const first = await download(tab, assetId, cut, desk), twin = await download(tab, assetId, cut, desk)
  assert.notEqual(first.id, twin.id)
  assert.notEqual(first.filename, twin.filename)
  const earlier = await save(f, 'before.rer')
  const request = 'Private message to the desk about the first copy only'
  const asked = await f.native('placement.remove', { placementId: first.id, request })
  const { stops } = await f.tool('archive.export', { stops: true }, await archivist(f), undefined, 'after-request')
  assert.deepEqual(stops.removalRequests.map(({ placementId, at }) => [placementId, at]), [[first.id, asked.request.at]])
  assert.ok(!JSON.stringify(stops).includes(request))
  const current = await save(f, 'after.rer')

  // A current installation backup carries the original private record, without applying any list.
  const latest = await open(current)
  await latest.start()
  const [kept] = await latest.native('placement.find', { placementId: first.id })
  assert.deepEqual([kept.status, kept.request.text, kept.request.at], ['removal requested', request, asked.request.at])
  const restored = await open(earlier)
  assert.equal((await restored.native('placement.find', { placementId: first.id }))[0].status, 'delivered')
  const put = await restored.tool('archive.restore', { stops }, await archivist(restored), undefined, 'put-back')
  assert.equal(put.inForce, true)
  await restored.start()
  const [back] = await restored.native('placement.find', { placementId: first.id })
  assert.deepEqual([back.status, back.removal, back.request?.at], ['removal requested', 'requested', asked.request.at])
  assert.equal(back.request.text, undefined)
  assert.equal(back.request.restoredFrom, stops.madeAt)
  assert.equal(put.added.removalRequests, 1)
  assert.equal(put.added.removals, 0)
  assert.equal(put.notHere.removalRequests, 0)
  assert.equal((await restored.request('/api/studio/download', { headers: { Cookie: restored.cookie }, body: first.body })).status, 409)
  assert.equal((await restored.native('archive.restore', { stops })).added.removalRequests, 0)
  assert.deepEqual((await restored.native('archive.export', { stops: true })).stops.removalRequests, stops.removalRequests)
  await refused(earlier, current, stop)

  for (const studio of [latest, restored]) {
    const { placements } = await studio.native('studio', {})
    assert.equal(placements.length, 2)
    const { snapshot } = await studio.native('archive.export', {})
    const historical = snapshot.placements.find(p => p.id === first.id)
    assert.equal(historical.observedState, 'unconfirmed')
    assert.deepEqual([historical.edit.id, historical.details.filename, historical.details.digest, historical.details.request.at],
      [cut.id, first.filename, first.digest, asked.request.at])
    const page = await screen(t, studio)
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin })
    await page.goto(origin + '/app?view=all')
    const row = id => page.locator('#placement-' + id)
    for (const { id, filename, digest } of [first, twin]) {
      const p = placements.find(p => p.id === id)
      assert.deepEqual([p.cutId, p.filename, p.digest], [cut.id, filename, digest])
      await row(id).getByRole('button', { name: /Trace placement/ }).click()
      const drawer = page.getByRole('dialog')
      const trace = await drawer.innerText()
      for (const fact of [id, cut.id, filename, digest]) assert.ok(trace.includes(fact))
      await drawer.getByRole('button', { name: 'Close' }).click()
    }
    assert.equal(await row(first.id).getByRole('checkbox').count(), 0)
    await row(twin.id).getByRole('checkbox').check()
    await page.getByRole('button', { name: 'Copy handoff' }).click()
    await page.getByRole('button', { name: 'Copy handoff', disabled: false }).waitFor()
    const list = await page.evaluate(() => navigator.clipboard.readText())
    for (const fact of [twin.id, cut.id, twin.filename, twin.digest, desk.controller, desk.destination]) assert.ok(list.includes(fact), fact)
    assert.ok(!list.includes(first.id) && !list.includes(request))
  }
})

test('after two recoveries a download can be handed on without being reported as published', async t => {
  const f = await fixture(t), { save, open } = await backups(t)
  await f.upgradeSchema()
  await f.storage().prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
    VALUES('fin','fin@example.test','Fin Finch','admin','active',2)`).run()
  const arbor = { destination: 'Arbor circular', controller: 'Nora Desk' }
  const grove = { destination: 'Grove guide', controller: 'Kai Press' }
  const lagoon = { destination: 'Lagoon bulletin', controller: 'Mint Studio' }
  const { assetId, original: web, grant } = await swatch(f.native, {
    terms: 'Website and organic launch', channels: ['website', 'organic'],
    handoffs: [arbor, grove, lagoon].map(({ destination, controller }) => destination + '/' + controller),
  }, 193)
  const organic = await f.native('project.edit', { cutId: web.id, channel: 'organic' })
  const square = await f.native('project.edit', { cutId: web.id, channel: 'organic', format: 'square' })
  assert.equal(organic.digest, web.digest)
  assert.notEqual(square.digest, organic.digest)
  const closed = await f.native('placement.publish', { cutId: web.id, ...arbor })
  const page = await f.native('placement.publish', { cutId: organic.id, ...grove })
  const headers = { Cookie: await f.sessionFor('fin') }
  const first = await screen(t, f, { headers })
  const ended = await download(first, assetId, web, arbor)
  const asked = await download(first, assetId, organic, arbor)
  const twin = await download(first, assetId, organic, arbor)
  const retired = await download(first, assetId, organic, grove)
  const other = await download(first, assetId, organic, grove)
  const bulletin = await download(first, assetId, square, lagoon)
  await first.close()
  const files = [
    [ended, 'removal required'], [asked, 'removal requested'], [retired, 'removed'],
    [twin, 'delivered'], [other, 'delivered'], [bulletin, 'delivered'],
  ]
  assert.equal(new Set(files.map(([file]) => file.id)).size, files.length)
  assert.equal((await f.request('/api/studio/archive.export', { headers, body: { stops: true } })).status, 403)
  const before = await save(f, 'before.rer'), agent = await archivist(f)
  await f.native('rights.record_withdrawal', { grantId: grant.id, channel: 'website', reason: 'Web campaign ended' })
  const withdrawal = await f.tool('archive.export', { stops: true }, agent, undefined, 'web-closed')
  await f.native('placement.remove', { placementId: asked.id, request: 'Retire the first Arbor copy' })
  await f.native('placement.reconcile', { placementId: retired.id, custodianReceipt: 'First Grove copy retired' })
  const latest = await f.tool('archive.export', { stops: true }, agent, undefined, 'desk-updates')

  // After interruption, another authorized agent resumes with just the backup and the saved lists.
  const restored = await open(before)
  const put = (studio, auth, list, key) => studio.tool('archive.restore', list, auth, undefined, key)
  assert.equal((await put(restored, await archivist(restored), withdrawal, 'first-stop')).inForce, true)
  await restored.start()
  const returning = await archivist(restored, 'returning-archivist')
  assert.equal((await put(restored, returning, withdrawal, 'repeat-stop')).added.withdrawals, 0)
  assert.equal((await put(restored, returning, latest, 'finish')).inForce, true)
  await restored.start()

  async function check(studio) {
    // The owner can trace the original administrator's downloads while that administrator is held for a new invitation.
    const staff = await studio.request('/api/studio/studio', { headers: { Cookie: await studio.sessionFor('fin') }, body: {} })
    assert.equal(staff.status, 403)
    const request = body => studio.request('/api/studio/download', { headers: { Cookie: studio.cookie }, body })
    assert.equal((await request({ cutId: web.id, ...arbor })).status, 410)
    assert.equal((await request({ cutId: organic.id, destination: grove.destination, controller: arbor.controller })).status, 403)
    const { placements } = await studio.native('studio', {})
    assert.equal(placements.length, files.length + 2)
    const { items } = await studio.tool('placement.find', { assetId })
    const tab = await screen(t, studio)
    await tab.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin })
    await tab.goto(origin + '/app?view=all')
    await tab.locator('#placement-' + twin.id).waitFor()
    for (const [{ id, filename, digest, body }, status] of files) {
      const p = placements.find(p => p.id === id)
      assert.deepEqual([p.cutId, p.filename, p.digest, p.destination, p.controller, p.status],
        [body.cutId, filename, digest, body.destination, body.controller, status])
      assert.equal(items.find(item => item.id === id).status, status)
      const box = tab.locator('#placement-' + id).getByRole('checkbox')
      if (status === 'delivered') await box.check()
      else assert.equal(await box.count(), 0)
    }
    await tab.getByRole('button', { name: 'Copy handoff' }).click()
    await tab.getByRole('button', { name: 'Copy handoff', disabled: false }).waitFor()
    const text = await tab.evaluate(() => navigator.clipboard.readText())
    const entries = text.split('\n\n').filter(entry => entry.includes('.png'))
    assert.equal(entries.length, 3)
    for (const file of [ended, asked, retired]) assert.ok(!text.includes(file.id))
    for (const [i, file] of [twin, other, bulletin].entries())
      for (const fact of [file.filename, file.digest, file.body.destination, file.body.controller])
        assert.ok(entries[i].includes(fact), fact)
    await tab.close()

    const archive = await studio.native('archive.export', {})
    const at = id => archive.snapshot.placements.find(p => p.id === id)
    assert.equal((await studio.request(closed.url)).status, 410)
    assert.equal(at(closed.id).observedState, 'disabled')
    const live = await studio.request(page.url)
    assert.equal(live.status, 200)
    assert.equal(sha(new Uint8Array(await live.arrayBuffer())), organic.digest)
    assert.equal(at(page.id).observedState, 'live')
    for (const [{ id, filename, digest, body }, status] of files) {
      const p = at(id)
      assert.deepEqual([p.edit.id, p.details.digest, p.destination, p.controller], [body.cutId, digest, body.destination, body.controller])
      assert.deepEqual([p.details.filename, p.details.status, p.observedState],
        [filename, status, status === 'removed' ? 'removed' : 'unconfirmed'])
    }
    return archive
  }

  // Carry the private history through a second installation backup as well as exporting fresh records.
  const archive = await check(restored)
  const { historyId } = await restored.native('archive.restore', { archive, sha256: archive.sha256 })
  const next = await save(restored, 'resumed.rer')
  const list = await restored.tool('archive.export', { stops: true }, returning, undefined, 'resumed')
  const again = await open(next), reader = await archivist(again)
  assert.equal((await put(again, reader, list, 'second-restore')).inForce, true)
  await again.start()
  assert.equal((await check(again)).sha256, archive.sha256)
  assert.equal((await again.native('archive.export', { historyId })).sha256, archive.sha256)
  const found = await again.tool('archive.search', { historyId, query: 'live' }, reader)
  assert.deepEqual(found.matches.filter(row => row.kind === 'placements').map(row => row.reference), [page.id])
})

/** A new installation: every table, and nothing in it. */
async function empty(t) {
  const worker = new Miniflare(convertV4MiniflareOptions({ modules: true, script: 'export default {}', compatibilityDate: '2026-09-08', d1Databases: ['DB'], cf: false, telemetry: { enabled: false } }))
  t.after(() => worker.dispose())
  const db = await worker.getD1Database('DB')
  for (const file of (await readdir('migrations/core')).filter(file => file.endsWith('.sql')).sort())
    await db.batch(unstable_splitSqlQuery(await readFile(join('migrations/core', file), 'utf8')).map(statement => db.prepare(statement)))
  return db
}

test('an older backup is not put together with a later one once somebody was erased or something was stopped between them', async t => {
  const f = await fixture(t), other = await fixture(t), { root, save, refused } = await backups(t)
  for (const studio of [f, other]) await studio.upgradeSchema()
  const gone = await swatch(f.tool, {}, 50), kept = await swatch(f.tool, {}, 80)
  const first = await save(f, 'first.rer')
  await kept.withdraw(kept.grant.id)
  const stopped = await save(f, 'stopped.rer')
  await f.native('proof.erase', { assetId: gone.assetId })
  const erased = await save(f, 'erased.rer'), again = await save(f, 'again.rer')
  const elsewhere = await save(other, 'elsewhere.rer')

  for (const path of [first, stopped]) await refused(path, erased, erasure)
  await refused(first, stopped, stop)

  // Every other restore goes on to the shared command as it was asked for.
  const seen = [], restores = wholeRestores({ legacyRecovery: true, import: async context => (seen.push(context), 'restored') })
  assert.equal(restores.legacyRecovery, true)
  const damaged = join(root, 'damaged.rer'), cut = join(root, 'cut.rer'), lines = (await readFile(stopped, 'utf8')).split('\n')
  await writeFile(damaged, '{"kind":')
  // All its records are there. Only the end that proves them is missing.
  await writeFile(cut, lines.slice(0, -2).join('\n') + '\n')
  const asked = [{ path: first }, { path: erased }, { path: stopped }, { path: erased, journal: again }, { path: first, journal: first },
    { path: erased, journal: first }, { path: stopped, journal: first }, { path: first, journal: elsewhere },
    { path: first, journal: damaged }, { path: damaged, journal: stopped }, { path: first, journal: cut }]
  for (const context of asked) assert.equal(await restores.import(context), 'restored')
  assert.deepEqual(seen, asked)
  await assert.rejects(commandAdapter.portability.import({ root, target: 'local', path: first, journal: cut }), { code: 'transfer_failed', message: /closing_missing/ })
})

test('a later backup joins an older one only when nobody took anything back and nothing was stopped in between', async t => {
  const f = await fixture(t, ['studio:proof', 'studio:transfer', 'studio:evidence:status', 'studio:evidence:response', 'studio:evidence:rights', 'studio:evidence:source', 'stops:write'])
  await f.upgradeSchema()
  const { save, refused } = await backups(t)
  const use = channel => ({ publisher: origin, purpose: 'Launch', channel, territory: 'Worldwide', audience: 'Public' })
  const person = key => ({ name: key + ' Example', contact: key + '@customer.example' })
  const scope = (key, channel, more) => ({ ...use(channel), edits: ['verbatim', 'technical'], attribution: person(key).name, disclosure: 'No payment.', ...more })
  const words = channel => `You may use this on ${channel}.`
  /** Answers as the customer does, on the private page behind one link. */
  const pageOf = (key, { packet }) => async (path, body) => {
    const link = new URL(packet.url)
    const response = await f.request(link.pathname + '/' + path, { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, body: { name: person(key).name, ...body } })
    assert.ok(response.ok, key + ' ' + path + ' ' + response.status)
  }
  const ask = async (key, contact = key) => {
    const request = await f.tool('proof.request.prepare', { key, participant: { ...person(key), contact: person(contact).contact }, prompts: ['What changed?'], recordingTerms: 'Private until you choose a use.',
      choices: ['website', 'organic'].map(id => ({ id, language: words(id), scope: scope(key, id) })) })
    return { key, ...request, post: pageOf(key, await f.native('proof.request.packet', { requestId: request.requestId, linkId: request.linkId })) }
  }
  const answer = async (request, choices = ['website', 'organic']) => {
    await request.post('answer', { outcome: 'returned', recordingAccepted: true, choices, text: `The launch went out on time, says ${request.key}.` })
    const { response: { receiptId } } = await f.tool('proof.response.read', { requestId: request.requestId })
    return { ...request, receiptId, ...await f.tool('proof.source.attach', { requestId: request.requestId, key: 'page', receiptId }) }
  }
  /** An exact quote from their answer, as a review shows it. */
  const quoted = async request => ({ ...request, quote: await f.native('proof.story.edit', { requestId: request.requestId, sourceId: request.sourceId, kind: 'quote', ranges: [{ start: 0, end: 27 }] }) })
  /** A review of that quote for the website, on a private page of its own. */
  const review = async ({ key, requestId, quote }, name, more) => pageOf(key, await f.native('rights.request', { requestId, key: name, revisionId: quote.id, version: quote.version,
    choices: [{ id: 'website', language: words('website'), scope: scope(key, 'website', more) }] }))
  const mailed = async request => ({ ...request, ...await f.tool('proof.source.attach', { requestId: request.requestId, key: 'mail', kind: 'business_evidence', text: `By mail, from ${request.key}.`,
    speaker: person(request.key).name, sourceRef: 'Mail 41', custodian: 'Owner', capturedAt: '2026-12-09T09:00:00.000Z', identityEvidence: 'Sent from the address on the order' }) })
  /** What a letter or a mail says, recorded as evidence. */
  const letter = async ({ key, requestId, sourceId }, version, more = {}, dates) => f.native('rights.record_evidence', { requestId, subject: { kind: 'source', id: sourceId }, key: 'letter-' + version, expectedVersion: version,
    authority: { holder: person(key).name, capacity: 'Wrote it', evidence: 'Synthetic mail' }, outcome: 'granted', language: words('website'), scope: scope(key, 'website', dates), ...more })
  const wall = (key, day, ...permissions) => f.tool('import.apply', { product: 'senja', sourceSet: 'wall', asOf: `2026-12-0${day}T00:00:00Z`,
    items: [{ sourceId: key, text: 'Imported words of ' + key, contributor: { name: key, email: person(key).contact }, permissions: permissions.map((decision, at) => ({ sourceId: 'mail', version: at + 1, action: 'publication', decision })) }] })
  const picture = async green => {
    const made = await swatch(f.tool, {}, green)
    return { ...made, page: await f.tool('placement.publish', { cutId: made.original.id, destination: 'Swatch ' + green, controller: 'Desk' }) }
  }
  const lasting = id => f.storage().prepare(`INSERT INTO agent_door_standing_approvals(id,business,installation,owner,native_owner,surface,rule,classes,granted_at,granted_by_approval)
    VALUES(?1,'','synthetic','owner-native','owner-native','muslin.request.'||?1,'first-send','["external"]','2026-12-01T00:00:00Z','asked')`).bind(id).run()
  const takeBack = id => f.storage().prepare("UPDATE agent_door_standing_approvals SET revoked_at='2026-12-02T00:00:00Z',revoked_by='owner-native' WHERE id=?").bind(id).run()

  const people = {}
  for (const key of ['withdraws', 'refuses', 'shortens', 'quiet']) people[key] = await answer(await ask(key))
  for (const key of ['returns', 'agrees']) people[key] = await quoted(await answer(await ask(key)))
  const waiting = await review(people.returns, 'first')
  for (const key of ['declines', 'closes', 'renews', 'asked', 'called-off', 'closed-before']) people[key] = await ask(key)
  // Its link is closed in both backups. Only the cancellation comes after the first.
  await f.native('proof.request.expire', { requestId: people['closed-before'].requestId, linkId: people['closed-before'].linkId })
  for (const key of ['ends', 'answers', 'confirms']) people[key] = await mailed(await ask(key))
  for (const key of ['ends', 'answers', 'confirms']) people[key].record = await letter(people[key], 0)
  const ended = await picture(40), removed = await picture(70)
  await wall('imported', 1, 'allowed')
  await wall('never', 1, 'declined')
  await lasting('first')
  const first = await save(f, 'first.rer')

  // New work and a new yes, and stops about things that only the later backup knows.
  await f.native('rights.confirm_evidence', { requestId: people.confirms.requestId, recordId: people.confirms.record.id })
  await letter(people.confirms, 1, {}, { endsAt: null })
  await answer(await ask('newcomer'))
  await answer(people.asked)
  await (await review(people.agrees, 'as-given'))('answer', { outcome: 'confirmed', choices: ['website'] })
  await letter(people.quiet, 0, { scope: scope('quiet', 'newsletter'), language: words('newsletter') })
  await wall('latecomer', 2, 'allowed')
  const closed = await ask('brief'), taken = await answer(await ask('changed')), shown = await picture(100)
  await f.native('proof.request.expire', { requestId: closed.requestId, linkId: closed.linkId })
  await f.tool('proof.request.cancel', { requestId: (await ask('passing')).requestId })
  await taken.post('withdraw', { key: 'all', choice: 'private_intake', type: 'withdraw' })
  await (await ask('stranger')).post('answer', { outcome: 'declined', recordingAccepted: false, choices: [] })
  await shown.withdraw(shown.grant.id)
  await f.tool('placement.remove', { placementId: shown.page.id })
  await wall('outsider', 2, 'declined')
  await lasting('later')
  await takeBack('later')
  let latest = await save(f, 'work.rer')
  const db = await empty(t)
  const restores = wholeRestores({ import: async ({ path, journal }) => importArchive(await createPortability({ db, policy }), path, [], journal) })
  assert.equal((await restores.import({ path: first, journal: latest })).laterArchive, true)
  const count = async (from, table) => (await from.prepare('SELECT count(*) AS n FROM ' + table).first()).n
  assert.equal(await count(db, 'proof_requests'), 15)
  assert.equal(await count(f.storage(), 'proof_requests'), 20)

  const noMail = async at => {
    const { result } = await f.rpc(f.token, 'tools/call', { name: 'muslin.stops.take', arguments: { stops: [{ email: 'unknown@customer.example', at, said_to: 'The shop' }], idempotency_key: 'no-mail-' + at } })
    assert.equal(result.structuredContent.taken, 1)
  }
  // Each of these is about something the backup before it still holds open, or about mail to a person.
  const stops = {
    withdrawal: () => people.withdraws.post('withdraw', { key: 'site', choice: 'website', type: 'withdraw' }),
    'a smaller use': () => people.quiet.post('withdraw', { key: 'site', choice: 'website', type: 'narrow', note: 'First name only.' }),
    'a no on the page': () => people.declines.post('answer', { outcome: 'declined', recordingAccepted: false, choices: [] }),
    'a no by the same person to another request': async () => (await ask('again', 'closes')).post('answer', { outcome: 'declined', recordingAccepted: false, choices: [] }),
    'a no by letter': () => letter(people.refuses, 0, { outcome: 'declined', language: 'Please do not use it any more.' }),
    'an earlier end for a use from the page': () => letter(people.shortens, 0, {}, { endsAt: '2027-03-01T00:00:00.000Z' }),
    'an earlier end for a use from a mail': () => letter(people.ends, 1, {}, { endsAt: '2027-03-01T00:00:00.000Z' }),
    'a use not given on the page after a mail': () => people.answers.post('answer', { outcome: 'returned', recordingAccepted: true, choices: ['organic'], text: 'Only the post, please.' }),
    'a review sent back': () => waiting('answer', { outcome: 'changes_requested', comment: 'Please leave out the date.' }),
    'a review confirmed with narrower terms': async () => (await review(people.agrees, 'unchanged-words', { edits: ['verbatim'] }))('answer', { outcome: 'confirmed', choices: ['website'] }),
    'a review confirmed with an earlier end': async () => (await review(people.agrees, 'until-march', { endsAt: '2027-03-01T00:00:00.000Z' }))('answer', { outcome: 'confirmed', choices: ['website'] }),
    'an ended permission': () => ended.withdraw(ended.grant.id),
    'a removed page': () => f.tool('placement.remove', { placementId: removed.page.id }),
    'a closed link': () => f.native('proof.request.expire', { requestId: people.closes.requestId, linkId: people.closes.linkId }),
    'a replaced link': () => f.native('proof.request.reissue', { requestId: people.renews.requestId, linkId: people.renews.linkId }),
    'a cancelled request': () => f.tool('proof.request.cancel', { requestId: people['called-off'].requestId }),
    'a cancelled request whose link was closed before': () => f.tool('proof.request.cancel', { requestId: people['closed-before'].requestId }),
    'an import that turned to no': () => wall('imported', 3, 'allowed', 'withdrawn'),
    'a lasting yes taken back from agents': () => takeBack('first'),
    'a wish for no more mail on the page': () => people.agrees.post('stop', {}),
    'a wish for no more mail told to another tool, by somebody new here': () => noMail('2026-11-02'),
    'the same wish on a later day': () => noMail('2026-12-01'),
  }
  for (const [name, change] of Object.entries(stops)) {
    const before = latest
    await change()
    latest = await save(f, name.replaceAll(' ', '-') + '.rer')
    await refused(before, latest, stop, name)
  }
  await refused(first, latest, stop)
})
