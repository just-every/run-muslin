import { readFile, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from '@playwright/test'
import { CaptureError, requireCapture } from './errors.mjs'
import { originProxy } from './origin-proxy.mjs'

const actionTimeout = 5000
const betweenFrames = 50

async function storageFor(target, planDirectory) {
  if (!target.storageState) return undefined
  try {
    const path = resolve(planDirectory, target.storageState)
    const info = await stat(path)
    requireCapture(info.isFile() && (info.mode & 0o077) === 0 && info.size <= 1024 * 1024,
      'storage_state_must_be_private')
    const state = JSON.parse(await readFile(path, 'utf8'))
    const { hostname } = new URL(target.origin)
    requireCapture(state.origins.every(entry => entry.origin === target.origin) &&
      state.cookies.every(cookie => cookie.domain === hostname), 'storage_state_outside_origin')
    return state
  } catch (error) {
    if (error instanceof CaptureError) throw error
    throw new CaptureError('storage_state_unreadable')
  }
}

function verifyPage(page, origin) {
  requireCapture(!page.isClosed(), 'capture_page_closed')
  requireCapture(URL.parse(page.url())?.origin === origin, 'capture_target_outside_origin')
}

function operation(page, action) {
  const options = { timeout: actionTimeout }
  switch (action.type) {
    case 'click': return page.locator(action.selector).click(options)
    case 'clickAt': return page.mouse.click(action.x, action.y)
    case 'fill': return page.locator(action.selector).fill(action.value, options)
    case 'press': return page.locator(action.selector).press(action.value, options)
  }
}

async function collectStep(page, step, work, signal, verify, verifySession) {
  await verifySession()
  const frames = []
  let startedAt
  let clock
  const elapsed = () => Math.round(performance.now() - clock)
  async function snapshot() {
    signal.throwIfAborted()
    verify()
    const png = await page.screenshot({ timeout: 2000 })
    verify()
    if (clock === undefined) {
      clock = performance.now()
      startedAt = new Date().toISOString()
    }
    const at = elapsed()
    const file = `frame-${frames.length}.png`
    await writeFile(join(work, file), png, { flag: 'wx' })
    frames.push({ file, at })
  }

  await snapshot()
  const sampling = new AbortController()
  let frameFailure
  const sample = (async () => {
    while (!sampling.signal.aborted) {
      try { await sleep(betweenFrames, undefined, { signal: sampling.signal }) } catch { break }
      try { await snapshot() } catch (error) {
        // A same-origin document replacement can invalidate a screenshot in flight.
        if (signal.aborted || !/navigation|execution context was destroyed/i.test(error.message)) {
          frameFailure = error
          break
        }
      }
    }
  })()
  const event = { type: step.action.type, startMs: elapsed() }
  try {
    try { await operation(page, step.action) } catch {
      signal.throwIfAborted()
      throw new CaptureError('capture_action_failed')
    }
    event.endMs = elapsed()
    try {
      await page.locator(step.expect).waitFor({ state: 'visible', timeout: actionTimeout })
    } catch {
      signal.throwIfAborted()
      throw new CaptureError('capture_expectation_not_met')
    }
    event.expectVisibleMs = elapsed()
    await sleep(step.settleMs ?? 400, undefined, { signal })
  } finally {
    sampling.abort()
    await sample
  }
  if (frameFailure) {
    signal.throwIfAborted()
    if (frameFailure instanceof CaptureError) throw frameFailure
    throw new CaptureError('capture_frame_failed')
  }
  await snapshot()
  const endedAt = new Date().toISOString()
  const path = new URL(page.url()).pathname
  await verifySession()
  const durationMs = Math.ceil((frames.at(-1).at + 100) / 50) * 50
  const lines = ['ffconcat version 1.0']
  for (const [index, frame] of frames.entries()) {
    const next = frames[index + 1]?.at ?? durationMs
    const start = index === 0 ? 0 : frame.at
    lines.push(`file ${frame.file}`, 'option framerate 1000', `duration ${(next - start) / 1000}`)
  }
  lines.push(`file ${frames.at(-1).file}`, 'option framerate 1000')
  const input = join(work, 'frames.ffconcat')
  await writeFile(input, lines.join('\n') + '\n', { flag: 'wx' })
  if (step.action.type === 'clickAt') event.cursor = { x: step.action.x, y: step.action.y }
  return { input, inputArgs: ['-f', 'concat', '-safe', '0'], durationMs,
    startedAt, endedAt, path, event }
}

export async function openBrowser(plan, planDirectory, controller) {
  const { signal } = controller
  const { target } = plan
  const storageState = await storageFor(target, planDirectory)
  const proxy = await originProxy(target.origin)
  let browser
  let context
  let poll
  let closing
  const endPoll = new AbortController()
  const close = () => closing ??= (async () => {
    endPoll.abort()
    // Closing the context interrupts any session check still reading its response.
    await poll
    await context?.close().catch(() => {})
    await browser?.close().catch(() => {})
    await proxy.close()
  })()
  const stop = code => controller.abort(new CaptureError(code))
  const abort = () => { void close().catch(() => {}) }
  try {
    signal.throwIfAborted()
    browser = await chromium.launch({
      executablePath: process.env.MUSLIN_CHROMIUM,
      chromiumSandbox: true,
      proxy: { server: proxy.address, bypass: '<-loopback>' },
      args: ['--disable-quic', '--disable-http2', '--dns-prefetch-disable',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
        // The small headless Chromium knows the first name of this rule, a full Chrome the second.
        '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
        '--webrtc-ip-handling-policy=disable_non_proxied_udp'],
      timeout: 15000
    })
    signal.addEventListener('abort', abort, { once: true })
    signal.throwIfAborted()
    context = await browser.newContext({ viewport: target.viewport, deviceScaleFactor: 1,
      storageState, serviceWorkers: 'block', acceptDownloads: false })
    signal.throwIfAborted()
    const page = await context.newPage()
    const verify = () => verifyPage(page, target.origin)
    page.on('popup', () => stop('capture_target_changed'))
    page.on('close', () => { if (!closing) stop('capture_page_closed') })
    page.on('crash', () => stop('capture_page_crashed'))
    page.on('framenavigated', frame => {
      if (frame === page.mainFrame() && URL.parse(frame.url())?.origin !== target.origin) {
        stop('capture_target_outside_origin')
      }
    })
    page.on('request', request => {
      if (request.isNavigationRequest() && request.resourceType() === 'document' &&
          URL.parse(request.url())?.origin !== target.origin) {
        stop('capture_target_outside_origin')
      }
    })
    const check = async () => {
      signal.throwIfAborted()
      let live = false
      let response
      try {
        response = await context.request.get(target.sessionCheckURL, {
          timeout: 2000, maxRedirects: 0, headers: { 'cache-control': 'no-store' }
        })
        if (response.status() === 200) {
          const result = await response.json()
          live = result?.workspaceId === plan.workspaceId && result?.sessionId === plan.sessionId
        }
      } catch {
        // Any missing or unverifiable read-back invalidates the capture session.
      } finally {
        await response?.dispose().catch(() => {})
      }
      if (!live) stop('capture_session_lost')
      signal.throwIfAborted()
    }
    // Serialize the heartbeat with explicit step-boundary checks.
    let pending
    const verifySession = async () => {
      if (pending) await pending
      await (pending ??= check().finally(() => { pending = undefined }))
    }

    await verifySession()
    const response = await page.goto(target.url, { waitUntil: 'domcontentloaded', timeout: actionTimeout })
    requireCapture(response?.ok(), 'capture_target_unavailable')
    verify()
    await verifySession()
    poll = (async () => {
      while (!endPoll.signal.aborted) {
        try {
          await sleep(400, undefined, { signal: endPoll.signal })
          await verifySession()
        } catch { break }
      }
    })()
    return {
      record: (step, work) => collectStep(page, step, work, signal, verify, verifySession),
      close: async () => {
        signal.removeEventListener('abort', abort)
        await close()
      }
    }
  } catch (error) {
    signal.removeEventListener('abort', abort)
    await close()
    signal.throwIfAborted()
    throw error instanceof CaptureError ? error : new CaptureError('browser_setup_failed')
  }
}
