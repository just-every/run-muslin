import { existsSync } from 'node:fs'
import { extname, join } from 'node:path'
import { chromium } from '@playwright/test'
import { origin } from './studio-worker.mjs'

/** The signed-in studio in a browser. The built files and the Worker both answer at the synthetic origin. */
export async function screen(t, f, { width = 1280, height = 900, headers = { Cookie: f.cookie } } = {}) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  const tab = await browser.newPage({ viewport: { width, height } })
  tab.setDefaultTimeout(15000)
  await tab.route('**/*', async route => {
    const asked = route.request(), url = new URL(asked.url()), path = join('dist/client', url.pathname)
    if (url.origin !== origin) return route.abort()
    if (extname(path) && existsSync(path)) return route.fulfill({ path })
    const response = await f.request(url.pathname + url.search, { method: asked.method(), raw: asked.postDataBuffer() ?? undefined, headers })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
  })
  return tab
}
