import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { unstable_splitSqlQuery } from 'wrangler'
import { PNG } from 'pngjs'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { hashToken } from '../src/modules/operator-auth/crypto.mjs'
import { autonomousPolicy, signJws } from './agent-crypto.mjs'

const origin = 'https://muslin.example.com'
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
// Run after pnpm run build. Only the local bootstrap identity and D1 schema
// are provisioned directly. All studio operations go through the emitted Worker.
const INSTALLER_GRANT_TYPE = 'rer-agent-installer-grant+jwt'
test('managed origin counts follow the served revision through refresh, restart and undo', async t => {
  const dir = await mkdtemp(join(process.env.HOME, 'muslin-'))
  let worker
  t.after(async () => { await worker?.dispose(); await rm(dir, { recursive: true }) })
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const bindings = {
    AUTH_ORIGIN: origin, OWNER_EMAIL: 'owner@example.test', SESSION_SECRET: crypto.randomUUID(),
    INSTALLATION_KEY: sha(crypto.randomUUID()),
    RER_AGENT_INSTALLER_KEYS: JSON.stringify({ fixture: await crypto.subtle.exportKey('jwk', keys.publicKey) }),
  }
  async function start() {
    const root = resolve('dist/server')
    const assets = (await readdir(join(root, 'assets'))).filter(file => file.endsWith('.js'))
    const scripts = ['index.js', ...assets.map(file => 'assets/' + file)]
    await worker?.dispose()
    worker = new Miniflare(convertV4MiniflareOptions({
      upstream: origin, cf: false, unsafeLocalExplorer: false, telemetry: { enabled: false },
      modulesRoot: root, modules: scripts.map(path => ({ type: 'ESModule', path: join(root, path) })),
      compatibilityDate: '2026-09-08', compatibilityFlags: ['nodejs_compat'],
      d1Databases: ['DB'], resourcePersistencePath: dir, bindings,
      outboundService: () => new Response(null, { status: 403 }),
    }))
    await worker.ready
  }
  await start()
  const db = await worker.getD1Database('DB')
  const migrate = async file => {
    const sql = await readFile(join('migrations/core', file), 'utf8')
    await db.batch(unstable_splitSqlQuery(sql).map(statement => db.prepare(statement)))
  }
  const migrations = (await readdir('migrations/core')).filter(file => file.endsWith('.sql')).sort()
  const upgrade = '0032_managed_origin.sql'
  for (const file of migrations.filter(file => file < upgrade)) await migrate(file)
  await db.prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
    VALUES('owner-native','owner@example.test','Synthetic owner','owner','active',1)`).run()
  await db.prepare("INSERT INTO oa_bootstrap VALUES(1,'owner-native',1)").run()
  const session = randomBytes(32).toString('base64url')
  await db.prepare(`INSERT INTO oa_sessions(id,token_hash,operator_id,operator_version,kind,created_at,expires_at)
      VALUES('fixture',?,'owner-native',1,'native',?,?)`)
    .bind(await hashToken(bindings.SESSION_SECRET, 'session', session), Date.now(), Date.now() + 600000).run()
  const cookie = `__Host-operator_session=${session}`
  const request = (path, { body, method = body ? 'POST' : 'GET', headers = {} } = {}) =>
    worker.dispatchFetch(origin + path, {
      method, headers: { Host: new URL(origin).host, Origin: origin, 'Content-Type': 'application/json', ...headers },
      ...(body && { body: JSON.stringify(body) }),
    })
  const policy = await request('/agents/api/policy', { method: 'PUT', headers: { Cookie: cookie }, body: { document: autonomousPolicy() } })
  assert.equal(policy.status, 200)
  async function authorize(id, scope) {
    const iat = Math.floor(Date.now() / 1000)
    const issued = await request('/api/rer/agent-grants', { body: { request: await signJws(keys.privateKey, 'fixture', INSTALLER_GRANT_TYPE, {
      v: 1, aud: origin + '/api/rer/agent-grants', job: 'muslin-studio',
      scope, agent: { id, name: 'Media agent' },
      expires_in: 3600, iat, exp: iat + 30, jti: crypto.randomUUID(),
    }) } })
    assert.equal(issued.status, 201)
    return (await issued.json()).grant.token
  }
  const token = await authorize('media-agent', 'studio:read studio:edit studio:rights studio:delivery studio:removal')
  const reader = await authorize('read-agent', 'studio:resource:placement')

  let next = 0
  async function tool(action, payload) {
    const response = await request('/mcp', {
      headers: { Authorization: `Bearer ${token}` },
      body: { jsonrpc: '2.0', id: ++next, method: 'tools/call',
        params: { name: `muslin.${action}`, arguments: { payload, idempotency_key: `${action}-${next}` } } },
    })
    assert.ok(response.status < 500, action + ' failed with HTTP ' + response.status)
    const reply = await response.json()
    const error = reply.result?._meta?.['com.runeditrun/error'] ?? reply.error?.data
    assert.equal(error, undefined, action + ' ' + error?.code)
    return reply.result.structuredContent
  }
  async function resource(id, auth = reader) {
    const response = await request('/mcp', {
      headers: { Authorization: `Bearer ${auth}` },
      body: { jsonrpc: '2.0', id: ++next, method: 'resources/read', params: { uri: 'muslin://placement/' + id } },
    })
    const reply = await response.json()
    if (auth === token) {
      assert.equal(response.status, 403)
      assert.equal(reply.error.data.code, 'insufficient_scope')
      assert.equal(reply.result, undefined)
      return
    }
    return JSON.parse(reply.result.contents[0].text)
  }

  const png = new PNG({ width: 36, height: 32 })
  for (let i = 0; i < png.data.length; i += 4) png.data.set([(i / 4 % 36) * 7, 127, 11, 255], i)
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
    publishers: [origin], purposes: ['Launch'], audiences: ['Public'], territories: ['Worldwide'], edits: ['crop', 'text'],
  })
  const withdraw = grantId => tool('rights.record_withdrawal', { grantId, channel: 'website', reason: 'Fixture ended' })
  const original = await tool('variant.make', {
    assetId, briefId: brief.id, channel: 'website', publisher: origin, purpose: 'Launch', territory: 'Worldwide', format: 'landscape', alt: 'Swatch',
  })
  const publish = destination => tool('placement.publish', {
    cutId: original.id, destination, controller: 'Desk', campaignId: 'spring', utm: { utm_source: 'desk' },
  })
  const inspect = async placement => (await resource(placement.id)).originDelivery
  const read = async (placement, cut, tag) => {
    const response = await request(placement.url, { headers: tag ? { 'If-None-Match': tag } : {} })
    assert.equal(response.status, cut ? 200 : 304)
    const bytes = Buffer.from(await response.arrayBuffer())
    if (cut) assert.equal(sha(bytes), cut.digest)
    else assert.equal(bytes.length, 0)
    return response.headers.get('etag')
  }

  // Serving survives an older schema. Reopening the placement after upgrade
  // must not manufacture a publication marker or backfill a GET.
  const legacy = await publish('Legacy')
  await read(legacy, original)
  assert.deepEqual(await inspect(legacy), { status: 'unavailable' })
  for (const file of migrations.filter(file => file >= upgrade)) await migrate(file)
  assert.equal((await publish('Legacy')).id, legacy.id)
  assert.deepEqual((await inspect(legacy)).revisions, [{ revision: 1, coverage: 'unknown', days: null }])
  await read(legacy, original)
  const [partial] = (await inspect(legacy)).revisions
  assert.equal(partial.coverage, 'partial')
  assert.equal(partial.days[0].get200, 1)

  const home = await publish('Home'), other = await publish('Other')
  const swap = (cutId, expectedRevision) => tool('placement.publish', { placementId: home.id, expectedRevision, cutId })
  const found = await tool('placement.find', { assetId })
  assert.equal(found.items.find(item => item.id === home.id).originDelivery, undefined)
  await resource(home.id, token)
  const empty = await inspect(home)
  assert.equal(empty.status, 'recordedOnly')
  const [{ days: [day] }] = empty.revisions
  assert.deepEqual(day, { utcDay: home.createdAt.slice(0, 10), get200: 0, get304: 0 })
  const editor = { headers: { Cookie: cookie } }
  await request(home.url, { method: 'HEAD' })
  assert.equal((await request(home.url, editor)).status, 200)
  assert.equal((await request('/api/studio/preview/' + original.id, editor)).status, 200)
  await read(other, original)
  assert.deepEqual(await inspect(home), empty)

  const tag = await read(home, original)
  await Promise.all(Array.from({ length: 12 }, (_, i) =>
    i % 3 ? read(home, original) : read(home, null, 'W/' + tag)))
  const revised = await tool('project.edit', { cutId: original.id, hook: 'New colours' })
  assert.equal((await swap(revised.id, 1)).url, home.url)
  const currentTag = await read(home, revised, tag)
  await read(home, null, currentTag)
  await start()
  const link = await resource(home.id)
  assert.equal((await swap(link.history[0].cutId, 2)).revision, 3)
  await read(home, original, currentTag)

  const totals = delivery => delivery.revisions.map(({ revision, coverage, days }) => {
    assert.equal(coverage, 'fromPublication')
    return [revision, days.reduce((n, d) => n + d.get200, 0), days.reduce((n, d) => n + d.get304, 0)]
  })
  const observed = await inspect(home)
  assert.deepEqual(totals(observed), [[1, 9, 4], [2, 1, 1], [3, 1, 0]])
  assert.deepEqual(observed.revisions.slice(0, 2), link.originDelivery.revisions)
  const independent = await inspect(other)
  assert.deepEqual(totals(independent), [[1, 1, 0]])
  await tool('placement.remove', { placementId: other.id })
  assert.equal((await request(other.url)).status, 410)
  assert.deepEqual(await inspect(other), independent)
  await withdraw(grant.id)
  assert.equal((await request(home.url, { headers: { 'If-None-Match': tag } })).status, 410)
  assert.deepEqual(await inspect(home), observed)
})
