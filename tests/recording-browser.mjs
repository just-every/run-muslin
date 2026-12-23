import { existsSync } from 'node:fs'
import { extname, join } from 'node:path'
import { chromium } from '@playwright/test'
import { origin } from './studio-worker.mjs'

/** A real browser in front of the built Worker. Its camera, microphone and choice of a tab are the browser's own fakes. */
export async function recordingBrowser(t, f, extra = []) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream', '--auto-select-tab-capture-source-by-title=Demo app', ...extra] })
  t.after(() => browser.close())
  /** A person with a browser of their own. `headers` holds what the owner is signed in with. */
  return async function person(headers = {}, options = {}) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...options })
    await context.route('**/*', async route => {
      const asked = route.request(), at = new URL(asked.url()), path = join('dist/client', at.pathname)
      if (at.origin !== origin) return route.abort()
      if (at.pathname === '/demo-app') return route.fulfill({ contentType: 'text/html', body: `<title>Demo app</title><h1>Crew board</h1><p id="n"></p>
        <script>setInterval(() => { document.body.style.background = 'hsl(' + performance.now() / 20 % 360 + ' 80% 70%)'; n.textContent = performance.now() }, 60)</script>` })
      if (extname(path) && existsSync(path)) return route.fulfill({ path })
      const { authorization, accept, 'content-type': type } = asked.headers()
      const response = await f.request(at.pathname + at.search, { method: asked.method(), raw: asked.postDataBuffer() ?? undefined,
        headers: { ...headers, ...(accept && { Accept: accept }), ...(type && { 'Content-Type': type }), ...(authorization && { Authorization: authorization }) } })
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
    })
    return context
  }
}

/** Presses play as a visitor does and tells what was heard and seen after a moment. */
export async function played(page, player = page.locator('video,audio')) {
  await player.waitFor()
  const read = () => player.evaluate(media => ({ seconds: media.currentTime, length: media.duration, sound: media.webkitAudioDecodedByteCount > 0, width: media.videoWidth }))
  // A published page runs no scripts, so nothing in it can wait. The browser's own controls start it.
  await player.focus()
  await page.keyboard.press('Space')
  let now = await read()
  for (let n = 0; n < 60 && now.seconds < 1; n++) {
    await page.waitForTimeout(100)
    now = await read()
  }
  return now
}
