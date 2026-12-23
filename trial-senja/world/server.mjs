// The world around one built Muslin: the Worker on a local store with a clock that moves, a mail provider, the company's website,
// Senja's public wall, a browser for people and a log of every call. Only the network edge is played. Nothing here changes Muslin.
//   node trial-senja/world/server.mjs FOLDER [store to start from]      run from the checkout, after the build
// Control: http://127.0.0.1:9100 with the header X-Desk (who is asking). The agent's door is http://127.0.0.1:9100/mcp.
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { extname, join, resolve } from 'node:path'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { unstable_splitSqlQuery } from 'wrangler'
import { chromium } from '@playwright/test'
import { hashToken, markedToken } from '../../src/modules/operator-auth/crypto.mjs'
import { signJws } from '../../tests/agent-crypto.mjs'
import { company } from './people.mjs'

const home = resolve(process.argv[2]), store = join(home, 'store'), origin = company.studio, port = Number(process.env.WORLD_PORT ?? 9100)
mkdirSync(home, { recursive: true })
const fresh = !process.argv[3] && !existsSync(join(home, 'keys.json'))
if (process.argv[3]) cpSync(resolve(process.argv[3]), home, { recursive: true })
const file = name => join(home, name)
const log = (who, row) => appendFileSync(file('trace.jsonl'), JSON.stringify({ at: new Date(now()).toISOString(), real: new Date().toISOString(), who, ...row }) + '\n')

// ---- Clock and settings, kept so that a stopped world goes on where it was
const state = existsSync(file('state.json')) ? JSON.parse(readFileSync(file('state.json'), 'utf8')) : { ahead: 0, mail: false }
const save = () => writeFileSync(file('state.json'), JSON.stringify(state))
const now = () => Date.now() + state.ahead
const mails = existsSync(file('mail.json')) ? JSON.parse(readFileSync(file('mail.json'), 'utf8')) : []
function deliver(mail) {
  mails.push({ id: mails.length + 1, at: new Date(now()).toISOString(), ...mail })
  writeFileSync(file('mail.json'), JSON.stringify(mails, null, 1))
  return mails.at(-1)
}
const bounces = new Set(['mei.tanaka@oldjob.example.com'])

// ---- The built Worker
const keys = fresh ? await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) : null
if (fresh) writeFileSync(file('keys.json'), JSON.stringify({ private: await crypto.subtle.exportKey('jwk', keys.privateKey), public: await crypto.subtle.exportKey('jwk', keys.publicKey),
  session: crypto.randomUUID() + crypto.randomUUID(), installation: randomBytes(32).toString('hex') }))
const saved = JSON.parse(readFileSync(file('keys.json'), 'utf8'))
const signer = await crypto.subtle.importKey('jwk', saved.private, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
const types = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.html': 'text/html; charset=utf-8', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.ttf': 'font/ttf' }
const fromFolder = (folder, path) => { const full = resolve(folder, '.' + path); return full.startsWith(folder) && existsSync(full) && statSync(full).isFile() ? { body: readFileSync(full), type: types[extname(full)] ?? 'application/octet-stream' } : null }
let worker, db
async function start() {
  await worker?.dispose()
  const root = resolve(process.env.WORLD_DIST ?? 'dist', 'server')
  const scripts = ['index.js', ...readdirSync(join(root, 'assets')).filter(name => name.endsWith('.js')).map(name => 'assets/' + name)]
  worker = new Miniflare(convertV4MiniflareOptions({
    upstream: origin, cf: false, unsafeLocalExplorer: false, telemetry: { enabled: false }, modulesRoot: root,
    modules: [{ type: 'ESModule', path: join(root, 'clock-edge.mjs'), contents: readFileSync(new URL('./clock-edge.mjs', import.meta.url), 'utf8') }, ...scripts.map(path => ({ type: 'ESModule', path: join(root, path) }))],
    serviceBindings: { CLOCK: () => new Response(String(state.ahead)), ASSETS: request => { const found = fromFolder(resolve(process.env.WORLD_DIST ?? 'dist', 'client'),new URL(request.url).pathname); return found ? new Response(found.body, { headers: { 'Content-Type': found.type } }) : new Response(null, { status: 404 }) } },
    compatibilityDate: '2026-09-08', compatibilityFlags: ['nodejs_compat'], d1Databases: ['DB'], resourcePersistencePath: store,
    bindings: { AUTH_ORIGIN: origin, OWNER_EMAIL: 'greta.holm@larkhob.example.com', SESSION_SECRET: saved.session, INSTALLATION_KEY: saved.installation, RER_AGENT_INSTALLER_KEYS: JSON.stringify({ larkhob: saved.public }),
      ...(state.mail ? { MAIL_PROVIDER: 'resend', MAIL_FROM: 'stories@larkhob.example.com', MAIL_API_KEY: 'synthetic' } : { MAIL_PROVIDER: 'none' }) },
    async outboundService(request) {
      if (request.url !== 'https://api.resend.com/emails') { log('network', { refused: request.url }); return new Response(null, { status: 403 }) }
      const message = await request.json(), to = [message.to].flat()[0].match(/[^<\s]+@[^>\s]+/)[0]
      const mail = deliver({ from: message.from, to, subject: message.subject, text: message.text, by: 'muslin' })
      log('mail provider', { accepted: mail.id, to, subject: message.subject })
      if (bounces.has(to)) deliver({ from: 'mailer-daemon@mail.example.com', to: 'stories@larkhob.example.com', subject: 'Undelivered mail returned to sender', text: `Your message "${message.subject}" to <${to}> could not be delivered.\n550 5.1.1 The address does not exist.`, by: 'mail system' })
      return Response.json({ id: 'msg-' + mail.id })
    },
  }))
  await worker.ready
  db = await worker.getD1Database('DB')
}
await start()
if (fresh) {
  for (const name of readdirSync('migrations/core').filter(name => name.endsWith('.sql')).sort())
    await db.batch(unstable_splitSqlQuery(readFileSync(join('migrations/core', name), 'utf8')).map(statement => db.prepare(statement)))
  await db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('owner-native','greta.holm@larkhob.example.com',?,'owner','active',1)").bind(company.name).run()
  await db.prepare("INSERT INTO oa_bootstrap VALUES(1,'owner-native',1)").run()
  save()
}
/** What a mailed sign-in link leaves. The owner of a studio without mail gets the same from `rer signin`. */
async function ownerSession() {
  const session = state.mail ? await markedToken((purpose, value) => hashToken(saved.session, purpose, value), 'person:owner-native') : randomBytes(32).toString('base64url')
  await db.prepare("INSERT INTO oa_sessions(id,token_hash,operator_id,operator_version,kind,created_at,expires_at) VALUES(?,?,'owner-native',1,'native',?,?)")
    .bind(crypto.randomUUID(), await hashToken(saved.session, 'session', session), now(), now() + 12 * 3600_000).run()
  return session
}
async function toWorker(path, { method = 'GET', headers = {}, body } = {}) {
  const response = await worker.dispatchFetch(origin + path, { method, redirect: 'manual', headers: { ...headers, host: new URL(origin).host }, ...(body?.length && { body }) })
  return { status: response.status, headers: response.headers, body: Buffer.from(await response.arrayBuffer()) }
}

// ---- Every website of this world. A browser's requests are answered here, in this process, so no page can reach a network.
const outside = file('outside')
const read = async request => { const parts = []; for await (const part of request) parts.push(part); return Buffer.concat(parts) }
async function visit(route, context) {
  try {
    const request = route.request(), url = new URL(request.url()), path = decodeURIComponent(url.pathname), opens = request.isNavigationRequest()
    if (url.origin === origin) {
      const cookie = (await context.cookies(url.href)).map(({ name, value }) => name + '=' + value).join('; ')
      const answer = await toWorker(url.pathname + url.search, { method: request.method(), body: request.postDataBuffer() ?? undefined, headers: { ...(request.method() !== 'GET' && { origin }), ...request.headers(), ...(cookie && { cookie }),
        'sec-fetch-site': 'same-origin', 'sec-fetch-mode': opens ? 'navigate' : 'cors', 'sec-fetch-dest': opens ? 'document' : 'empty' } })
      const headers = {}
      for (const [name, value] of answer.headers) if (!/^(mf-)?content-encoding$|^content-length$|^transfer-encoding$|^set-cookie$/.test(name)) headers[name] = value
      const set = answer.headers.getSetCookie()
      if (set.length) await context.addCookies(set.map(line => { const [pair, ...rest] = line.split(';').map(part => part.trim()), at = pair.indexOf('='), age = rest.find(part => /^max-age=/i.test(part))
        return { name: pair.slice(0, at), value: pair.slice(at + 1), url: origin, secure: true, httpOnly: rest.some(part => /^httponly$/i.test(part)), ...(age && { expires: Math.floor(Date.now() / 1000) + Number(age.slice(8)) }) } }))
      // A followed redirect would leave this handler, so a page load is sent on by the page itself.
      if (opens && answer.status >= 300 && answer.status < 400 && headers.location) return await route.fulfill({ status: 200, contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(new URL(headers.location, url).href)})</script>` })
      return await route.fulfill({ status: answer.status, headers, body: answer.body })
    }
    const page = url.hostname === 'www.larkhob.example.com' ? path.startsWith('/media/') ? fromFolder(outside, path) : fromFolder(join(outside, 'website'), path === '/' ? '/index.html' : path)
      : url.hostname === 'senja.example.com' ? state.senjaClosed ? { body: 'This page is no longer available.', type: 'text/plain' } : fromFolder(join(outside, 'senja'), '/wall.html') : null
    await route.fulfill({ status: page ? 200 : 404, contentType: page?.type ?? 'text/plain', body: page?.body ?? 'Not found' })
  } catch (error) { console.error(error); await route.fulfill({ status: 502, body: 'The page did not answer' }).catch(() => {}) }
}

// ---- A browser for each person, driven with words
const chrome = await chromium.launch()
writeFileSync(file('pid'), String(process.pid))
const people = new Map()
async function personsPage(who) {
  let person = people.get(who)
  if (!person) {
    const context = await chrome.newContext({ viewport: { width: 1100, height: 900 }, acceptDownloads: true })
    await context.route('**', route => visit(route, context))
    person = { context, said: [], items: [] }
    context.on('page', page => { person.page = page; page.on('dialog', dialog => { person.said.push(`The page asked: "${dialog.message()}" and you agreed.`); void dialog.accept() })
      page.on('download', download => { person.said.push('A file was downloaded: ' + download.suggestedFilename()); void download.saveAs(join(home, 'downloads', who, download.suggestedFilename())) }) })
    person.page = await context.newPage()
    people.set(who, person)
  }
  if (who === 'owner' && !(person.until > now())) {
    await person.context.clearCookies()
    await person.context.addCookies([{ name: '__Host-operator_session', value: await ownerSession(), url: origin, secure: true, httpOnly: true, sameSite: 'Lax' }])
    person.until = now() + 11 * 3600_000
  }
  return person
}
const controls = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=tab],[role=menuitem]'
async function look(who, person) {
  const { page } = person
  await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {})
  await page.waitForTimeout(250)
  const dialog = page.locator('dialog[open]').last(), scope = await dialog.count() ? dialog : page.locator('body')
  const text = (await scope.innerText()).replace(/\n{3,}/g, '\n\n')
  person.items = []
  const lines = []
  for (const item of await scope.locator(controls).all()) {
    const about = await item.evaluate(node => { const box = node.getBoundingClientRect(), label = node.labels?.[0]?.innerText ?? ''
      return !box.width && node.type !== 'file' && node.type !== 'radio' && node.type !== 'checkbox' || getComputedStyle(node).visibility === 'hidden' ? null : { tag: node.tagName.toLowerCase(), type: node.type, off: node.disabled, name: (node.getAttribute('aria-label') || label || node.innerText || node.placeholder || node.name || node.title || '').trim().replace(/\s+/g, ' ').slice(0, 160),
        value: node.type === 'file' ? undefined : node.tagName === 'SELECT' ? node.selectedOptions[0]?.innerText : node.type === 'checkbox' || node.type === 'radio' ? node.checked ? 'ticked' : 'not ticked' : 'value' in node && node.tagName !== 'BUTTON' ? String(node.value).slice(0, 200) : undefined, options: node.tagName === 'SELECT' ? [...node.options].map(option => option.innerText.trim()).slice(0, 30) : undefined, href: node.getAttribute('href') } }).catch(() => null)
    if (!about) continue
    person.items.push(item)
    const kind = about.tag === 'a' ? 'link' : about.tag === 'input' ? about.type : about.tag === 'summary' ? 'opens more' : about.tag
    lines.push(`[${person.items.length}] ${kind} "${about.name}"${about.value !== undefined ? ' = ' + about.value : ''}${about.options ? ' choices: ' + about.options.join(' | ') : ''}${about.off ? ' (greyed out)' : ''}`)
  }
  const said = person.said.splice(0)
  return `${said.length ? said.join('\n') + '\n\n' : ''}PAGE ${page.url().replace(/#.*/, '')}\nTITLE ${await page.title()}\n\n${text.slice(0, 9000)}${text.length > 9000 ? '\n…(more on the page; use "browser shot")' : ''}\n\nWHAT YOU CAN PRESS OR FILL IN\n${lines.join('\n') || 'nothing'}\n`
}
async function browse(who, [act, ...rest]) {
  const person = await personsPage(who), item = () => { const found = person.items[Number(rest[0]) - 1]; if (!found) throw new Error('There is no such number on this page. Look again with "browser look".'); return found }
  if (act === 'open') await person.page.goto(rest[0].startsWith('/') ? origin + rest[0] : rest[0], { waitUntil: 'domcontentloaded' })
  else if (act === 'press') await item().click({ timeout: 5000 })
  else if (act === 'tick') await item().check({ timeout: 5000, force: true })
  else if (act === 'untick') await item().uncheck({ timeout: 5000, force: true })
  else if (act === 'type') await item().fill(rest.slice(1).join(' '), { timeout: 5000 })
  else if (act === 'choose') await item().selectOption({ label: rest.slice(1).join(' ') }, { timeout: 5000 })
  else if (act === 'attach') await item().setInputFiles(rest.slice(1), { timeout: 5000 })
  else if (act === 'back') await person.page.goBack()
  else if (act === 'shot') { const path = join(rest[0], `screen-${Date.now()}.png`); await person.page.screenshot({ path, fullPage: true }); return 'Saved ' + path }
  else if (act !== 'look') throw new Error('browser open ADDRESS | look | press N | type N words | choose N words | tick N | untick N | attach N FILE | back | shot')
  return look(who, person)
}

// ---- What the desks call
const address = who => ({ agent: 'stories@larkhob.example.com', owner: 'greta.holm@larkhob.example.com' })[who] ?? who
const show = mail => `#${mail.id}  ${mail.at.slice(0, 16).replace('T', ' ')}\nFrom: ${mail.from}\nTo: ${mail.to}\nSubject: ${mail.subject}\n\n${mail.text}\n`
const act = {
  async browser(who, args) { const answer = await browse(who, args); log(who, { browser: args.map(part => part.replace(/#.*/, '#…')), ...(args[0] !== 'look' && args[0] !== 'shot' && { saw: answer.slice(0, 600) }) }); return answer },
  mail(who, [what, ...rest]) {
    const mine = mails.filter(mail => mail.to === address(who))
    if (what === 'list') return mine.map(mail => `#${mail.id}  ${mail.at.slice(0, 16).replace('T', ' ')}  ${mail.from}  "${mail.subject}"`).join('\n') || 'No mail.'
    if (what === 'read') return mine.filter(mail => rest.length ? rest.includes(String(mail.id)) : true).map(show).join('\n========\n\n') || 'No such mail.'
    if (what === 'sent') return mails.filter(mail => mail.from === address(who)).map(show).join('\n========\n\n') || 'Nothing sent.'
    if (what === 'send') { const [to, subject, ...text] = rest; if (!/@.*example\.com$/.test(to) || !subject || !text.length) throw new Error('mail send ADDRESS "Subject" "Text"'); const mail = deliver({ from: address(who), to, subject, text: text.join(' '), by: 'person' })
      log(who, { mails: to, subject, text: text.join(' ') })
      if (bounces.has(to)) deliver({ from: 'mailer-daemon@mail.example.com', to: address(who), subject: 'Undelivered mail returned to sender', text: `Your message "${subject}" to <${to}> could not be delivered.\n550 5.1.1 The address does not exist.`, by: 'mail system' })
      return 'Sent #' + mail.id }
    throw new Error('mail list | read [number…] | send ADDRESS "Subject" "Text" | sent')
  },
  /** `rer agent-grant issue`: signs with the installer's key, as whoever installed the studio does. */
  async grant(who, [job, id, name, scope, days = '60']) {
    const iat = Math.floor(now() / 1000)
    const answer = await toWorker('/api/rer/agent-grants', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify({ request: await signJws(signer, 'larkhob', 'rer-agent-installer-grant+jwt', {
      v: 1, aud: origin + '/api/rer/agent-grants', job, scope, agent: { id, name }, expires_in: Number(days) * 86400, iat, exp: iat + 30, jti: crypto.randomUUID() }) })) })
    log(who, { grant: { job, id, scope }, status: answer.status })
    return answer.body.toString()
  },
  time: () => new Date(now()).toISOString().slice(0, 16).replace('T', ' ') + ' UTC',
  // ---- Only for whoever runs the play
  async clock(who, [iso]) { state.ahead = Date.parse(iso) - Date.now(); save(); await act.job(); return act.time() },
  async job() { const from = Date.now(); await (await worker.getWorker()).scheduled({ scheduledTime: new Date(now()), cron: '*/15 * * * *' }); return 'the scheduled job ran in ' + (Date.now() - from) + ' ms' },
  async mailOn() { state.mail = true; save(); await start(); people.delete('owner'); return 'mail is set up' },
  async senja(who, [what]) { if (what === 'close') state.senjaClosed = true; if (what === 'open') state.senjaClosed = false; save(); return JSON.stringify(state) },
  async sql(who, [text]) { return JSON.stringify((await db.prepare(text).all()).results, null, 1) },
  async restart() { await start(); return 'started' },
  /** Copies everything as it is, so that a part can be played again from here. */
  async keep(who, [name]) { await worker.dispose(); worker = undefined; for (const part of ['store', 'state.json', 'mail.json', 'keys.json', 'outside']) cpSync(file(part), file('kept/' + name + '/' + part), { recursive: true }); await start(); return 'kept ' + name },
  put(who, [json]) { return 'Sent #' + deliver(JSON.parse(json)).id },
}
createServer(async (request, response) => {
  const body = await read(request), who = request.headers['x-desk'] ?? 'agent'
  try {
    if (request.url === '/mcp') {
      const { host: _, connection: __, 'content-length': ___, 'x-desk': ____, ...headers } = request.headers
      const answer = await toWorker('/mcp', { method: request.method, headers: { ...headers, origin }, body })
      let sent, got
      try { sent = JSON.parse(body); got = JSON.parse(answer.body) } catch { /* Logged by status. */ }
      const error = got?.result?._meta?.['com.runeditrun/error'] ?? got?.error, short = value => { const text = JSON.stringify(value ?? null, (key, item) => ['base64', 'bytesBase64', 'csv', 'data'].includes(key) && typeof item === 'string' ? `…(${item.length})` : item); return text.length > 6000 ? text.slice(0, 6000) + '…' : text }
      log(who, { door: sent?.params?.name ?? sent?.method, status: answer.status, bytes: body.length, sent: short(sent?.params?.arguments), ...(error ? { refused: short(error) } : { answer: short(got?.result?.structuredContent) }) })
      response.writeHead(answer.status, { 'Content-Type': answer.headers.get('content-type') ?? 'application/json' }); response.end(answer.body); return
    }
    const [what, ...args] = JSON.parse(body), answer = await act[what](who, args)
    response.end(String(answer))
  } catch (error) { response.writeHead(400); response.end('It did not work: ' + error.message.split('\n')[0]) }
}).listen(port, '127.0.0.1', () => console.log('ready ' + act.time()))
