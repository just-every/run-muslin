import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { CaptureError, errorCode, requireCapture } from './errors.mjs'
import { checkBundleId, checkPlan } from './plan.mjs'
import { finishMedia } from './media.mjs'
import { listWindows, openMac } from './macos.mjs'

const now = () => new Date().toISOString()
const controller = new AbortController()
const { signal } = controller
const emit = value => process.stdout.write(JSON.stringify(value) + '\n')
process.umask(0o077)
for (const name of ['SIGINT', 'SIGTERM']) {
  process.on(name, () => controller.abort(new CaptureError('capture_cancelled')))
}

async function privateDirectory(path) {
  try { await mkdir(path, { mode: 0o700 }) } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  const info = await lstat(path)
  requireCapture(info.isDirectory() && (info.mode & 0o077) === 0 &&
    info.uid === process.getuid(), 'output_root_must_be_private')
}

async function readJSON(path, code) {
  try { return JSON.parse(await readFile(path, 'utf8')) } catch { throw new CaptureError(code) }
}

async function verifyPrevious(root, plan, runner) {
  if (!plan.previousTakeId) return
  const dir = join(root, plan.previousTakeId)
  const info = await lstat(dir).catch(() => undefined)
  requireCapture(info?.isDirectory(), 'previous_take_missing')
  const previous = await readJSON(join(dir, 'manifest.json'), 'previous_take_unreadable')
  requireCapture(previous.schemaVersion === 1 && previous.visibility === 'private' &&
    previous.takeId === plan.previousTakeId && previous.workspaceId === plan.workspaceId &&
    previous.projectId === plan.projectId && previous.runner === runner, 'previous_take_outside_scope')
}

async function capture(runner, input, root) {
  const plan = checkPlan(await readJSON(input, 'plan_unreadable'), runner)
  signal.throwIfAborted()
  await privateDirectory(root)
  await verifyPrevious(root, plan, runner)
  const takeId = randomUUID()
  const take = join(root, takeId)
  await mkdir(take, { mode: 0o700 })
  const manifestPath = join(take, 'manifest.json')
  const target = runner === 'browser'
    ? { origin: plan.target.origin, path: new URL(plan.target.url).pathname, viewport: plan.target.viewport }
    : plan.target
  const manifest = {
    schemaVersion: 1, takeId, visibility: 'private', sourceType: 'product-capture', runner,
    workspaceId: plan.workspaceId, projectId: plan.projectId, sessionId: plan.sessionId,
    rightsRef: plan.rightsRef, previousTakeId: plan.previousTakeId, environment: plan.environment,
    target, state: 'recording', startedAt: now(),
    steps: plan.steps.map(step => ({ id: step.id, state: 'pending' }))
  }
  const save = async () => {
    const next = join(take, '.manifest.next')
    await writeFile(next, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
    await rename(next, manifestPath)
  }
  await save()
  let recorder
  let index = 0
  let failure
  try {
    recorder = runner === 'browser'
      ? await (await import('./browser.mjs')).openBrowser(plan, dirname(input), controller)
      : openMac(plan, signal)
    for (const step of plan.steps) {
      signal.throwIfAborted()
      const work = join(take, '.work')
      const dir = `step-${index + 1}`
      await mkdir(work, { mode: 0o700 })
      try {
        const recording = await recorder.record(step, work)
        const viewport = runner === 'browser' ? plan.target.viewport
          : { width: recording.width, height: recording.height }
        const staged = join(work, 'ready')
        const media = await finishMedia({ ...recording, ...viewport }, step, staged, signal)
        signal.throwIfAborted()
        await rename(staged, join(take, dir))
        signal.throwIfAborted()
        manifest.steps[index] = { id: step.id, state: 'verified', directory: dir,
          startedAt: recording.startedAt, endedAt: recording.endedAt, viewport,
          event: recording.event, path: recording.path, media }
        await save()
      } finally {
        await rm(work, { recursive: true, force: true })
      }
      index++
    }
  } catch (error) {
    failure = errorCode(signal.aborted ? signal.reason : error,
      recorder ? 'capture_step_failed' : 'capture_setup_failed')
  } finally {
    try { await recorder?.close() } catch (error) { failure ??= errorCode(error, 'capture_close_failed') }
  }
  failure ??= signal.aborted ? errorCode(signal.reason, 'capture_cancelled') : undefined
  if (failure) {
    manifest.state = 'stopped'
    if (manifest.steps[index]?.state === 'pending') {
      manifest.steps[index] = { id: plan.steps[index].id, state: 'missing', reason: failure }
    }
    manifest.stop = { reason: failure, stepId: plan.steps[index]?.id }
    manifest.missingSteps = manifest.steps.filter(step => step.state !== 'verified').map(step => step.id)
  } else {
    manifest.state = 'complete'
  }
  manifest.endedAt = now()
  await save()
  emit({ state: manifest.state, manifest: manifestPath, ...manifest.stop })
  if (failure) process.exitCode = 1
}

const deadline = setTimeout(() => controller.abort(new CaptureError('capture_time_limit')), 15 * 60 * 1000)
try {
  const [runner, input, output, extra] = process.argv.slice(2)
  if (runner === 'macos-list' && input && !output) {
    checkBundleId(input)
    emit({ visibility: 'private', bundleId: input, windows: await listWindows(input, signal) })
  } else {
    requireCapture((runner === 'browser' || runner === 'macos') && input && output && !extra,
      'usage_capture_browser_or_macos_plan_output_or_macos_list_bundle')
    await capture(runner, resolve(input), resolve(output))
  }
} catch (error) {
  emit({ state: 'stopped', reason: errorCode(error, 'capture_io_failed') })
  process.exitCode = 1
} finally {
  clearTimeout(deadline)
}
