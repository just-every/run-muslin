import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture, sha } from './studio-worker.mjs'
import generation from './bindings/generation.mjs'
import origin from './bindings/origin.mjs'
import network from './studio-network.mjs'
import surface from '../agent-surface.json' with { type: 'json' }

const previous = process.env.MUSLIN_SPEND_PARENT
const period = { from: '2025-12-31', until: '2026-01-01' }
const action = 'generation.spend'

test('paired generation spend follows the original UTC reservation across readback and reversal', async t => {
  const calls = []
  const edge = {
    bindings: { AI_ENABLED: 'true', AI_API_KEY: crypto.randomUUID(), AI_BASE_URL: origin(), MUSLIN_GENERATION: generation() },
    async fetch(request) {
      calls.push(request.method)
      if (request.method === 'GET') {
        assert.ok(request.url.endsWith('/v1_private_running'))
        return Response.json({ id: 'v1_private_running', status: 'failed', usage: {
          total_input_tokens: 4, total_output_tokens: 0, output_tokens_by_modality: [{ modality: 'image', tokens: 0 }],
        } })
      }
      switch (calls.length) {
        case 1: return Response.json({ id: 'v1_private_running', status: 'in_progress' })
        case 2: return new Response(null, { status: 503 })
        case 3: return Response.json({ error: { status: 'INVALID_ARGUMENT' } }, { status: 400 })
        case 4: return Response.json({ id: 'v1_private_failed', status: 'failed' })
        case 6: return Response.json({ id: 'v1_private_large', status: 'in_progress', usage: {
          total_input_tokens: 0, total_output_tokens: 10000, output_tokens_by_modality: [{ modality: 'image', tokens: 10000 }],
        } })
        case 7: return Response.json({ id: 'v1_private_zero', status: 'failed', usage: {
          total_input_tokens: 0, total_output_tokens: 0, output_tokens_by_modality: [{ modality: 'image', tokens: 0 }],
        } })
        default: return network.fetch(request)
      }
    },
  }
  const f = await fixture(t, ['studio:render'], previous, edge)
  await f.upgradeSchema()
  const sample = id => surface.journey.find(step => step.id === id).args.payload
  async function submit(key, write = f.tool) {
    const bytesBase64 = Buffer.from('WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nSynthetic leaves ' + key + '\n').toString('base64')
    const { id, digest } = await write('asset.ingest', { ...sample('captions'), bytesBase64 })
    await write('rights.record_evidence', { ...sample('illustration'), assetId: id, evidence: 'private-illustration' })
    const payload = { ...sample('generation.start'), key, prompt: { id, revision: digest } }
    const job = await write('generation.start', payload)
    assert.equal((await write('generation.start', payload)).id, job.id)
    return job
  }
  const jobs = []
  for (const key of ['running', 'lost', 'refused', 'failed', 'finished', 'before', 'after', 'legacy'])
    jobs.push(await submit(key))
  assert.deepEqual(jobs.slice(0, 5).map(j => j.state), ['running', 'uncertain', 'failed', 'failed', 'completed'])
  const issue = await f.pair(undefined, previous)
  const read = await issue('studio:read')
  const other = await issue('studio:read', true)
  const admin = await issue('studio:edit studio:rights studio:render', true)
  await submit('other', async (name, payload) => {
    const reply = await f.rpc(admin, 'tools/call', { name: 'muslin.' + name, arguments: { payload, idempotency_key: crypto.randomUUID() } })
    assert.ok(reply.result?.structuredContent, name + ' ' + (reply.error?.data ?? reply.result?._meta?.['com.runeditrun/error'])?.code)
    return reply.result.structuredContent
  })
  // Only date the synthetic history. The actual reservation, state, usage,
  // key, workspace and version all come from the built submission path.
  await f.storage().prepare(`UPDATE studio_generation_jobs SET job=CASE request_key
    WHEN 'legacy' THEN json_remove(job,'$.providerSpend')
    ELSE json_set(job,'$.providerSpend.day',CASE request_key
      WHEN 'before' THEN '2025-12-30' WHEN 'after' THEN '2026-01-01' ELSE '2025-12-31' END) END`).run()
  const retained = async () => sha(JSON.stringify((await f.storage().prepare(
    'SELECT * FROM studio_generation_jobs ORDER BY workspace_id, request_key').all()).results))
  const before = await retained()
  const spend = (args = {}, auth = read, error) => f.tool(action, { ...period, ...args }, auth, error)
  if (previous) await spend({}, read, 'tool_not_found')
  await f.start()
  const listed = async auth => (await f.rpc(auth, 'tools/list', {})).result.tools.some(tool => tool.name === 'muslin.' + action)
  assert.ok(await listed(read))
  assert.ok(!await listed(admin))
  await spend({}, admin, 'insufficient_scope')
  for (const args of [{ from: '2026-02-29' }, { until: period.from }, { limit: 51 }, { workspaceId: 'studio:admin' }, { reference: 'x' }])
    await spend(args, read, 'studio_refused')
  const first = await spend({ limit: 2 })
  assert.deepEqual(first, await spend({ limit: 2 }))
  assert.deepEqual(first.items.map(i => [i.key, i.hasReference]), [['lost', false], ['running', true]])
  assert.equal(first.excludedUndatedJobs, 1)
  const reserve = jobs[0].estimate.reserveMicros
  const meter = jobs[4].receipt.meteredMicros
  assert.deepEqual(first.totals, {
    jobs: 5, estimateMicros: jobs.slice(0, 5).reduce((n, j) => n + j.estimate.estimateMicros, 0),
    reservedMicros: 5 * reserve, encumberedMicros: 3 * reserve + meter, releasedMicros: 2 * reserve - meter,
    aboveReserveMicros: 0, meteredJobs: 1, meteredMicros: meter, unmeteredJobs: 4, unmeteredEncumberedMicros: 3 * reserve,
    pendingJobs: 2, pendingMicros: 2 * reserve, uncertainJobs: 1, uncertainMicros: reserve, failedJobs: 2, actualChargeMicros: null,
  })
  const second = await spend({ cursor: first.nextCursor, limit: 2 })
  const last = await spend({ cursor: second.nextCursor })
  assert.deepEqual(last.totals, first.totals)
  assert.equal(last.nextCursor, null)
  assert.deepEqual([...first.items, ...second.items, ...last.items].map(i => i.key), ['lost', 'running', 'failed', 'finished', 'refused'])
  assert.doesNotMatch(JSON.stringify([first, second, last]), /private|gemini|prompt|evidence|synthetic-project|inputs|digest|other/i)
  assert.deepEqual((await spend({}, other)).items.map(i => i.key), ['other'])
  await spend({ cursor: first.nextCursor }, other, 'studio_refused')
  await spend({ cursor: first.nextCursor, until: '2026-01-02' }, read, 'studio_refused')
  const earlier = await spend({ from: '2025-12-30', until: period.from })
  assert.deepEqual([earlier.items[0].key, earlier.totals.pendingMicros, earlier.totals.meteredMicros,
    earlier.totals.aboveReserveMicros, earlier.totals.releasedMicros], ['before', 300000, 300000, 300000 - reserve, 0])
  const later = await spend({ from: period.until, until: '2026-01-02' })
  assert.deepEqual([later.items[0].key, later.totals.meteredJobs, later.totals.meteredMicros], ['after', 1, 0])
  assert.equal(first.items[0].meteredMicros, null)
  const empty = await spend({ from: '2024-01-01', until: '2024-02-01' })
  assert.deepEqual([empty.items, empty.totals.jobs, empty.totals.meteredMicros], [[], 0, null])
  assert.equal((await f.tool('job.status', { key: first.items[1].key }, read)).id, jobs[0].id)
  assert.equal(await retained(), before)
  assert.deepEqual(calls, Array(9).fill('POST'))
  await f.tool('generation.reconcile', { key: 'running' })
  await spend({ cursor: first.nextCursor }, read, 'studio_refused')
  const updated = await spend()
  assert.deepEqual(updated.items.find(i => i.key === 'running'), { ...first.items[1], state: 'failed',
    meteredMicros: 1, encumberedMicros: 1, releasedMicros: reserve - 1 })
  assert.equal(updated.totals.jobs, 5)
  assert.ok((await f.tool('job.status', { key: 'running' }, read)).receipt.observedAt > period.until)
  assert.equal(updated.totals.meteredMicros, meter + 1)
  assert.equal(updated.totals.pendingMicros, reserve)
  assert.equal(updated.totals.encumberedMicros, 2 * reserve + meter + 1)
  assert.deepEqual(await spend(), updated)
  const after = await retained()
  const pause = async paused => assert.equal((await f.request('/agents/api/pause',
    { headers: { Cookie: f.cookie }, body: { paused } })).status, 200)
  await pause(true)
  await f.start(previous)
  await f.tool('job.status', { key: 'running' }, f.token, 'agents_paused')
  assert.equal((await f.native('job.status', { key: 'running' })).id, jobs[0].id)
  assert.equal(await retained(), after)
  await f.start()
  await spend({}, f.token, 'agents_paused')
  await pause(false)
  assert.deepEqual(await spend({}, f.token), updated)
  assert.equal(await retained(), after)
  assert.deepEqual(calls, [...Array(9).fill('POST'), 'GET'])
})
