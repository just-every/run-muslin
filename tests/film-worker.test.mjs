import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomFillSync } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import samples from './studio-samples.mjs'
import { autonomousPolicy } from './agent-crypto.mjs'
import { PNG } from 'pngjs'
import { fixture, origin, sha } from './studio-worker.mjs'

// Optionally exercise an upgrade and reversal against a separately built seed.
const seed = process.env.MUSLIN_SEED_WORKER
const steps = count => Array.from({ length: count }, (_, i) => ({
  id: 's' + i, action: { type: 'observe' }, expect: 'main',
}))
const capture = count => ({
  runner: 'browser', projectId: 'film', workspaceId: 'demo', sessionId: 'visit',
  rightsRef: 'fixture', environment: { demo: true, name: 'Synthetic' },
  target: { origin, url: origin + '/visit', sessionCheckURL: origin + '/session', viewport: { width: 640, height: 480 } },
  steps: steps(count),
})

test('ordered capture through the Worker', async t => {
  const { tool, token, start, upgradeSchema, authorize, storage } = await fixture(t, ['studio:capture', 'studio:render'], seed)
  await upgradeSchema()
  const old = await tool('capture.prepare', capture(20), token, undefined, 'legacy')
  if (seed) {
    assert.equal((await tool('capture.prepare', capture(21), token, 'studio_refused')).reason, 'invalid_steps')
    await start()
  }
  assert.equal((await tool('capture.prepare', capture(20), token, undefined, 'legacy')).id, old.id)
  assert.deepEqual((await tool('job.status', { captureId: old.id })).plan.plan.steps, steps(20))
  const count = async () => (await storage().prepare("SELECT count(*) AS n FROM studio_records WHERE kind='capture'").first()).n
  assert.match((await tool('capture.prepare', capture(25), token, 'studio_refused')).reason, /1 to 24/)
  const duplicate = capture(24)
  duplicate.steps[23].id = 's0'
  assert.equal((await tool('capture.prepare', duplicate, token, 'studio_refused')).reason, 'duplicate_step_id')
  assert.equal(await count(), 1)
  const prepared = await tool('capture.prepare', capture(24), token, undefined, 'take')
  assert.equal((await tool('capture.prepare', capture(24), token, undefined, 'take')).id, prepared.id)
  assert.equal(await count(), 2)
  const captureId = prepared.id
  const run = await tool('capture.start', { captureId })
  await start()
  const status = await tool('job.status', { captureId, startId: run.startId })
  assert.deepEqual(status.plan.plan.steps, steps(24))
  assert.equal(run.maxSeconds, 900)
  // Supplied synthetic files exercise every attachment without claiming
  // a trusted runner witnessed a recording.
  const frames = run.plan.steps.map(() => samples().values)
  const { environment, workspaceId, projectId, sessionId, rightsRef, target } = run.plan
  const manifest = {
    schemaVersion: 2, sourceType: 'product-capture', visibility: 'private', state: 'complete',
    runner: run.runner, planSha256: run.planSha256, takeId: crypto.randomUUID(),
    environment, workspaceId, projectId, sessionId, rightsRef,
    target: { origin, path: '/visit', viewport: target.viewport },
    steps: run.plan.steps.map(({ id }, i) => ({
      id, state: 'verified', startedAt: '2026-01-01T00:00:00.000Z', endedAt: '2026-01-01T00:00:01.000Z',
      original: { files: 1, sha256: frames[i].frameHash },
      media: { files: [{ file: 'still.png', mediaType: 'image/png', bytes: frames[i].frameBytes, sha256: frames[i].frameHash }] },
    })),
  }
  const attach = i => ({ captureId, startId: run.startId, manifest, stepId: 's' + i,
    file: 'still.png', bytesBase64: frames[i].frame })
  await tool('capture.attach', { ...attach(23), manifest: { ...manifest, steps: manifest.steps.slice(0, 23) } }, token, 'studio_refused')
  const partial = structuredClone(manifest)
  partial.steps.at(-1).state = 'missing'
  assert.match((await tool('capture.attach', { ...attach(0), manifest: partial }, token, 'studio_refused')).reason, /every ordered step/)
  assert.equal((await storage().prepare('SELECT count(*) AS n FROM studio_library_assets').first()).n, 0)
  for (const i of frames.keys()) {
    const result = await tool('capture.attach', attach(i), token, undefined, 'step-' + i)
    assert.equal(result.state, 'private')
    assert.equal(result.asset.origin, 'unverified')
    assert.equal(result.asset.digest, frames[i].frameHash)
  }
  await start()
  const last = (await tool('job.status', { captureId })).last
  assert.equal(last.takeState, 'complete')
  assert.equal(last.stepId, 's23')
  assert.equal((await tool('capture.attach', attach(23), token, undefined, 'step-23')).asset.id, last.assetId)
  const retained = await storage().prepare("SELECT count(*) AS n FROM studio_records WHERE kind='capture-event'").first()
  assert.equal(retained.n, 25)
  const limited = await authorize('capture-only', 'studio:capture')
  await tool('job.cancel', { captureId }, limited, 'insufficient_scope')
  await tool('job.cancel', { captureId })
  await tool('capture.attach', attach(23), token, 'studio_refused')
  await tool('capture.start', { captureId }, token, 'studio_refused')
})

test('exact film revisions through the Worker', async t => {
  const { tool, token, start, upgradeSchema, storage, superviseRender, authorize, request, cookie, native } =
    await fixture(t, ['studio:render', 'studio:evidence:cut'], seed)
  const folder = await mkdtemp(join(process.env.HOME, 'muslin-film-'))
  t.after(() => rm(folder, { recursive: true }))
  await upgradeSchema()
  const brief = await tool('brief.save', {
    brand: 'Example', product: 'Film', colour: '#691948', audience: 'Public', channel: 'website', purpose: 'Launch',
    claimEvidence: 'Fixture', hook: 'Spring colours', cta: 'See colours',
  })
  const sources = {}, scenes = [], originals = new Map(), grants = []
  for (const { id } of steps(21)) {
    const png = new PNG({ width: 160, height: 120 })
    for (let i = 0; i < png.data.length; i += 4) png.data.set([scenes.length * 10, 127, 11, 255], i)
    const bytes = PNG.sync.write(png)
    const file = id + '.png'
    const { id: revision } = await tool('asset.ingest', {
      name: file, mime: 'image/png', origin: 'company', bytesBase64: bytes.toString('base64'),
      source: 'synthetic:' + id, rightsRef: 'Fixture terms',
    })
    sources[id] = { kind: 'image', file, revision, origin: 'company', sha256: sha(bytes) }
    originals.set(revision, bytes)
    await writeFile(join(folder, revision), bytes)
    await writeFile(join(folder, file), bytes)
    scenes.push({ id, durationMs: 400, shot: { source: id } })
    grants.push(await tool('rights.record_evidence', {
      assetId: revision, holder: 'Example', terms: 'Website', evidence: 'Fixture terms', channels: ['website'],
      publishers: [origin], purposes: ['Launch'], audiences: ['Public'], territories: ['Worldwide'], edits: ['crop', 'text', 'edit', 'redact'],
    }))
  }
  sources.repeat = { ...sources.s0 }
  scenes.push({ id: 'repeat', durationMs: 400, shot: { source: 'repeat' } })
  scenes[20].shot.redactions = [{ rect: { x: 40, y: 30, width: 40, height: 40 }, redactCaptions: true }]
  const timeline = {
    version: 1, project: 'synthetic', revision: 'first-edit', sources, scenes,
    destinations: { website: { channel: 'website', sizes: [{ width: 160, height: 120 }], formats: ['mp4'] } },
    variants: [{ id: 'demo', destination: 'website', width: 160, height: 120, outputs: ['mp4'],
      stillMs: 160, altText: 'Synthetic product preview' }],
  }
  const payload = () => ({ briefId: brief.id, timeline, document: JSON.stringify(timeline) })
  const count = async kind => (await storage().prepare('SELECT count(*) AS n FROM studio_records WHERE kind=?').bind(kind).first()).n
  if (seed) {
    assert.equal((await tool('project.edit', payload(), token, 'studio_refused')).reason, 'Select one to twenty exact source revisions')
    await start()
  }
  scenes[20].durationMs = 120000
  assert.match((await tool('project.edit', payload(), token, 'studio_refused')).reason, /120 seconds/)
  scenes[20].durationMs = 400
  sources.repeat.sha256 = '0'.repeat(64)
  assert.match((await tool('project.edit', payload(), token, 'studio_refused')).reason, /repeat/)
  sources.repeat = { ...sources.s0, revision: 'missing' }
  await tool('project.edit', payload(), token, 'asset_not_found')
  assert.equal(await count('edit'), 0)
  sources.repeat = { ...sources.s0 }
  const saved = await tool('project.edit', payload(), token, undefined, 'film')
  assert.deepEqual(saved.assetIds, [...originals.keys()])
  const render = { editId: saved.id, variant: 'demo', file: 'video.mp4', publisher: origin, purpose: 'Launch', territory: 'Worldwide' }
  const task = await tool('render.start', render)
  await start()
  const status = await tool('job.status', { planId: task.planId })
  assert.deepEqual(status.plan.use.assetIds, saved.assetIds)
  assert.equal((await tool('project.edit', payload(), token, undefined, 'film')).id, saved.id)
  await tool('project.edit', { ...payload(), document: saved.document + ' ' }, token, 'idempotency_conflict', 'film')
  assert.equal(await count('edit'), 1)
  await writeFile(join(folder, 'timeline.json'), saved.document)
  execFileSync(process.execPath, ['--experimental-strip-types', 'scripts/render/cli.ts', 'render',
    join(folder, 'timeline.json'), 'demo', join(folder, 'output')], { timeout: 60000 })
  const observed = await superviseRender(task, folder)
  assert.equal(observed.manifest.redactions[0].source, 's20')
  assert.equal(Object.keys(observed.manifest.sources).length, 22)
  const bytes = await readFile(join(folder, 'output', render.file))
  const attach = { ...render, planId: task.planId, ...observed, bytesBase64: bytes.toString('base64') }
  const cut = await tool('render.start', attach, token, undefined, 'attach')
  assert.equal(cut.digest, sha(bytes))
  assert.equal(cut.provenance.status, 'verified')
  assert.deepEqual((await tool('cut.find', { assetId: sources.s20.revision })).items.map(item => item.id), [cut.id])
  assert.deepEqual(cut.grantIds.sort(), grants.map(g => g.id).sort())
  await start()
  assert.equal((await tool('render.start', attach, token, undefined, 'attach')).id, cut.id)
  assert.equal(await count('cut'), 1)
  const limited = await authorize('film-reader', 'studio:read')
  await tool('job.status', { jobId: cut.id }, limited, 'insufficient_scope')
  assert.equal((await tool('job.status', { jobId: cut.id })).digest, sha(bytes))
  const headers = { Cookie: cookie }
  const preview = () => request('/api/studio/preview/' + cut.id, { headers })
  assert.equal(sha(new Uint8Array(await (await preview()).arrayBuffer())), sha(bytes))
  const snapshot = () => storage().prepare(`SELECT decision_id, length(CAST(outcome AS BLOB)) AS bytes
    FROM agent_door_calls WHERE key='attach'`).first()
  const original = await snapshot()
  t.diagnostic(`MP4 ${bytes.length} bytes, retained outcome ${original.bytes} bytes, ${observed.manifest.frames} frames`)
  const withdrawal = { grantId: grants.at(-1).id, channel: 'website', reason: 'Fixture ended' }
  await tool('rights.record_withdrawal', withdrawal)
  await tool('job.status', { jobId: cut.id }, token, 'studio_refused')
  await tool('job.status', { planId: task.planId }, token, 'studio_refused')
  await tool('render.start', render, token, 'studio_refused')
  await tool('render.start', attach, token, 'studio_refused')
  assert.equal((await preview()).status, 410)
  const pause = async paused => assert.equal((await request('/agents/api/pause', { headers, body: { paused } })).status, 200)
  await pause(true)
  await start(seed)
  await tool('job.status', { jobId: cut.id }, token, 'agents_paused')
  assert.equal((await preview()).status, 410)
  assert.deepEqual(await snapshot(), original)
  await start()
  await pause(false)
  await tool('job.status', { jobId: cut.id }, token, 'studio_refused')
  assert.equal(await count('render-plan'), 1)
  assert.equal(await count('cut'), 1)

  const policy = autonomousPolicy()
  policy.rules.push({ id: 'review-edit', class: 'sensitive', do: 'approval', approver: ['sponsor'], wait: 'PT1H' })
  assert.equal((await request('/agents/api/policy', { method: 'PUT', headers, body: { document: policy } })).status, 200)
  const held = await tool('project.edit', payload(), token, 'approval_required', 'review')
  const path = '/agents/api/approvals/' + held.approval.id
  const { approval } = await (await request(path, { headers })).json()
  await native('rights.record_withdrawal', { ...withdrawal, grantId: grants[0].id })
  const decision = await request(path + '/approve', { headers,
    body: { revision: approval.revision, summary_sha256: approval.summary_sha256 } })
  assert.equal((await decision.json()).approval.code, 'approval_evidence_changed')
  assert.equal(await count('edit'), 1)
})

test('128 distinct revisions fit a private edit but exceed the verified render byte budget', async t => {
  const { tool, native, token, upgradeSchema, storage } = await fixture(t, ['studio:render'])
  await upgradeSchema()
  const brief = await tool('brief.save', {
    brand: 'Example', product: 'Film', colour: '#691948', audience: 'Public', channel: 'website', purpose: 'Launch',
    claimEvidence: 'Fixture', hook: 'Spring colours', cta: 'See colours',
  })
  const png = new PNG({ width: 230, height: 230 })
  randomFillSync(png.data)
  const bytes = PNG.sync.write(png)
  assert.ok(bytes.length * 128 > 24 * 1024 ** 2)
  const sources = {}, scenes = []
  for (let i = 0; i < 128; i++) {
    const id = 's' + i
    const { id: revision } = await native('asset.ingest', {
      name: id + '.png', mime: 'image/png', origin: 'company', bytesBase64: bytes.toString('base64'),
      source: 'synthetic:' + id, rightsRef: 'Fixture terms',
    })
    sources[id] = { kind: 'image', file: id + '.png', revision, origin: 'company', sha256: sha(bytes) }
    if (i % 8 === 0) scenes.push({ id, durationMs: 400, shot: { source: id }, graphics: [] })
    else scenes.at(-1).graphics.push({ source: id, box: { x: 0, y: 0, width: 1, height: 1 } })
  }
  const timeline = {
    version: 1, project: 'synthetic', revision: 'large', sources, scenes,
    destinations: { website: { channel: 'website', sizes: [{ width: 160, height: 120 }], formats: ['mp4'] } },
    variants: [{ id: 'demo', destination: 'website', width: 160, height: 120, outputs: ['mp4'], altText: 'Demo' }],
  }
  const payload = () => ({ briefId: brief.id, timeline, document: JSON.stringify(timeline) })
  const saved = await tool('project.edit', payload())
  assert.equal(new Set(saved.assetIds).size, 128)
  const links = await storage().prepare('SELECT count(*) AS n FROM studio_ingredients WHERE record_id=?').bind(saved.id).first()
  assert.equal(links.n, 128)
  t.diagnostic(`128 revisions, ${128 * bytes.length} bytes, edit payload ${Buffer.byteLength(JSON.stringify(payload()))} bytes`)
  const render = { editId: saved.id, variant: 'demo', file: 'video.mp4', publisher: origin, purpose: 'Launch', territory: 'Worldwide' }
  assert.match((await tool('render.start', render, token, 'asset_too_large')).reason, /24 MiB/)
  await storage().prepare('DELETE FROM studio_library_chunks WHERE asset_id=? AND ordinal=1').bind(sources.s127.revision).run()
  await tool('project.edit', payload(), token, 'asset_corrupt')
  sources.extra = sources.s0
  assert.match((await tool('project.edit', payload(), token, 'studio_refused')).reason, /128/)
  assert.equal((await storage().prepare("SELECT count(*) AS n FROM studio_records WHERE kind IN ('edit','render-plan')").first()).n, 1)
})
