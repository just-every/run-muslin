import assert from 'node:assert/strict'
import test from 'node:test'
import surface from '../agent-surface.json' with { type: 'json' }
import { autonomousPolicy } from './agent-crypto.mjs'
import { fixture, swatch } from './studio-worker.mjs'

// #964 and #965 are already present in this baseline. MUSLIN_PREVIOUS_WORKER
// belongs to the earlier, pre-queue upgrade in agent-queues.test.mjs.
const previous = process.env.MUSLIN_DISCOVERY_BASE

// Somebody without studio access still polls events. Every other tool is hidden from them.
async function catalogue(f, auth, scopes, studio = true) {
  const { status, result } = await f.rpc(auth, 'tools/list', {})
  assert.equal(status, 200)
  assert.equal(result.cacheScope, 'private')
  assert.equal(result.ttlMs, 0)
  const listed = result.tools.map(tool => [tool.name, tool._meta['com.runeditrun/scope']])
  const expected = surface.tools.filter(tool => scopes.includes(tool.scope) && (studio || tool.name === 'muslin.events.list')).map(tool => [tool.name, tool.scope])
  assert.deepEqual(listed, expected)
}

test('the same Business token follows native role changes while event polling stays separate', async t => {
  const f = await fixture(t, [], previous)
  await f.upgradeSchema()
  const { assetId, original } = await swatch(f.tool)
  const link = await f.tool('placement.publish', { cutId: original.id, destination: 'Page', controller: 'Desk' })
  const policy = autonomousPolicy()
  policy.rules.push({ id: 'evidence', class: 'sensitive', do: 'approval', approver: ['role:owner'], wait: 'PT1H' })
  const issue = await f.pair(policy, previous)
  const scopes = ['studio:read', 'studio:proof', 'studio:evidence:cut', 'studio:delivery', 'events:read', 'studio:resource:placement']
  const auth = await issue(scopes.join(' '), true)
  const role = value => f.storage().prepare("UPDATE oa_operators SET role=? WHERE id='admin'").bind(value).run()
  const events = async () => (await f.tool('events.list', {}, auth)).events.map(event => event.uri)
  const uri = 'muslin://placement/' + link.id
  const read = async () => (await f.tool('brand.get', {}, auth)).items
  const briefs = await read()
  assert.equal(briefs.length, 1)
  assert.ok((await events()).includes(uri))
  await catalogue(f, auth, scopes)
  const held = await f.tool('cut.find', { assetId }, auth, 'approval_required')
  const path = '/agents/api/approvals/' + held.approval.id
  const headers = { Cookie: f.cookie }
  const { approval } = await (await f.request(path, { headers })).json()
  const body = { revision: approval.revision, summary_sha256: approval.summary_sha256 }

  await role('member')
  if (previous) {
    await catalogue(f, auth, scopes)
    const response = await f.request('/mcp', {
      headers: { Authorization: `Bearer ${auth}` },
      body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'muslin.brand.get', arguments: { payload: {} } } },
    })
    assert.equal(response.status, 500)
    assert.equal((await response.json()).error.data.code, 'execution_failed')
    assert.ok(!(await events()).includes(uri))
    await f.start()
  }

  await catalogue(f, auth, ['events:read'], false)
  assert.ok(!(await events()).includes(uri))
  await f.tool('brand.get', {}, auth, 'forbidden')
  await f.tool('cut.find', { assetId }, auth, 'forbidden')
  const missing = await f.invoke('proof.response.read', {}, auth)
  assert.equal(missing.status, 403)
  assert.equal(missing.error.data.code, 'insufficient_scope')
  assert.equal(missing.error.data.scope, 'studio:evidence:response')
  await f.start()
  await catalogue(f, auth, ['events:read'], false)
  const decision = await (await f.request(path + '/approve', { headers, body })).json()
  assert.equal(decision.approval.state, 'refused')
  assert.equal(decision.approval.decision_id, approval.decision_id)
  assert.equal(decision.approval.code, 'forbidden')
  await role('admin')
  await catalogue(f, auth, scopes)
  assert.deepEqual(await read(), briefs)
  assert.ok((await events()).includes(uri))
  assert.deepEqual((await (await f.request(path, { headers })).json()).approval, decision.approval)

  const init = await f.rpc(auth, 'initialize', {})
  assert.equal(init.result.capabilities.tools.listChanged, false)
  const listen = await f.rpc(auth, 'subscriptions/listen', { notifications: { toolsListChanged: true } })
  assert.equal(listen.error.data.code, 'capability_not_declared')
})

test('disjoint and narrowed grants, Business Stop and paused reversal retain the same studio records', async t => {
  const f = await fixture(t, [], previous)
  await f.upgradeSchema()
  const { original, assetId } = await swatch(f.tool)
  const issue = await f.pair(autonomousPolicy(), previous)
  const grant = await f.authorize('inspector', 'studio:read studio:evidence:cut')
  const publish = await issue('studio:delivery')
  const proof = await issue('studio:proof * studio:* studio:evidence:*')
  const read = await issue('studio:read')
  const state = () => f.storage().prepare(`SELECT (SELECT count(*) FROM studio_records) AS records,
    (SELECT count(*) FROM agent_door_calls) AS calls, (SELECT count(*) FROM agent_door_approvals) AS approvals,
    (SELECT count(*) FROM agent_door_events) AS events, (SELECT count(*) FROM agent_door_audit) AS audit`).first()
  async function compare() {
    const before = await state()
    await catalogue(f, publish, ['studio:delivery'])
    await catalogue(f, proof, ['studio:proof'])
    await catalogue(f, read, ['studio:read'])
    await catalogue(f, f.reader, [])
    await catalogue(f, grant, ['studio:read', 'studio:evidence:cut'])
    assert.deepEqual(await state(), before)
    await f.tool('placement.publish', { cutId: original.id }, proof, 'insufficient_scope')
    await f.tool('proof.response.read', {}, proof, 'insufficient_scope')
    await f.tool('proof.source.attach', {}, publish, 'insufficient_scope')
    assert.equal((await f.tool('job.status', { jobId: original.id }, grant)).digest, original.digest)
    await f.tool('job.status', { jobId: original.id }, read, 'insufficient_scope')
  }
  const stop = value => f.storage().prepare('UPDATE bs_settings SET stopped=?').bind(value).run()
  if (previous) {
    await compare()
    await stop(1)
    await catalogue(f, grant, ['studio:read', 'studio:evidence:cut'])
    await f.tool('brand.get', {}, grant, 'agents_paused')
    await f.start()
    await catalogue(f, grant, [])
    await stop(0)
  }
  await compare()
  const narrowed = await f.storage().prepare(`UPDATE agent_door_installer_grants SET scopes=json_array('studio:read')
    WHERE agent='installer:inspector' AND revoked_at IS NULL`).run()
  assert.equal(narrowed.meta.changes, 1)
  await catalogue(f, grant, ['studio:read'])
  await f.tool('cut.find', { assetId }, grant, 'insufficient_scope')
  await f.tool('job.status', { jobId: original.id }, grant, 'insufficient_scope')
  // Publication makes this particular cut readable without changing the grant.
  const release = await f.rpc(publish, 'tools/call', { name: 'muslin.placement.publish', arguments: {
    payload: { cutId: original.id, destination: 'Page', controller: 'Desk' }, idempotency_key: 'page',
  } })
  assert.ok(release.result.structuredContent.id)
  await catalogue(f, grant, ['studio:read'])
  assert.equal((await f.tool('job.status', { jobId: original.id }, grant)).digest, original.digest)
  const briefs = await f.tool('brand.get', {}, grant)
  assert.equal(briefs.items.length, 1)
  await stop(1)
  await f.start()
  assert.equal((await f.rpc(read, 'tools/list', {})).status, 401)
  assert.equal((await f.invoke('brand.get', {}, read)).status, 401)
  await catalogue(f, grant, [])
  await f.tool('brand.get', {}, grant, 'agents_paused')
  await stop(0)

  const pause = async paused => assert.equal((await f.request('/agents/api/pause', {
    headers: { Cookie: f.cookie }, body: { paused },
  })).status, 200)
  await pause(true)
  const retained = await state()
  if (previous) {
    await f.start(previous)
    await catalogue(f, grant, [])
    assert.deepEqual(await state(), retained)
    assert.equal((await f.native('brand.get', {})).length, 1)
  }
  await f.start()
  await catalogue(f, read, [])
  assert.deepEqual(await state(), retained)
  await pause(false)
  await catalogue(f, grant, ['studio:read'])
  assert.deepEqual(await f.tool('brand.get', {}, grant), briefs)
  await f.tool('cut.find', { assetId }, grant, 'insufficient_scope')
})
