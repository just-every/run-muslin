import assert from 'node:assert/strict'
import test from 'node:test'
import { createPortability } from '@runeditrun/rer/modules/portability'
import policy from '../src/studio/portability.json' with { type: 'json' }
import { autonomousPolicy } from './agent-crypto.mjs'
import { fixture, sha, swatch } from './studio-worker.mjs'

const previous = process.env.MUSLIN_ERASURE_BASE

test('busy owner erasure keeps positions, replay fences and unrelated work on the same D1', async t => {
  let race, result
  const batches = []
  const f = await fixture(t, [], previous, {
    async d1Meter(request) {
      const stats = await request.json()
      if (stats.batch) {
        batches.push(stats)
        await race?.()
      } else result = stats
      return new Response(null)
    },
  })
  await f.upgradeSchema()
  const headers = { Cookie: f.cookie }
  const sql = (text, ...args) => f.storage().prepare(text).bind(...args)
  const rows = async text => (await sql(text).all()).results
  const events = () => rows('SELECT * FROM agent_door_events ORDER BY sequence')
  const prior = await swatch(f.tool, {}, 50)
  await f.native('proof.erase', { assetId: prior.assetId })
  const { assetId, original, grant, withdraw } = await swatch(f.tool, { channels: ['website', 'organic'] })
  const { id: sequenceId } = await f.native('walkthrough.edit', {
    title: 'Demo', cuts: Array(101).fill(original.id), cta: 'More', href: '/more',
  })
  const publish = (i, error) => f.tool('placement.publish', { sequenceId, destination: 'Page ' + i,
    controller: 'Desk' }, f.token, error, 'page-' + i)
  const parts = []
  for (let i = 0; i < 5; i++) parts.push(...(await publish(i)).parts)
  assert.equal(new Set(parts).size, 505)
  const peer = await swatch(f.tool, {}, 80)
  const link = await f.tool('placement.publish', { cutId: peer.original.id, destination: 'Other', controller: 'Desk' },
    f.token, undefined, 'other')
  const document = autonomousPolicy()
  document.rules.push({ id: 'publish', class: 'live', do: 'approval', approver: ['sponsor'], wait: 'PT1H' })
  const issue = await f.pair(document, previous)
  const observer = await issue('events:read studio:resource:placement')
  const poll = (after, limit) => f.tool('events.list', { after, limit }, observer)
  const pending = await publish(5, 'approval_required')
  const path = '/agents/api/approvals/' + pending.approval.id
  const { approval } = await (await f.request(path, { headers })).json()
  const first = (await events()).find(row => row.uri.endsWith('/' + parts[0]))
  assert.equal((await poll(first.id, 1)).events[0].uri, 'muslin://placement/' + parts[1])
  // Two retained withdrawal receipts together exceed the grouped value budget.
  const page = '/share/' + parts[0]
  assert.equal((await f.request(page)).status, 200)
  assert.equal((await withdraw(grant.id)).affected.length, 505)
  assert.equal((await f.request(page)).status, 410)
  const all = await f.tool('rights.record_withdrawal', { grantId: grant.id, channel: '*', reason: 'All uses ended' })
  assert.equal(all.affected.length, 505)
  const large = await rows('SELECT length(CAST(outcome AS BLOB)) AS bytes FROM agent_door_calls WHERE length(outcome)>1000000')
  assert.equal(large.length, 2)
  await f.tool('proof.erase', { assetId }, f.token, 'insufficient_scope')

  // Keep a real transfer in progress across failed attempts.
  await (await createPortability({ db: f.storage(), policy })).exports.create()
  const snapshot = async () => {
    const state = {}
    for (const table of ['studio_library_assets', 'studio_library_chunks', 'studio_records', 'studio_ingredients',
      'studio_outputs', 'studio_erased', 'agent_door_events', 'agent_door_calls', 'agent_door_audit', 'agent_door_usage',
      'agent_door_approvals', 'agent_door_replay_aliases', 'rer_portability_state', 'rer_portability_journal',
      'rer_portability_epochs', 'rer_portability_jobs']) {
      state[table] = sha(JSON.stringify(await rows('SELECT * FROM ' + table + ' ORDER BY 1,2')))
    }
    return state
  }
  async function erase(fault = null, change) {
    result = null
    batches.length = 0
    let before = fault && await snapshot()
    race = change && (async () => {
      await change()
      before = await snapshot()
    })
    const response = await f.request('/api/studio/proof.erase', { headers, body: { assetId } })
    assert.equal(result.fault, fault)
    assert.equal(response.status, fault ? 422 : 200)
    assert.equal(batches.length, 1)
    const [batch] = batches
    assert.ok(batch.params <= 100 && batch.sql <= 100_000 && batch.values <= 2_000_000)
    if (fault) {
      assert.equal((await response.json()).code, 'storage_error')
      assert.deepEqual(await snapshot(), before)
    } else assert.deepEqual(await response.json(), { erased: true })
    t.diagnostic(JSON.stringify({ ...result, ...batch }))
    return batch
  }
  if (previous) {
    const old = await erase('budget')
    assert.ok(old.batch > 1000 && result.total > 1000)
    assert.equal(old.updates, 509)
    await f.start()
  }
  // Change membership with a synthetic historical receipt keyed by a cut.
  // It must participate in the snapshot but retain its first erasure marker.
  await erase('changed', () => sql(`INSERT INTO agent_door_events(id,uri,event)
    SELECT ?,'',json_set(event,'$.id',?) FROM agent_door_events
    WHERE json_extract(event,'$.tombstone') IS NOT NULL LIMIT 1`, original.id, original.id).run())
  // Keep rowids and decoded JSON identical, but change a selected cell.
  await erase('changed', () => sql("UPDATE agent_door_events SET event=event||' ' WHERE id=?", first.id).run())
  await sql(`CREATE TRIGGER abort_last BEFORE DELETE ON studio_library_assets
    WHEN EXISTS(SELECT 1 FROM studio_erased WHERE asset_id=OLD.id)
    AND NOT EXISTS(SELECT 1 FROM rer_portability_jobs)
    BEGIN SELECT RAISE(ABORT,'late erasure abort'); END`).run()
  await erase('late')
  await sql('DROP TRIGGER abort_last').run()

  const before = await events()
  const receipt = key => sql('SELECT * FROM agent_door_calls WHERE key=?', key).first()
  const saved = await receipt('page-0'), other = await receipt('other')
  if (previous) {
    // Compare the identical final snapshot, including the raced-in receipt.
    await f.start(previous)
    await erase('budget')
    await f.start()
  }
  const batch = await erase()
  assert.ok(result.total <= 1000 && batch.updates === 11)
  const after = await events()
  assert.deepEqual(after.map(e => [e.sequence, e.id]), before.map(e => [e.sequence, e.id]))
  assert.ok(before.some(row => row.id === original.id && JSON.parse(row.event).tombstone))
  const marker = JSON.parse(after.find(row => row.id === first.id).event).tombstone
  assert.ok(marker.erasure_id && marker.at)
  const targets = new Set([...parts, original.id, grant.id])
  let redacted = 0
  for (const [i, row] of before.entries()) {
    const old = JSON.parse(row.event)
    if (!targets.has(row.uri.split('/').at(-1)) && old.decision_id !== approval.decision_id) {
      assert.deepEqual(after[i], row)
      continue
    }
    redacted++
    assert.equal(after[i].uri, '')
    const event = JSON.parse(after[i].event)
    assert.deepEqual([event.id, event.at, event.tombstone], [row.id, old.at, marker])
    assert.deepEqual(Object.keys(event).sort(), ['agent', 'at', 'classes', 'code', 'id', 'organisation_id',
      'outcome', 'role', 'tombstone', 'tool'])
  }
  assert.equal(redacted, 509)
  async function retained() {
    assert.deepEqual(await events(), after)
    assert.deepEqual(await receipt('other'), other)
    const erased = await receipt('erased:' + saved.decision_id)
    assert.equal(erased.expires_at, saved.expires_at)
    assert.deepEqual(JSON.parse(erased.outcome).fields.tombstone, marker)
    assert.equal(await receipt('page-0'), null)
    assert.equal(await sql('SELECT 1 FROM agent_door_calls WHERE length(outcome)>1000000').first(), null)
    assert.equal(await sql('SELECT 1 FROM studio_library_assets WHERE id=?', assetId).first(), null)
    assert.equal(await sql('SELECT 1 FROM studio_library_chunks WHERE asset_id=?', assetId).first(), null)
    assert.equal(await sql('SELECT 1 FROM studio_outputs WHERE cut_id=?', original.id).first(), null)
    assert.equal(await sql('SELECT epoch FROM rer_portability_state').first('epoch'), 4)
    assert.equal((await rows('SELECT * FROM rer_portability_journal')).length, 3)
    assert.equal((await rows('SELECT id FROM rer_portability_jobs')).length, 0)
    assert.equal((await f.request(page)).status, 410)
    assert.equal(sha(Buffer.from(await (await f.request(link.url)).arrayBuffer())), peer.original.digest)
  }
  async function readBack() {
    await retained()
    await publish(0, 'subject_erased')
    const { events, cursor } = await poll(first.id)
    assert.deepEqual(events.filter(e => e.type === 'placement.changed').map(e => e.uri), ['muslin://placement/' + link.id])
    assert.equal(cursor, 'checkpoint:' + after.at(-1).sequence)
    assert.deepEqual(await poll(cursor), { events: [], cursor })
    assert.equal((await f.resource(link.id, observer)).digest, peer.original.digest)
    const response = await f.request(path + '/approve', { headers, body: {
      revision: approval.revision, summary_sha256: approval.summary_sha256 } })
    assert.equal(response.status, 409)
    assert.equal((await response.json()).code, 'subject_erased')
  }
  await f.start()
  await readBack()
  if (previous) {
    const pause = async paused => assert.equal((await f.request('/agents/api/pause', { headers, body: { paused } })).status, 200)
    await pause(true)
    await f.start(previous)
    await f.tool('brand.get', {}, f.token, 'agents_paused')
    await retained()
    await f.start()
    await pause(false)
    await readBack()
  }
})

test('participant erasure requires the owner and preserves the active MCP decision', async t => {
  const f = await fixture(t, ['studio:proof'])
  await f.upgradeSchema()
  const { requestId } = await f.native('proof.request.prepare', { key: 'sample', participant: {
    name: 'Fixture', contact: 'fixture@example.test' }, choices: [], prompts: ['What happened?'], recordingTerms: 'Private intake' })
  const attach = error => f.tool('proof.source.attach', { requestId, key: 'original', kind: 'unverified',
    text: 'Synthetic material' }, f.token, error, 'attach')
  assert.ok((await attach()).sourceId)
  const issue = await f.pair()
  const erase = auth => f.rpc(auth, 'tools/call', { name: 'muslin.proof.erase',
    arguments: { payload: { requestId }, idempotency_key: 'erase-request' } })
  const admin = await erase(await issue('studio:erasure', true))
  assert.equal(admin.result._meta['com.runeditrun/error'].code, 'studio_refused')
  const owner = await issue('studio:erasure')
  const decision = () => f.storage().prepare(`SELECT decision_id FROM agent_door_calls
    WHERE key='erase-request' AND json_extract(outcome,'$.result.erased')=1`).first('decision_id')
  const receipt = (await erase(owner)).result.structuredContent
  assert.deepEqual(receipt, { erased: true, unconfirmedCopies: 0, pendingRemoval: [] })
  const id = await decision()
  assert.ok(id)
  await f.start()
  assert.deepEqual((await erase(owner)).result.structuredContent, receipt)
  assert.equal(await decision(), id)
  await attach('subject_erased')
  assert.equal(await f.storage().prepare('SELECT count(*) AS n FROM proof_sources').first('n'), 0)
})
