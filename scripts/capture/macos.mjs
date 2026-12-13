import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { CaptureError, requireCapture } from './errors.mjs'
import { videoInfo } from './media.mjs'

const exec = promisify(execFile)
const nativeErrors = new Map([
  [20, 'mac_screen_recording_permission_required'],
  [21, 'mac_window_unavailable'],
  [22, 'mac_recording_failed'],
  [23, 'macos_15_required']
])

async function native(args, signal, timeout = 15000, stepId) {
  requireCapture(process.platform === 'darwin', 'macos_required')
  const binary = process.env.MUSLIN_MAC_RECORDER
  requireCapture(binary, 'missing_mac_recorder')
  const running = exec(binary, args, { signal, timeout, maxBuffer: 64 * 1024 })
  const progress = stepId && createInterface({ input: running.child.stderr })
  progress?.on('line', line => {
    if (line === 'recording_started') {
      process.stderr.write(JSON.stringify({ state: 'recording_step', stepId }) + '\n')
    }
  })
  try {
    const { stdout } = await running
    return JSON.parse(stdout)
  } catch (error) {
    signal.throwIfAborted()
    throw new CaptureError(nativeErrors.get(error.code) ??
      (error.code === 'ENOENT' ? 'missing_mac_recorder' : 'mac_recorder_failed'))
  } finally {
    progress?.close()
  }
}

export function listWindows(bundleId, signal) {
  return native(['list', bundleId], signal)
}

export function openMac(plan, signal) {
  const { bundleId, processId, windowId } = plan.target
  return {
    async record(step, work) {
      const input = join(work, 'source.mp4')
      const result = await native(['record', bundleId, String(processId), String(windowId),
        String(step.durationMs), input], signal, step.durationMs + 20000, step.id)
      const info = await videoInfo(input, signal)
      requireCapture(Number.isFinite(Date.parse(result.startedAt)) && Number.isFinite(Date.parse(result.endedAt)) &&
        info.durationMs >= step.durationMs - 250, 'mac_recording_incomplete')
      return { ...info, input, inputArgs: [], startedAt: result.startedAt, endedAt: result.endedAt,
        event: { type: 'window-recording', startMs: 0, endMs: info.durationMs } }
    },
    async close() {}
  }
}
