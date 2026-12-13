import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { CaptureError, errorCode, requireCapture } from './errors.mjs'
import { CapturePlanError, checkBundleId } from '../../src/studio/media/capture.ts'
import { listWindows } from './macos.mjs'
import { recordTake } from './take.mjs'

const controller = new AbortController()
const { signal } = controller
const emit = value => process.stdout.write(JSON.stringify(value) + '\n')
process.umask(0o077)
for (const name of ['SIGINT', 'SIGTERM']) {
  process.on(name, () => controller.abort(new CaptureError('capture_cancelled')))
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
    const path = resolve(input)
    let plan
    try { plan = JSON.parse(await readFile(path, 'utf8')) } catch { throw new CaptureError('plan_unreadable') }
    const { manifest, manifestPath } = await recordTake(runner, plan, resolve(output), controller, dirname(path))
    emit({ state: manifest.state, manifest: manifestPath, ...manifest.stop })
    if (manifest.state === 'stopped') process.exitCode = 1
  }
} catch (error) {
  emit({ state: 'stopped', reason: error instanceof CapturePlanError ? error.message : errorCode(error, 'capture_io_failed') })
  process.exitCode = 1
} finally {
  clearTimeout(deadline)
}
