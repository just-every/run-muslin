import { existsSync } from 'node:fs'
import { extname, join } from 'node:path'
import { chromium } from '@playwright/test'
import { origin } from './studio-worker.mjs'

/** A browser that reads the built Worker of a fixture as its real address. Pages ask nothing of any other host. */
export async function pages(t, f, options = {}) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, ...options })
  t.after(() => browser.close())
  return async (path, { cookie, viewport = { width: 1280, height: 860 }, ...more } = {}) => {
    const context = await browser.newContext({ viewport, ...more }), page = await context.newPage()
    await context.route('**/*', async route => {
      const asked = route.request(), at = new URL(asked.url()), file = join('dist/client', at.pathname)
      if (at.origin !== origin) return route.abort()
      if (extname(file) && existsSync(file)) return route.fulfill({ path: file })
      const { authorization, 'content-type': type, accept, range } = asked.headers()
      const response = await f.request(at.pathname + at.search, { method: asked.method(), raw: asked.postDataBuffer() ?? undefined,
        headers: { ...cookie && { Cookie: cookie }, ...authorization && { Authorization: authorization }, ...type && { 'Content-Type': type },
          ...accept && { Accept: accept }, ...range && { Range: range } } }).catch(() => null)
      // The Worker of a test that ended is gone. The page meets that as it would a lost connection.
      if (!response) return route.abort()
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
    })
    await page.goto(new URL(path, origin).href)
    return page
  }
}
