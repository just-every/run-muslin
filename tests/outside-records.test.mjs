import assert from 'node:assert/strict'
import test from 'node:test'
import { first } from '../src/studio/agent/paging.ts'
import { fixture, origin, swatch } from './studio-worker.mjs'

// Run after pnpm run build. What somebody wrote down about a customer's no or yes reaches the owner's own agent
// through muslin.outside.list, by id and time only.
const NAME = 'Nadia Example', WORDS = 'Friday planning takes ten minutes now.'
const use = { channel: 'website', publisher: origin, purpose: 'Launch', audience: 'Public', territory: 'Worldwide' }
const scope = { ...use, edits: ['verbatim', 'technical'], attribution: NAME }
const day = 86_400_000

async function studio(t) {
  const f = await fixture(t, ['studio:proof', 'studio:evidence:status', 'studio:evidence:grant', 'studio:transfer'])
  await f.upgradeSchema()
  const made = await f.request('/agents/api/keys', { headers: { Cookie: f.cookie }, body: { name: 'Look', access: 'look', days: 30 } })
  assert.equal(made.status, 201)
  const { key: { token: look } } = await made.json()
  const since = new Date(Date.now() - day).toISOString()
  const call = async (name, args) => {
    const { result } = await f.rpc(look, 'tools/call', { name, arguments: args })
    assert.ok(result.structuredContent, JSON.stringify(result))
    return result.structuredContent
  }
  const list = async (from = since) => {
    const { events } = await call('muslin.outside.list', { since: from })
    assert.doesNotMatch(JSON.stringify(events), /Nadia|customer\.example|ten minutes|Mail of/)
    return events
  }
  const told = async from => (await list(from)).map(({ kind, waits }) => [kind, waits])
  /** The words of a mail, kept under a request that was prepared for them. */
  const mailed = async (key, more = {}) => {
    const { requestId } = await f.tool('proof.request.prepare', { key, participant: { name: NAME, contact: key + '@customer.example' }, prompts: ['What changed?'], recordingTerms: 'Private until you choose a use.', choices: [] })
    const { sourceId } = await f.tool('proof.source.attach', { requestId, key, kind: 'business_evidence', text: WORDS, speaker: NAME, sourceRef: 'Mail 41', custodian: 'Owner',
      capturedAt: '2026-12-09T09:00:00.000Z', identityEvidence: 'Sent from the address on the order' })
    return { requestId, sourceId, ...more }
  }
  let version = 0
  const record = ({ requestId, sourceId }, expectedVersion, more, by = 'tool') => f[by]('rights.record_evidence', { requestId, subject: { kind: 'source', id: sourceId }, key: 'record-' + version++, expectedVersion,
    outcome: 'granted', authority: { holder: NAME, capacity: 'Wrote it', evidence: 'Mail of 9 December' }, language: 'Sure, put it on your website.', scope, ...more })
  const brief = await f.tool('brief.save', { brand: 'Tidewater', product: 'Planner', colour: '#14342b', hook: 'Every crew covered', cta: 'See the planner', audience: use.audience, channel: 'website', purpose: use.purpose, claimEvidence: 'Planner page' })
  const show = async ({ requestId, sourceId }) => {
    const { id: assetId } = await f.tool('asset.ingest', { requestId, sourceId })
    const { id: cutId } = await f.tool('variant.make', { assetId, briefId: brief.id, ...use, format: 'contribution', cardFormat: 'square' })
    return f.tool('placement.publish', { cutId, destination: 'Home page', controller: 'Web desk' })
  }
  return { ...f, call, list, told, mailed, record, show }
}

test('a yes by mail waits for a person, and a later no by letter takes its place until the page is cleared', async t => {
  const f = await studio(t), mail = await f.mailed('mail')
  assert.deepEqual(await f.told(), [])
  const { id: recordId } = await f.record(mail, 0)
  assert.deepEqual(await f.told(), [['yes_by_mail', true]])
  // `open` is ready to call with this key, and says what was recorded.
  const [{ open }] = await f.list()
  assert.deepEqual(open, { tool: 'muslin.proof.rights.inspect', args: mail })
  assert.match(JSON.stringify(await f.call(open.tool, open.args)), /Sure, put it on your website\./)
  await f.native('rights.confirm_evidence', { requestId: mail.requestId, recordId })
  assert.deepEqual(await f.told(), [['yes_by_mail', false]])

  const page = await f.show(mail)
  assert.equal((await f.request(page.url)).status, 200)
  await f.record(mail, 1, { outcome: 'declined', language: 'Please stop using my words.' })
  assert.equal((await f.request(page.url)).status, 410)
  assert.deepEqual(await f.told(), [['no_by_letter', true]])
  await f.tool('placement.remove', { placementId: page.id })
  assert.deepEqual(await f.told(), [])

  // A no about words that were never used leaves nothing to do. It is news for a week.
  await f.record(await f.mailed('unused'), 0, { outcome: 'declined', language: 'No, thank you.' })
  assert.deepEqual(await f.told(), [['no_by_letter', false]])
  // Another administrator's customers are theirs.
  await f.storage().prepare("UPDATE proof_requests SET owner='somebody-else'").run()
  assert.deepEqual(await f.told(), [])
})

test('a use that reached its end date or was restricted is told once it has ended, and not before', async t => {
  const f = await studio(t), mail = await f.mailed('dated')
  await f.record(mail, 0, {}, 'native')
  const page = await f.show(mail), endsAt = new Date(Date.now() + 3_000).toISOString()
  await f.record(mail, 1, { language: 'Only until tonight.', scope: { ...scope, endsAt } }, 'native')
  assert.equal((await f.request(page.url)).status, 200)
  assert.deepEqual((await f.told()).filter(([kind]) => kind === 'use_ended'), [])
  await new Promise(done => setTimeout(done, Math.max(0, Date.parse(endsAt) - Date.now()) + 50))
  assert.equal((await f.request(page.url)).status, 410)
  const ended = (await f.list()).find(({ kind }) => kind === 'use_ended')
  assert.deepEqual([ended.at, ended.waits, ended.open.args], [endsAt, true, mail])
  await f.tool('placement.remove', { placementId: page.id })
  assert.deepEqual((await f.told()).filter(([kind]) => kind === 'use_ended'), [])

  // The company's own picture: a permission somebody restricted in the studio.
  const { assetId, grant, original, withdraw } = await swatch(f.tool)
  const picture = await f.tool('placement.publish', { cutId: original.id, destination: 'Home page', controller: 'Web desk' })
  await withdraw(grant.id)
  const restricted = (await f.list()).find(({ kind }) => kind === 'use_ended')
  assert.deepEqual([restricted.waits, restricted.open], [true, { tool: 'muslin.grant.find', args: { assetId } }])
  assert.equal((await f.call(restricted.open.tool, restricted.open.args)).items[0].id, grant.id)
  await f.tool('placement.remove', { placementId: picture.id })
  assert.deepEqual((await f.told()).filter(([kind]) => kind === 'use_ended'), [])
})

test('the list and the studio agree on which yes waits, and an end or a no counts for every card with the words', async t => {
  const f = await studio(t), mail = await f.mailed('agree')
  const written = async () => (await f.native('studio', {})).requests.find(row => row.id === mail.requestId).writtenYes
  await f.record(mail, 0, {}, 'native')
  const page = await f.show(mail)
  // An agent writes down an earlier end. It counts at once, so nobody has to read it, and the end is told when it comes.
  const endsAt = new Date(Date.now() + 2_500).toISOString()
  await f.record(mail, 1, { language: 'Only until tonight.', scope: { ...scope, endsAt } })
  assert.deepEqual([await f.told(), await written()], [[['yes_by_mail', false]], 'confirmed'])
  await new Promise(done => setTimeout(done, Math.max(0, Date.parse(endsAt) - Date.now()) + 50))
  assert.equal((await f.request(page.url)).status, 410)
  assert.deepEqual((await f.told()).filter(([kind]) => kind === 'use_ended'), [['use_ended', true]])
  await f.tool('placement.remove', { placementId: page.id })

  // A no to one card is a no to the same use of the words on every other card, and their copies wait too.
  const two = await f.mailed('two')
  await f.record(two, 0, {}, 'native')
  const { id: first } = await f.tool('asset.ingest', two), shown = await f.show(two), day_ = new Date(Date.now() - 1).toISOString()
  const quote = await f.native('proof.story.edit', { ...two, kind: 'quote', ranges: [{ start: 0, end: 15 }] })
  const { id: part } = await f.native('asset.ingest', { ...two, proofRevision: { id: quote.id, version: quote.version } })
  assert.notEqual(part, first)
  const [grant] = (await f.tool('grant.find', { assetId: part })).items
  await f.tool('rights.record_withdrawal', { grantId: grant.id, channel: 'website', reason: 'Mail of 20 December' })
  assert.equal((await f.request(shown.url)).status, 410)
  assert.deepEqual(await f.told(day_), [['use_ended', true]])
})

test('what is over takes no place from what still waits', async () => {
  const rows = Array.from({ length: 250 }, (_, at) => at), asked = []
  const read = async (count, skip) => { asked.push(skip); return rows.slice(skip, skip + count) }
  assert.deepEqual(await first(3, read, found => found.filter(at => at > 240)), [241, 242, 243])
  assert.deepEqual(asked, [0, 100, 200])
  assert.equal((await first(101, read, found => found)).length, 101)
})

test('a no in an import is told the first time the studio learns of it', async t => {
  const f = await studio(t)
  const imported = async (asOf, permissions, status = 'applied') => {
    const { receipts } = await f.tool('import.apply', { product: 'senja', sourceSet: 'wall', asOf, items: [
      { sourceId: 'wall-7', text: WORDS, contributor: { name: NAME, email: 'wall@customer.example' }, permissions }] })
    assert.equal(receipts[0].status, status, JSON.stringify(receipts))
  }
  const said = (decision, version, recordedAt) => ({ sourceId: 'mail', version, action: 'publication', decision, recordedAt })
  await imported('2026-12-01T00:00:00Z', [said('allowed', 1, '2026-11-01T09:00:00Z')])
  assert.deepEqual(await f.told(), [])
  await imported('2026-12-10T00:00:00Z', [said('withdrawn', 2, '2026-12-09T09:00:00Z')])
  const [no, ...others] = await f.list()
  assert.deepEqual([no.kind, no.waits, others], ['no_in_import', false, []])
  const found = await f.call(no.open.tool, no.open.args)
  assert.equal(found.items.length, 1)
  // Reading the same export again is no second no.
  const again = new Date().toISOString()
  await new Promise(done => setTimeout(done, 20))
  await imported('2026-12-11T00:00:00Z', [said('withdrawn', 2, '2026-12-09T09:00:00Z')], 'unchanged')
  assert.deepEqual(await f.told(again), [])
  assert.equal((await f.list())[0].at, no.at)
  // Erasing the record forgets when it was learned.
  await f.storage().prepare('DELETE FROM studio_import').run()
  assert.equal((await f.storage().prepare('SELECT count(*) AS n FROM studio_import_noes').first()).n, 0)
})
