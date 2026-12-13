import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const cli = fileURLToPath(new URL('../capture.mjs', import.meta.url))

async function server(t, handler) {
  const app = createServer(handler)
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  t.after(() => new Promise(resolve => {
    app.close(resolve)
    app.closeAllConnections()
  }))
  return `http://127.0.0.1:${app.address().port}`
}

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'muslin-capture-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const output = join(dir, 'takes')
  let active = 'demo-session-a'
  let actions = 0
  let deniedRequests = 0
  let onWaiting
  const waiting = new Promise(resolve => { onWaiting = resolve })
  const outside = await server(t, (_req, res) => {
    deniedRequests++
    res.end('Outside scope')
  })
  const origin = await server(t, (req, res) => {
    if (req.url === '/session') {
      res.writeHead(active ? 200 : 401, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify({ workspaceId: 'demo-workspace', sessionId: active }))
    } else if (req.url === '/lose') {
      active = undefined
      res.end()
    } else if (req.url === '/acted') {
      actions++
      res.end()
    } else if (req.url === '/wait') {
      onWaiting()
      res.end()
    } else if (req.url === '/start') {
      res.writeHead(302, { location: '/demo' }).end()
    } else if (req.url === '/hop') {
      res.writeHead(302, { location: outside + '/outside' }).end()
    } else {
      const changed = req.url === '/demo?build=2'
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end(`<!doctype html><style>
        body{background:#fff;color:#111}
        #panel{position:absolute;left:20px;top:60px;width:100px;height:75px;background:red}
        #changed{position:absolute;left:145px;top:60px;width:100px;height:75px;background:${changed ? 'blue' : 'green'}}
        img{position:absolute;left:0;bottom:0}
        </style><div id="panel">Demo private ABC.123</div>
        <button id="open" onclick="fetch('/acted');document.querySelector('#changed').hidden=false">Open card</button>
        <button id="lose" onclick="fetch('/lose')">Lose session</button>
        <button id="wait" onclick="fetch('/wait')">Await more work</button>
        <a id="navigate" href="/hop">Outside</a>
        <div id="changed" hidden>${changed ? 'Card v2' : 'Card v1'}</div>
        <img src="/hop" alt="">`)
    }
  })
  const plan = {
    workspaceId: 'demo-workspace', projectId: 'demo-project', sessionId: 'demo-session-a', rightsRef: 'demo-rights',
    environment: { name: 'Loopback product demo', demo: true, build: 'build-one', ref: 'demo-v1' },
    target: { origin, url: origin + '/start', sessionCheckURL: origin + '/session',
      viewport: { width: 360, height: 260 } }
  }

  async function run(spec, during) {
    const input = join(dir, 'plan.json')
    await writeFile(input, JSON.stringify(spec), { mode: 0o600 })
    let child
    const result = new Promise((resolve, reject) => {
      child = execFile(process.execPath, [cli, 'browser', input, output], { timeout: 35000 },
        (error, stdout) => {
          try { resolve({ receipt: JSON.parse(stdout), exit: error ? error.code : 0 }) }
          catch { reject(error ?? new Error('invalid capture receipt')) }
        })
    })
    if (during) await Promise.race([during(child), result])
    const { receipt, exit } = await result
    const rawManifest = receipt.manifest && await readFile(receipt.manifest, 'utf8')
    return { receipt, exit, rawManifest, manifest: rawManifest && JSON.parse(rawManifest) }
  }

  return { plan, output, run, wait: waiting, actions: () => actions, deniedRequests: () => deniedRequests,
    setSession: value => { active = value } }
}

const openStep = {
  id: 'open-card',
  action: { type: 'clickAt', x: 30, y: 17 },
  settleMs: 750,
  expect: '#changed',
  caption: 'Open card for ABC.123',
  crop: { x: 10, y: 10, width: 320, height: 240 },
  trim: { startMs: 50 },
  redact: { regions: [{ x: 20, y: 60, width: 100, height: 75 }], captionTerms: ['ABC.123'] }
}

async function rgbAt(path, x, y) {
  const { stdout } = await exec('ffmpeg', ['-v', 'error', '-filter_threads', '1', '-i', path,
    '-vf', `format=rgb24,crop=1:1:${x}:${y}:exact=1`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'],
  { encoding: 'buffer', timeout: 10000 })
  return [...stdout]
}

test('records real steps, masks every rendition, stops on session loss and links a fresh retake', async t => {
  const f = await fixture(t)
  const result = await f.run({ ...f.plan, steps: [openStep, {
    id: 'lost-step', action: { type: 'click', selector: '#lose' }, expect: '#never-visible'
  }, { id: 'unreached', action: { type: 'observe' }, expect: '#changed' }] })
  assert.equal(result.exit, 1)
  assert.deepEqual(result.manifest.stop, { reason: 'capture_session_lost', stepId: 'lost-step' })
  assert.deepEqual(result.manifest.missingSteps, ['lost-step', 'unreached'])
  assert.equal(f.actions(), 1)
  assert.equal(f.deniedRequests(), 0)
  const [step] = result.manifest.steps
  assert.equal(step.state, 'verified')
  assert.deepEqual(step.event.cursor, { x: 30, y: 17 })
  assert.ok(step.event.endMs >= step.event.startMs)
  assert.ok(Date.parse(step.endedAt) >= Date.parse(step.startedAt))
  assert.equal(result.manifest.visibility, 'private')
  assert.equal(result.manifest.environment.demo, true)
  assert.equal(result.manifest.target.origin, f.plan.target.origin)
  const take = join(f.output, result.manifest.takeId)
  const dir = join(take, step.directory)
  assert.deepEqual((await readdir(take)).sort(), ['manifest.json', 'step-1'])
  for (const path of [f.output, take, result.receipt.manifest, dir]) {
    assert.equal((await stat(path)).mode & 0o077, 0)
  }
  assert.equal(step.media.codec, 'h264')
  assert.deepEqual([step.media.width, step.media.height], [320, 240])
  assert.deepEqual(step.media.sourceRange, { startMs: 50, endMs: step.media.sourceDurationMs })
  assert.equal(step.media.durationMs, step.media.sourceDurationMs - 50)
  for (const output of step.media.files) {
    const bytes = await readFile(join(dir, output.file))
    assert.equal(bytes.length, output.bytes)
    assert.equal(createHash('sha256').update(bytes).digest('hex'), output.sha256)
  }
  for (const file of ['video.mp4', 'still.png', 'thumb.png']) {
    const pixels = await rgbAt(join(dir, file), 40, 75)
    assert.ok(pixels.length >= 3 && pixels.every(channel => channel <= 5), file)
  }
  const still = await rgbAt(join(dir, 'still.png'), 150, 75)
  assert.ok(still[1] > 110 && still[0] < 10 && still[2] < 10, JSON.stringify({ still, event: step.event }))
  const captions = await readFile(join(dir, 'captions.vtt'), 'utf8')
  assert.match(captions, /00:00:\d{2}\.\d{3}\nOpen card for \[redacted\]/)
  assert.doesNotMatch(captions, /ABC\.123/)

  f.setSession('demo-session-b')
  const retake = await f.run({ ...f.plan, sessionId: 'demo-session-b',
    target: { ...f.plan.target, url: f.plan.target.origin + '/demo?build=2' },
    previousTakeId: result.manifest.takeId,
    environment: { ...f.plan.environment, build: 'build-two', ref: 'demo-v2' },
    steps: [openStep, { id: 'lost-step', action: { type: 'observe' }, expect: '#changed' }]
  })
  assert.equal(retake.exit, 0)
  assert.equal(f.actions(), 2)
  assert.equal(retake.manifest.state, 'complete')
  assert.equal(retake.manifest.previousTakeId, result.manifest.takeId)
  assert.equal(retake.manifest.environment.build, 'build-two')
  assert.deepEqual(retake.manifest.steps.map(s => s.state), ['verified', 'verified'])
  assert.ok(Date.parse(retake.manifest.steps[0].startedAt) > Date.parse(step.startedAt))
  const retakeStill = await rgbAt(join(f.output, retake.manifest.takeId, 'step-1', 'still.png'), 150, 75)
  assert.ok(retakeStill[2] > 240 && retakeStill[0] < 10 && retakeStill[1] < 10)
  assert.equal(await readFile(result.receipt.manifest, 'utf8'), result.rawManifest)
  const foreign = await f.run({ ...f.plan, workspaceId: 'foreign-workspace',
    previousTakeId: result.manifest.takeId, steps: [openStep] })
  assert.equal(foreign.exit, 1)
  assert.equal(foreign.receipt.reason, 'previous_take_outside_scope')
})

test('stops cross-origin navigation before the redirected request reaches the other origin', async t => {
  const f = await fixture(t)
  const result = await f.run({ ...f.plan, steps: [{
    id: 'navigate', action: { type: 'click', selector: '#navigate' }, expect: 'body'
  }] })
  assert.equal(result.exit, 1)
  assert.equal(result.receipt.reason, 'capture_target_outside_origin')
  assert.deepEqual(result.manifest.missingSteps, ['navigate'])
  assert.equal(f.deniedRequests(), 0)
  assert.deepEqual(await readdir(join(f.output, result.manifest.takeId)), ['manifest.json'])
})

test('cancels an active step without attaching partial media', async t => {
  const f = await fixture(t)
  const result = await f.run({ ...f.plan, steps: [{
    id: 'waiting', action: { type: 'click', selector: '#wait' }, expect: '#never-visible'
  }] }, async child => {
    await f.wait
    child.kill('SIGTERM')
  })
  assert.equal(result.exit, 1)
  assert.equal(result.receipt.reason, 'capture_cancelled')
  assert.deepEqual(result.manifest.missingSteps, ['waiting'])
  assert.deepEqual(await readdir(join(f.output, result.manifest.takeId)), ['manifest.json'])
})
