import assert from 'node:assert/strict'
import test from 'node:test'
import { NAME, stops, studio, use } from './ending-studio.mjs'
import { origin, swatch } from './studio-worker.mjs'

// Run after pnpm run build. The weekly read compares where a copy outside Muslin is recorded with the places its permission
// names. Everybody and every address here is made up.
const quiet = { MAIL_PROVIDER: 'none' }, reads = ['studio:read', 'studio:evidence:response', 'studio:evidence:grant'].join(' ')
const PAGE = 'https://partner.example.com/customers', ELSEWHERE = 'https://reseller.example.com/customers'
const overview = (f, key, more) => f.tool('placement.find', { overview: true, ...more }, key)
const record = (f, cut, destination, url, controller = 'Partner desk') =>
  f.tool('placement.record', { cutId: cut.id, destination, controller, ...url && { url } })
const at = (rows, { id }) => rows.find(({ placementId }) => placementId === id)
/** What the read says apart from the moment it was made. */
const still = ({ asOf: _asOf, newSince: _since, ...told }) => told
/** The same picture under permission of its own, so that no other permission covers its copies. */
let green = 10
const picture = (f, terms) => swatch(f.tool, terms, green++)

test('a copy recorded at an address the permission does not name is told apart from one it names, also after a restart', async t => {
  const f = await studio(t, quiet), key = await f.authorize('friday', reads)
  const { assetId, original, grant } = await picture(f, { holder: 'Lee Painter', placements: ['Partner page', PAGE] })
  const named = await record(f, original, 'Customer stories', PAGE + '?utm_source=muslin'), byName = await record(f, original, 'Partner page')
  const other = await record(f, original, 'Reseller page', ELSEWHERE)

  const told = await overview(f, key)
  assert.deepEqual(told.mustComeDown, [])
  assert.deepEqual(told.shown.map(({ placementId }) => placementId).sort(), [named.id, byName.id].sort())
  assert.deepEqual(told.shown.map(({ check }) => check), [undefined, undefined])
  assert.equal(told.counts.unclear, 1)
  const row = at(told.unclear, other)
  assert.deepEqual([row.place, row.url, row.who, row.looksAfter], ['Reseller page', ELSEWHERE, 'Lee Painter', 'Partner desk'])
  assert.deepEqual(row.permissionNames, [{ grantId: grant.id, assetId, places: ['Partner page', PAGE] }])
  // The list was made for Muslin's own links, so it does not say that the copy is forbidden either.
  assert.ok(row.why && row.check && row.next)
  assert.equal((await f.native('rights.check', { cutId: original.id })).allowed, true)

  const before = still(told)
  await f.start()
  assert.deepEqual(still(await overview(f, key)), before)

  // A restriction comes first, and a copy that is gone is told of no more.
  await f.tool('rights.record_withdrawal', { grantId: grant.id, channel: 'website', reason: 'Ended' })
  const over = await overview(f, key)
  assert.deepEqual([over.unclear, over.shown], [[], []])
  assert.deepEqual(over.mustComeDown.map(({ placementId }) => placementId).sort(), [named.id, byName.id, other.id].sort())
  assert.ok(over.mustComeDown.every(item => item.why && !item.check))
  assert.equal((await f.native('rights.check', { cutId: original.id })).allowed, false)
  await f.tool('placement.reconcile', { placementId: other.id, custodianReceipt: 'The reseller took it down' })
  assert.deepEqual((await overview(f, key)).mustComeDown.map(({ placementId }) => placementId).sort(), [named.id, byName.id].sort())
})

test('without a place to compare, the read says what is not known and approves nothing', async t => {
  const f = await studio(t, quiet), key = await f.authorize('friday', reads)
  const silent = await record(f, (await picture(f)).original, 'Reseller page', ELSEWHERE)
  const everywhere = await record(f, (await picture(f, { placements: ['*'] })).original, 'Reseller page', ELSEWHERE)
  const nameOnly = await record(f, (await picture(f, { placements: ['Partner page'] })).original, 'Partner page', PAGE)
  // The place can be written as an address too. The address recorded for the copy counts for more.
  const moved = await record(f, (await picture(f, { placements: [PAGE] })).original, PAGE, ELSEWHERE)
  const almost = await record(f, (await picture(f, { placements: ['partner.example.com'] })).original, 'Partner site', PAGE)
  const managed = await f.share((await picture(f)).original)
  const sent = await picture(f, { handoffs: ['press-desk/kim'] })
  assert.equal((await f.request('/api/studio/download', { body: { cutId: sent.original.id, destination: 'press-desk', controller: 'kim' }, headers: { Cookie: f.session() } })).status, 200)
  const { shown, unclear } = await overview(f, key)
  assert.deepEqual(shown.filter(({ place }) => place === 'press-desk').map(({ check }) => check), [undefined])
  const missing = at(shown, silent).check
  assert.ok(missing && at(shown, nameOnly).check)
  assert.equal(at(shown, everywhere).check, missing)
  assert.notEqual(at(shown, nameOnly).check, missing)
  assert.deepEqual(at(shown, nameOnly).permissionNames.map(({ places }) => places), [['Partner page']])
  assert.equal(at(shown, silent).permissionNames, undefined)
  // Muslin holds its own links to the list when they are made.
  assert.equal(at(shown, managed).check, undefined)
  assert.deepEqual(unclear.map(({ placementId }) => placementId).sort(), [moved.id, almost.id].sort())
  assert.ok(unclear.every(row => row.why && row.check && row.next))
})

test('one permission of several for a picture that names the place is enough, and one that is over is not', async t => {
  const f = await studio(t, quiet), key = await f.authorize('friday', reads), website = { publishers: [origin], purposes: ['Launch'], audiences: ['Public'], territories: ['Worldwide'], edits: ['crop', 'text'] }
  const { assetId, original: first } = await picture(f, { placements: ['Home'] })
  const wider = await f.tool('rights.record_evidence', { assetId, holder: 'Example', terms: 'Partner too', evidence: 'Mail 2', channels: ['website'], ...website, placements: ['Partner page'] })
  const both = await f.tool('project.edit', { cutId: first.id, hook: 'Under both' })
  assert.equal(both.grantIds.length, 2)
  const under = await record(f, both, 'Partner page'), before = await record(f, first, 'Partner page')
  const told = await overview(f, key)
  assert.equal(at(told.shown, under).check, undefined)
  // The version made before the second permission stands on the first alone.
  assert.deepEqual(at(told.unclear, before).permissionNames.map(g => g.places), [['Home']])
  await f.tool('rights.record_withdrawal', { grantId: wider.id, channel: 'website', reason: 'Partner page ended' })
  assert.deepEqual(at((await overview(f, key)).unclear, under).permissionNames, at(told.unclear, before).permissionNames)
})

test('a customer\'s review is compared with who they said may get the file, and stays private to who may read that', async t => {
  const f = await studio(t, quiet), key = await f.authorize('friday', reads), soon = stops(10)
  const paid = { id: 'paid', language: 'Show it in ads.', scope: { ...use, channel: 'paid', edits: ['verbatim', 'technical'], attribution: NAME, handoffs: ['Partner newsletter/Kim Partner'], endsAt: soon } }
  const dana = await f.answered('dana', [paid]), card = await dana.make('paid')
  const given = await record(f, card, 'Partner newsletter', undefined, 'Kim Partner'), other = await record(f, card, 'Reseller newsletter', undefined, 'Sam Reseller')
  const told = await overview(f, key), row = at(told.shown, other)
  assert.equal(at(told.shown, given).check, undefined)
  // The list is for files that are handed over. Muslin does not know whether this one was.
  assert.ok(row.check)
  assert.deepEqual(row.permissionNames.map(({ recipients }) => recipients), [['Partner newsletter/Kim Partner']])
  assert.deepEqual([row.who, told.unclear], [NAME, []])
  assert.equal(at(told.endsSoon, other).check, row.check)

  // Without the scopes that open the terms, the copy is still named and the list is not.
  const narrow = await overview(f, await f.authorize('library', 'studio:read'))
  assert.equal(at(narrow.shown, other).check, row.check)
  assert.deepEqual([at(narrow.shown, other).permissionNames, at(narrow.shown, other).permissionNamesNeed], [undefined, 'studio:evidence:grant'])
  assert.doesNotMatch(JSON.stringify(narrow), /Kim Partner\/|Partner newsletter\/|Dana/)
  // Nor does a colleague read what a customer of somebody else allowed.
  await f.storage().prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('bram','bram@example.test','Bram','admin','active',2)").run()
  const theirs = await (await f.request('/api/studio/placement.find', { headers: { Cookie: await f.sessionFor('bram') }, body: { overview: true } })).json()
  assert.deepEqual([at(theirs.shown, other).check, at(theirs.shown, other).permissionNames, at(theirs.shown, other).permissionNamesNeed], [row.check, undefined, undefined])

  await f.on(12)
  const later = await overview(f, await f.authorize('later', reads))
  assert.deepEqual(later.mustComeDown.map(({ placementId }) => placementId).sort(), [given.id, other.id].sort())
  assert.ok(later.mustComeDown.every(item => item.why && !item.check))
  await f.native('placement.reconcile', { placementId: given.id, custodianReceipt: 'Kim took it down' })
  await f.native('placement.reconcile', { placementId: other.id, custodianReceipt: 'Sam took it down' })
  assert.equal((await f.native('proof.erase', { requestId: dana.requestId })).erased, true)
  assert.doesNotMatch(JSON.stringify(await f.native('placement.find', { overview: true })), /Kim Partner|Sam Reseller|Reseller newsletter/)
})

test('a place from before the move keeps saying that nobody has compared it', async t => {
  const f = await studio(t, quiet)
  await f.native('import.apply', { product: 'senja', sourceSet: 'wall', asOf: new Date().toISOString(), items: [{ sourceId: 'ada', text: 'It paid for itself.', contributor: { name: 'Ada' },
    uses: [{ id: 'a', destination: ELSEWHERE, observedState: 'live' }],
    permissions: [{ sourceId: 'mail', version: 1, action: 'publication', decision: 'allowed', authority: 'Ada', terms: 'Only on ' + PAGE, recordedAt: '2026-01-02T00:00:00.000Z', reference: 'Mail 4', subject: 'text',
      scope: { publisher: 'Example', channel: 'website', purpose: 'Launch', audience: 'Public', territory: 'Worldwide', edits: ['verbatim'], attribution: 'Ada', disclosure: '', startsAt: null, endsAt: null } }] }] })
  const { shown: [row], unclear } = await f.native('placement.find', { overview: true })
  // Its terms name a place in prose alone. Muslin gives those words to compare and draws nothing from them.
  assert.ok(row.check)
  assert.deepEqual([row.oldPermission.map(({ terms }) => terms), unclear], [['Only on ' + PAGE], []])
})
