import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import pngjs from 'pngjs'
import jpeg from 'jpeg-js'
import { supervise } from '../scripts/supervise.mjs'
import { observedTake } from '../src/studio/runner-receipt.ts'
import { replayRender } from '../scripts/render/replay.ts'
import { makeCut } from '../src/studio/cuts.ts'
import { attachRender, edit } from '../src/studio/films.ts'
import { capture } from '../src/studio/provenance-capture-job.ts'
import { ingest, read } from '../src/studio/library/index.ts'
import { recordGrant, restrict } from '../src/studio/permissions.ts'
import { Store } from '../src/studio/store.ts'

const { PNG } = pngjs
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const cli = fileURLToPath(new URL('../scripts/render/cli.ts', import.meta.url))

function setup(t) {
  const sqlite = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true })
  t.after(() => sqlite.close())
  const schema = new URL('../migrations/core/', import.meta.url)
  for (const file of readdirSync(schema).filter(file=>file.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(new URL(file,schema),'utf8'))
  }
  sqlite.exec("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('operator','owner@example.test','Synthetic owner','owner','active',1)")
  function prepare(sql, values = []) {
    const params = values.map(value => value instanceof ArrayBuffer ? new Uint8Array(value) : value)
    const execute = () => ({ success: true, results: sqlite.prepare(sql).all(...params) })
    return { bind: (...values) => prepare(sql, values), execute, all: async () => execute(),
      first: async () => sqlite.prepare(sql).get(...params) ?? null,
      raw: async () => { const statement = sqlite.prepare(sql); statement.setReturnArrays(true); return statement.all(...params) },
    }
  }
  const db = { prepare, async batch(statements) {
    sqlite.exec('BEGIN')
    try {
      const results = statements.map(statement => statement.execute())
      sqlite.exec('COMMIT')
      return results
    } catch (error) {
      sqlite.exec('ROLLBACK')
      throw error
    }
  } }
  return new Store(db, 'operator')
}

async function scratch(t) {
  const path = await mkdtemp(join(tmpdir(), 'media-provenance-test-'))
  t.after(() => rm(path, { recursive: true, force: true }))
  return path
}

test('binds a browser capture to its invocation, original screenshots, step and output bytes', { timeout: 35000 }, async t => {
  const root = await scratch(t)
  const store = setup(t)
  const server = createServer(({ url, headers }, response) => {
    // The product is behind a sign-in. Only the executor holds the session.
    if (headers.cookie !== 'demo=signed-in') return response.writeHead(401).end()
    if (url === '/session') return response.end(JSON.stringify({ workspaceId: 'demo-workspace', sessionId: 'demo-session' }))
    response.setHeader('Content-Type', 'text/html')
    response.end('<html><body style="background:red"><p id="ready">Synthetic product</p></body></html>')
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)) })
  const origin = `http://127.0.0.1:${server.address().port}`
  const plan = { workspaceId: 'demo-workspace', projectId: 'demo-project', sessionId: 'demo-session', rightsRef: 'synthetic',
    environment: { name: 'Synthetic', demo: true, build: 'example-2' },
    target: { origin, url: origin + '/demo', sessionCheckURL: origin + '/session', viewport: { width: 240, height: 240 } },
    steps: [{ id: 'show', action: { type: 'observe' }, expect: '#ready', caption: 'Example secret',
      redact: { regions: [{ x: 0, y: 0, width: 100, height: 100 }], captionTerms: ['secret'] } }],
  }
  const prepared = await capture(store, 'capture.prepare', { runner: 'browser', plan })
  const started = await capture(store, 'capture.start', { captureId: prepared.id })
  await writeFile(join(root, 'session.json'), JSON.stringify({ origins: [], cookies: [{ name: 'demo', value: 'signed-in',
    domain: '127.0.0.1', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' }] }), { mode: 0o600 })
  started.plan.target.storageState = 'session.json'
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('Capture test deadline')), 24000)
  t.after(() => clearTimeout(timer))
  const env={AUTH_ORIGIN:origin,INSTALLATION_KEY:crypto.randomUUID()}
  const {manifest,observation}=await supervise({origin,installationKey:env.INSTALLATION_KEY,
    readStatus:payload=>capture(store,'job.status',payload)},started,root,controller)
  clearTimeout(timer)
  assert.equal(manifest.state, 'complete')
  const step = manifest.steps[0]
  const stepDir = join(root, 'takes', manifest.takeId, step.directory)
  const data = await readFile(join(stepDir, 'still.png'))
  const index = await readFile(join(stepDir, 'original', 'index.json'))
  assert.equal(sha(index), step.original.sha256)
  const originals = JSON.parse(index).files
  for (const file of originals) {
    assert.equal(sha(await readFile(join(stepDir, 'original', file.file))), file.sha256)
  }
  const frame = PNG.sync.read(await readFile(join(stepDir, 'original', 'frame-0.png')))
  const still = PNG.sync.read(data)
  const sample = image => image.data[(40 * image.width + 40) * 4]
  assert.ok(sample(frame) > 200 && sample(still) < 10)
  assert.match(await readFile(join(stepDir, 'captions.vtt'), 'utf8'), /Example \[redacted\]/)

  const input = { captureId: prepared.id, startId: started.startId, stepId: 'show', file: 'still.png',
    bytesBase64: data.toString('base64'), manifest }
  const observed = async request => {
    assert.equal(request.captureId, prepared.id)
    assert.equal(request.startId, started.startId)
    assert.equal(request.capture.sha256, manifest.planSha256)
    return manifest
  }
  const status = await capture(store, 'job.status', { captureId: prepared.id }, observed)
  assert.equal(status.take.state, 'complete')
  assert.deepEqual(status.take.missingSteps, [])
  const supplied = await capture(store, 'capture.attach', input)
  assert.equal(supplied.asset.origin, 'unverified')
  const forged = structuredClone(manifest)
  forged.steps[0].original.sha256 = '0'.repeat(64)
  await assert.rejects(capture(store, 'capture.attach', { ...input, manifest: forged }, observed), /runner observation/)
  await assert.rejects(capture(new Store(store.db, 'other'), 'capture.attach', input, observed), {status:404})

  await assert.rejects(capture(store,'capture.attach',input,observedTake(store,env,{...input,manifest:forged,observation})),{status:403})
  const accepted = await capture(store,'capture.attach',input,observedTake(store,env,{...input,observation}))
  assert.equal(accepted.asset.origin, 'product')
  assert.equal(accepted.asset.provenance.status, 'verified')
  assert.equal(accepted.asset.provenance.outputSha256, sha(data))
  assert.equal(accepted.asset.provenance.originalSha256, sha(index))
  assert.deepEqual(Buffer.from((await read(store.db, accepted.asset.id)).bytes), data)
  assert.equal((await capture(store, 'capture.attach', input, observed)).asset.id, accepted.asset.id)
  await capture(store, 'job.cancel', { captureId: prepared.id })
  await assert.rejects(capture(store, 'capture.attach', input, observed), /cancelled/)
})

const box = (x, y, width, height) => ({ x, y, width, height })
const rights = { publisher: 'Synthetic company', purpose: 'demo', territory: 'US', channel: 'website', audience: 'test viewers' }
async function permit(store, assetId) {
  return recordGrant(store, { assetId, holder: 'Synthetic holder', terms: 'Synthetic use terms', evidence: 'Synthetic grant',
    publishers: [rights.publisher], purposes: [rights.purpose], territories: [rights.territory], channels: [rights.channel],
    audiences: [rights.audience], edits: ['edit', 'text', 'crop', 'redact'], disclosure: 'Edited demo' })
}

test('replays the authorized timeline and rejects substituted output, receipts and withdrawn use', { timeout: 40000 }, async t => {
  const root = await scratch(t)
  const store = setup(t)
  const brief = await store.save('brief', { audience: rights.audience, brand: 'Example', colour: '#222222',
    hook: 'Synthetic demo', cta: 'Learn more' })
  async function original(name, rgb) {
    const png = new PNG({ width: 160, height: 120 })
    for (let at = 0; at < png.data.length; at += 4) png.data.set([...rgb, 255], at)
    const bytes = PNG.sync.write(png)
    await writeFile(join(root, name), bytes)
    const asset = await ingest(store.db, store.actor, { name, mime: 'image/png', origin: 'company',
      source: 'synthetic:' + name, rightsRef: 'synthetic', bytesBase64: bytes.toString('base64') })
    return { asset, bytes }
  }
  const { asset: first } = await original('first.png', [245, 20, 20])
  const { asset: second, bytes: unrelated } = await original('second.png', [20, 250, 20])
  const grant = await permit(store, first.id)
  await permit(store, second.id)
  const jpegBytes = jpeg.encode(PNG.sync.read(unrelated), 85).data
  const jpegAsset = await ingest(store.db, store.actor, { name: 'authoring.jpg', mime: 'image/jpeg', origin: 'company',
    source: 'synthetic:authoring', rightsRef: 'synthetic', bytesBase64: jpegBytes.toString('base64') })
  await permit(store, jpegAsset.id)
  for (const assetId of [first.id, jpegAsset.id]) {
    const card = await makeCut(store, { ...rights, briefId: brief.id, assetId, format: 'square', alt: 'Synthetic card' })
    assert.equal(card.origin, 'company')
  }

  const timeline = {
    version: 1, project: 'synthetic', revision: 'first-edit',
    sources: {
      first: { kind: 'image', file: 'first.png', revision: first.id, origin: 'company' },
      second: { kind: 'image', file: 'second.png', revision: second.id, origin: 'company' },
    },
    scenes: [
      { id: 'one', durationMs: 400, shot: { source: 'first', zoom: 2, redactions: [
        { rect: box(40, 30, 40, 40), redactCaptions: true },
      ] } },
      { id: 'two', durationMs: 400, shot: { source: 'second' } },
    ],
    captions: [{ range: { startMs: 0, endMs: 400 }, text: 'Synthetic private words' }],
    destinations: { website: { channel: 'website', sizes: [{ width: 160, height: 120 }], formats: ['png', 'mp4', 'vtt'] } },
    variants: [{ id: 'demo', destination: 'website', width: 160, height: 120, outputs: ['png', 'mp4', 'vtt'],
      stillMs: 160, altText: 'Synthetic product preview', captionStyle: false,
      disclosures: [{ text: 'Edited demo', size: 12, box: box(.15, .72, .7, .28), background: '#000000' }] }],
  }
  const document = JSON.stringify(timeline, null, 2) + '\n'
  await writeFile(join(root, 'edit.json'), document)
  const saved = await edit(store, { briefId: brief.id, document, timeline })
  const { planId } = await attachRender(store, { ...rights, editId: saved.id, variant: 'demo', file: 'still.png' })
  execFileSync(process.execPath, ['--experimental-strip-types', cli, 'render', 'edit.json', 'demo', 'bundle'],
    { cwd: root, timeout: 15000, stdio: 'pipe' })
  const manifest = JSON.parse(await readFile(join(root, 'bundle', 'manifest.json'), 'utf8'))
  assert.equal(manifest.timelineSha256, sha(document))
  assert.equal(manifest.redactions[0].source, 'first')
  assert.match(await readFile(join(root, 'bundle', 'captions.vtt'), 'utf8'), /\[redacted\]/)
  const bytes = await readFile(join(root, 'bundle', 'still.png'))
  const still = PNG.sync.read(bytes)
  assert.equal(still.data[(20 * still.width + 20) * 4], 0)
  const upload = { editId: saved.id, file: 'still.png', manifest, bytesBase64: bytes.toString('base64') }
  const privateOutput = await attachRender(store, upload)
  assert.equal(privateOutput.asset.origin, 'unverified')
  await assert.rejects(attachRender(store, { ...upload, planId }), /trusted replay/)

  const forged = structuredClone(manifest)
  Object.assign(forged.artifacts.find(artifact => artifact.file === 'still.png'), {
    bytes: unrelated.length, sha256: sha(unrelated),
  })
  await assert.rejects(attachRender(store, { ...upload, planId, manifest: forged, bytesBase64: unrelated.toString('base64') },
    replayRender), /differs from the authorized replay/)
  const altered = structuredClone(manifest)
  altered.redactions = []
  await assert.rejects(attachRender(store, { ...upload, planId, manifest: altered }, replayRender), /differs from the authorized replay/)
  const cut = await attachRender(store, { ...upload, planId }, replayRender)
  assert.equal(cut.provenance.status, 'verified')
  assert.deepEqual(Buffer.from(await store.bytes(cut.id, cut.digest)), bytes)
  assert.equal((await attachRender(store, { ...upload, planId }, replayRender)).id, cut.id)

  const other = await attachRender(store, { ...rights, editId: saved.id, variant: 'demo', file: 'still.png' })
  await assert.rejects(attachRender(store, { ...upload, planId: other.planId }, async execution => {
    const result = await replayRender(execution)
    await restrict(store, { grantId: grant.id, channel: rights.channel, reason: 'Synthetic withdrawal' })
    return result
  }), /withdrawn|rights|grant/i)
  assert.equal((await store.all('cut')).length, 3)
})
