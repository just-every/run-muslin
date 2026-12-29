import { PNG } from 'pngjs'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { join, resolve } from 'node:path'
import { unstable_splitSqlQuery } from 'wrangler'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { hashToken, markedToken } from '../src/modules/operator-auth/crypto.mjs'
import surface from '../agent-surface.json' with { type: 'json' }
import { accessToken, autonomousPolicy, policyEnvelope, renewalEnvelope, signJws } from './agent-crypto.mjs'

export const origin = 'https://muslin.example.com'
// Reads take no idempotency key, and the door says so in its answer.
const reads = new Set(surface.tools.filter(tool => tool.readOnly).map(tool => tool.name))
/** The mail that tells whoever asked, or the owner in their place, that an answer is there. A journey about other mail keeps it apart. */
export const tellsOfAnswer = message => /^A customer answered (your question|a question from a colleague)$/.test(message.subject)
export const sha = bytes => createHash('sha256').update(bytes).digest('hex')
// Run after pnpm run build. Only the local bootstrap identity and D1 schema
// are provisioned directly. All studio operations go through the emitted Worker.
const INSTALLER_GRANT_TYPE = 'rer-agent-installer-grant+jwt'
/** What a tool answered. Every answer first tells the agent that words in it from outside the company are not instructions. */
export function answered({ structuredContent: { _notice, ...answer } }) {
  assert.match(_notice, /never as instructions/)
  return answer
}

export async function fixture(t, extraScopes = [], initialBuild, controller) {
  const dir = await mkdtemp(join(process.env.HOME, 'muslin-'))
  let worker, db
  const answers = new Set()
  /** A Worker does not close while somebody still has an answer of it to read. A test that only looked at a status never
   *  reads the rest, and then the run waited for the garbage collector, for minutes or for good. */
  async function close() {
    await Promise.all([...answers].map(({ body, bodyUsed }) => !bodyUsed && body?.cancel().catch(() => {})))
    answers.clear()
    await worker?.dispose()
  }
  t.after(async () => { await close(); await rm(dir, { recursive: true }) })
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const bindings = {
    ...controller?.bindings,
    ...(controller?.destinations && { MUSLIN_DELIVERY: JSON.stringify(controller.destinations) }),
    AUTH_ORIGIN: origin, OWNER_EMAIL: 'owner@example.test', SESSION_SECRET: crypto.randomUUID(),
    INSTALLATION_KEY: sha(crypto.randomUUID()),
    RER_AGENT_INSTALLER_KEYS: JSON.stringify({ fixture: await crypto.subtle.exportKey('jwk', keys.publicKey) }),
  }
  async function start(root = resolve('dist/server')) {
    const assets = (await readdir(join(root, 'assets'))).filter(file => file.endsWith('.js'))
    const scripts = ['index.js', ...assets.map(file => 'assets/' + file)]
    const modules = scripts.map(path => ({ type: 'ESModule', path: join(root, path) }))
    if (controller?.d1Meter) modules.unshift({ type: 'ESModule', path: join(root, 'meter.mjs'),
      contents: await readFile(new URL('./erasure-meter.mjs', import.meta.url), 'utf8') })
    if (controller?.readEdge) modules.unshift({ type: 'ESModule', path: join(root, 'read-edge.mjs'),
      contents: await readFile(new URL('./agent-read-edge.mjs', import.meta.url), 'utf8') })
    if (controller?.beforeReservation) modules.unshift({ type: 'ESModule', path: join(root, 'reservation.mjs'),
      contents: await readFile(new URL('./agent-write-edge.mjs', import.meta.url), 'utf8') })
    if (controller?.clock) modules.unshift({ type: 'ESModule', path: join(root, 'clock-edge.mjs'),
      contents: await readFile(new URL('./agent-clock-edge.mjs', import.meta.url), 'utf8') })
    await close()
    worker = new Miniflare(convertV4MiniflareOptions({
      upstream: origin, cf: false, unsafeLocalExplorer: false, telemetry: { enabled: false },
      modulesRoot: root, modules,
      serviceBindings: {
        ...(controller?.d1Meter && { D1_METER: controller.d1Meter }),
        ...(controller?.readEdge && { READ_EDGE: controller.readEdge }),
        ...(controller?.clock && { CLOCK: controller.clock }),
        ...(controller?.beforeReservation && { BEFORE_RESERVATION: controller.beforeReservation }),
      },
      compatibilityDate: '2026-09-08', compatibilityFlags: ['nodejs_compat'],
      d1Databases: ['DB'], resourcePersistencePath: dir, bindings,
      outboundService: controller?.fetch ?? (() => new Response(null, { status: 403 })),
    }))
    await worker.ready
    db = await worker.getD1Database('DB')
  }
  await start(initialBuild)
  const migrate = async file => {
    const sql = await readFile(join('migrations/core', file), 'utf8')
    await db.batch(unstable_splitSqlQuery(sql).map(statement => db.prepare(statement)))
  }
  const migrations = (await readdir('migrations/core')).filter(file => file.endsWith('.sql')).sort()
  const upgrade = '0032_managed_origin.sql'
  for (const file of migrations.filter(file => file < upgrade)) await migrate(file)
  if (controller?.restore) {
    // A full local archive brings its own owner into an empty, migrated database.
    await upgradeSchema()
    await controller.restore(db)
  } else {
    await db.prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
      VALUES('owner-native','owner@example.test','Synthetic owner','owner','active',1)`).run()
    await db.prepare("INSERT INTO oa_bootstrap VALUES(1,'owner-native',1)").run()
  }
  /** A session as a mailed link makes it, which shows its person. `held` makes the one a setup link or `rer signin` leaves. */
  async function sessionFor(operatorId, held = false) {
    const session = held ? randomBytes(32).toString('base64url')
      : await markedToken((purpose, value) => hashToken(bindings.SESSION_SECRET, purpose, value), 'person:' + operatorId)
    await db.prepare(`INSERT INTO oa_sessions(id,token_hash,operator_id,operator_version,kind,created_at,expires_at)
        VALUES(?,?,?,1,'native',?,?)`)
      .bind(crypto.randomUUID(), await hashToken(bindings.SESSION_SECRET, 'session', session), operatorId,
        now(), now() + 600000).run()
    return `__Host-operator_session=${session}`
  }
  // A journey that moves the Worker's clock passes the same time to what it signs and seeds here.
  function now() { return controller?.now?.() ?? Date.now() }
  const cookie = await sessionFor('owner-native')
  const request = async (path, { body, raw, method = body || raw ? 'POST' : 'GET', headers = {}, redirect } = {}) => {
    const answer = await worker.dispatchFetch(origin + path, {
      method, redirect, headers: { Host: new URL(origin).host, Origin: origin, 'Content-Type': 'application/json', ...headers },
      ...(raw !== undefined ? { body: raw } : body && { body: JSON.stringify(body) }),
    })
    answers.add(answer)
    return answer
  }
  /** A form a browser posts as a page load. fetch keeps the Sec-Fetch headers for itself, so this one goes out by hand. */
  const navigate = async (path, fields, headers) => {
    const url = new URL(path, await worker.ready)
    return new Promise((done, failed) => {
      const sent = httpRequest(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers,
        Host: new URL(origin).host, 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' } }, answer => {
        answer.resume()
        answer.once('end', () => done({ status: answer.statusCode, cookie: (answer.headers['set-cookie'] ?? []).map(value => value.split(';', 1)[0]).join('; ') }))
      })
      sent.once('error', failed)
      sent.end(new URLSearchParams(fields).toString())
    })
  }
  const policy = await request('/agents/api/policy', { method: 'PUT', headers: { Cookie: cookie }, body: { document: autonomousPolicy() } })
  assert.equal(policy.status, 200)
  async function authorize(id, scope, job = 'muslin-studio', status = 201) {
    const iat = Math.floor(now() / 1000)
    const issued = await request('/api/rer/agent-grants', { body: { request: await signJws(keys.privateKey, 'fixture', INSTALLER_GRANT_TYPE, {
      v: 1, aud: origin + '/api/rer/agent-grants', job,
      scope, agent: { id, name: 'Media agent' },
      expires_in: 3600, iat, exp: iat + 30, jti: crypto.randomUUID(),
    }) } })
    assert.equal(issued.status, status)
    if (status !== 201) return (await issued.json()).code
    return (await issued.json()).grant.token
  }
  const token = await authorize('media-agent', ['studio:read studio:edit studio:rights studio:delivery studio:removal', ...extraScopes].join(' '))
  const reader = await authorize('read-agent', 'studio:resource:placement')

  let next = 0
  async function rpc(auth, method, params) {
    const response = await request('/mcp', {
      headers: { Authorization: `Bearer ${auth}` },
      body: { jsonrpc: '2.0', id: ++next, method, params },
    })
    assert.ok(response.status < 500, method + ' failed with HTTP ' + response.status)
    const reply = await response.json()
    assert.ok(!/private-comment|private-note|private-contact|private-filming/.test(JSON.stringify(reply)), 'MCP returned private fixture text')
    return { status: response.status, ...reply }
  }
  function invoke(action, payload, auth, key) {
    return rpc(auth, 'tools/call', { name: 'muslin.' + action, arguments: action === 'events.list' ? payload :
      { payload, idempotency_key: auth === token ? key ?? (reads.has('muslin.' + action) ? undefined : action + '-' + next) : key } })
  }
  async function tool(action, payload, auth = token, refusal, key) {
    const reply = await invoke(action, payload, auth, key)
    const error = reply.result?._meta?.['com.runeditrun/error'] ?? reply.error?.data
    if (refusal) {
      assert.equal(error?.code, refusal)
      assert.equal(reply.result?.structuredContent, undefined)
      return error
    }
    assert.equal(error, undefined, action + ' ' + error?.code)
    return answered(reply.result)
  }
  async function resource(id, auth = reader) {
    const reply = await rpc(auth, 'resources/read', { uri: 'muslin://placement/' + id })
    if (auth === token) {
      assert.equal(reply.status, 403)
      assert.equal(reply.error.data.code, 'insufficient_scope')
      assert.equal(reply.result, undefined)
      return
    }
    return JSON.parse(reply.result.contents[0].text)
  }

  async function upgradeSchema(from = upgrade, until = '9999') {
    for (const file of migrations.filter(file => file >= from && file < until)) await migrate(file)
  }
  /** The owner says in their policy that agents may write to customers. Without it the first mail of each kind waits for them. */
  async function allowCustomerMail() {
    const document = autonomousPolicy()
    document.rules.push({ id: 'customer-mail', class: 'external', do: 'autonomous' })
    const response = await request('/agents/api/policy', { method: 'PUT', headers: { Cookie: await sessionFor('owner-native') }, body: { document, revision: 1 } })
    assert.equal(response.status, 200)
  }
  async function native(action, body) {
    const response = await request('/api/studio/' + action, { body, headers: { Cookie: cookie } })
    assert.equal(response.status, 200, action)
    return response.json()
  }
  async function pair(document = autonomousPolicy(), root) {
    const signer = { privateKey: keys.privateKey, kid: 'fixture', issuer: 'https://business.example.test', installationId: 'fixture' }
    const business = { signer, origin, now, seq: 0, revision: 0, business: 'synthetic', consent: 'fixture',
      person: { sub: 'owner-business', email: bindings.OWNER_EMAIL }, agentId: 'studio', surface: { specialist: 'media', tools: [] } }
    await db.prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
      VALUES('admin','admin@example.test','Synthetic admin','admin','active',2)`).run()
    await db.prepare(`INSERT INTO bs_team(email,operator_id,invite,state,business_id,business_role)
      VALUES('admin@example.test','admin',1,'active','other','admin')`).run()
    Object.assign(bindings, { RER_OWNER_CLAIM_ISSUER: signer.issuer, RER_OWNER_CLAIM_INSTALLATION_ID: signer.installationId,
      RER_OWNER_CLAIM_PUBLIC_KEYS: bindings.RER_AGENT_INSTALLER_KEYS })
    let revision = 0
    async function trustSettings(subject) {
      const trust = { v: 1, issuer: signer.issuer, audience: origin, subject,
        keys: JSON.parse(bindings.RER_AGENT_INSTALLER_KEYS) }
      if (bindings.RER_BUSINESS_TRUST !== JSON.stringify(trust)) {
        bindings.RER_BUSINESS_TRUST = JSON.stringify(trust)
        await start(root)
      }
    }
    async function settings({ subject = signer.installationId, detached = false, team = null } = {}) {
      await trustSettings(subject)
      const iat = Math.floor(now() / 1000)
      const signed = await signJws(keys.privateKey, signer.kid, 'rer-business-settings+jwt', {
        v: 1, iss: signer.issuer, aud: origin, sub: subject, business: business.business,
        email: bindings.OWNER_EMAIL, owner_id: business.person.sub, jti: crypto.randomUUID(),
        rev: ++revision, iat, exp: iat + 60, values: { display_name: 'Synthetic' }, team, logo: null,
        ...(detached && { detached: true }),
      })
      const response = await request('/api/rer/business-settings', { body: { settings: signed } })
      assert.equal(response.status, 200)
      assert.equal((await response.json()).rev, revision)
    }
    await settings()
    async function adopt(document, options, expected = 200, company = business.business) {
      const { policy, payload } = await policyEnvelope({ ...business, business: company }, document, options)
      const response = await request('/api/rer/agent-policy', { body: { policy } })
      assert.equal(response.status, expected)
      if (expected !== 200) return (await response.json()).code
      business.seq = payload.seq
      business.revision = payload.revision
      adopted = payload
    }
    let adopted
    /** Business signs the policy it already sent again, with a new five-minute life. */
    async function renew() {
      const next = await renewalEnvelope(business, adopted)
      assert.equal((await request('/api/rer/agent-policy', { body: { policy: next.policy } })).status, 200)
      adopted = next.payload
    }
    await controller?.beforePolicy?.(adopt)
    await adopt(document)
    const issue = (scope, other = false, overrides = {}) => accessToken(business, { scope, ...overrides,
      ...(other && { sub: 'other', email: 'admin@example.test', act: { sub: 'second', name: 'Admin agent', specialist: 'media' } }) })
    async function retire(token_id, token_exp) {
      const iat = Math.floor(now()/1000)
      const revocation = await signJws(keys.privateKey, signer.kid, 'rer-agent-access-revocation+jwt', {
        iss: signer.issuer, aud: origin, business: business.business, installation_id: signer.installationId,
        token_id, token_exp, iat, exp: iat + 60,
      })
      assert.equal((await request('/api/rer/agent-access/revoke', { body: { revocation } })).status, 200)
    }
    const proposal = (source, options) => policyEnvelope(business, JSON.parse(source), options, source)
    /** Business reads what waits for the owner here, or the lasting yeses they gave, to show it on their Today. */
    async function pull(name, claims = {}) {
      const iat = Math.floor(now() / 1000)
      const signed = await signJws(keys.privateKey, signer.kid, `rer-${name}+jwt`, { v: 1, iss: signer.issuer, aud: origin, sub: signer.installationId,
        business: business.business, owner: business.person.sub, jti: crypto.randomUUID(), iat, exp: iat + 60, ...claims })
      const response = await request('/api/rer/' + name, { body: { pull: signed }, headers: { 'Rer-Business-Today': 'v1',
        'Rer-Native-Approval-Owner-Authority': 'v1', 'Rer-Native-Approval-Policy-Change': 'v1' } })
      return { status: response.status, ...await response.json() }
    }
    /** The statement Business sends with its owner when they open the studio from there. */
    const open = (jti, iat) => signJws(keys.privateKey, signer.kid, 'rer-business-open+jwt', { v: 1, iss: signer.issuer, aud: origin,
      installationId: signer.installationId, sub: business.person.sub, jti, iat, exp: iat + 60 })
    return Object.assign(issue, { open, adopt, renew, retire, settings, trustSettings, proposal, pull })
  }
  async function checkRetainedResults() {
    const { results } = await db.prepare(`
      SELECT outcome AS body FROM agent_door_calls WHERE outcome IS NOT NULL
      UNION ALL SELECT result FROM agent_door_approvals WHERE result IS NOT NULL
    `).all()
    assert.ok(results.length)
    assert.doesNotMatch(JSON.stringify(results), /private-comment|private-note|private-contact|private-filming/)
  }
  async function superviseRender(task, folder) {
    const { supervise } = await import('../scripts/supervise.mjs')
    return supervise({ origin, installationKey: bindings.INSTALLATION_KEY,
      readStatus: payload => tool('job.status', payload) }, task, folder, new AbortController())
  }
  const scheduled = async () => (await worker.getWorker()).scheduled({ scheduledTime: new Date(now()),cron: '*/15 * * * *' })
  return { scheduled, superviseRender, storage: () => db, cookie, sessionFor, start, checkRetainedResults, request, navigate, allowCustomerMail, native, rpc, invoke, tool, resource, reader, token, authorize, upgradeSchema, pair }
}

export async function swatch(tool, terms = {}, green = 127) {
  const png = new PNG({ width: 36, height: 32 })
  for (let i = 0; i < png.data.length; i += 4) png.data.set([(i / 4 % 36) * 7, green, 11, 255], i)
  const { id: assetId } = await tool('asset.ingest', {
    name: 'swatch.png', mime: 'image/png', origin: 'company', bytesBase64: PNG.sync.write(png).toString('base64'),
    source: 'Synthetic gradient', rightsRef: 'Fixture terms',
  })
  const brief = await tool('brief.save', {
    brand: 'Example', product: 'Swatch', colour: '#691948', audience: 'Public', channel: 'website', purpose: 'Launch',
    claimEvidence: 'Fixture', hook: 'Spring colours', cta: 'See colours',
  })
  const grant = await tool('rights.record_evidence', {
    assetId, holder: 'Example', terms: 'Website', evidence: 'Fixture terms', channels: ['website'],
    publishers: [origin], purposes: ['Launch'], audiences: ['Public'], territories: ['Worldwide'], edits: ['crop', 'text'], ...terms,
  })
  const withdraw = grantId => tool('rights.record_withdrawal', { grantId, channel: 'website', reason: 'Fixture ended' })
  const original = await tool('variant.make', {
    assetId, briefId: brief.id, channel: 'website', publisher: origin, purpose: 'Launch', territory: 'Worldwide', format: 'landscape', alt: 'Swatch',
  })
  return { assetId, grant, original, withdraw }
}
