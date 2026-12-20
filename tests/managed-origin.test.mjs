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
async function fixture(t, extraScopes = []) {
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
  const token = await authorize('media-agent', ['studio:read studio:edit studio:rights studio:delivery studio:removal', ...extraScopes].join(' '))
  const reader = await authorize('read-agent', 'studio:resource:placement')

  let next = 0
  async function tool(action, payload, auth = token, refusal) {
    const response = await request('/mcp', {
      headers: { Authorization: `Bearer ${auth}` },
      body: { jsonrpc: '2.0', id: ++next, method: 'tools/call',
        params: { name: `muslin.${action}`, arguments: { payload, idempotency_key: auth === token ? `${action}-${next}` : undefined } } },
    })
    assert.ok(response.status < 500, action + ' failed with HTTP ' + response.status)
    const reply = await response.json()
    const error = reply.result?._meta?.['com.runeditrun/error'] ?? reply.error?.data
    if (refusal) {
      assert.equal(error?.code, refusal)
      assert.equal(reply.result?.structuredContent, undefined)
      return error
    }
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

  async function upgradeSchema() {
    for (const file of migrations.filter(file => file >= upgrade)) await migrate(file)
  }
  return { cookie, start, request, tool, resource, reader, token, authorize, upgradeSchema }
}

test('managed origin counts follow the served revision through refresh, restart and undo', async t => {
  const { cookie, start, request, tool, resource, token, upgradeSchema } = await fixture(t)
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
  await upgradeSchema()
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

test('managed horizon prioritizes current rights across assets without touching history or GET counts', async t => {
  const { tool, request, resource, reader, authorize, upgradeSchema } = await fixture(t)
  await upgradeSchema()
  const read = await authorize('campaign-agent', 'studio:read')
  const brief = await tool('brief.save', {
    brand: 'Example', product: 'Swatch', colour: '#691948', audience: 'Public', channel: 'website', purpose: 'Launch',
    claimEvidence: 'Fixture', hook: 'Spring colours', cta: 'See colours',
  })
  const grant = (assetId, endsAt) => tool('rights.record_evidence', {
    assetId, holder: 'Example', terms: 'Website', evidence: 'Fixture terms', channels: ['website'],
    publishers: [origin], purposes: ['Launch'], audiences: ['Public'], territories: ['Worldwide'], edits: ['crop', 'text'], endsAt,
  })
  async function issue(format, colour, endsAt) {
    const png = new PNG({ width: 36, height: 32 })
    for (let i = 0; i < png.data.length; i += 4) png.data.set([colour, 127, 11, 255], i)
    const { id } = await tool('asset.ingest', {
      name: format + '.png', mime: 'image/png', origin: 'company', bytesBase64: PNG.sync.write(png).toString('base64'),
      source: 'Synthetic swatch', rightsRef: 'Fixture terms',
    })
    await grant(id, endsAt)
    const cut = await tool('variant.make', {
      assetId: id, briefId: brief.id, channel: 'website', publisher: origin, purpose: 'Launch', territory: 'Worldwide', format, alt: 'Swatch',
    })
    return tool('placement.publish', { cutId: cut.id, destination: format, controller: 'Desk', campaignId: 'spring' })
  }
  const now = Date.now()
  const day = n => new Date(now + n * 86400000).toISOString()
  const horizon = day(7)
  const find = (args = {}, auth = read, refusal) => tool('placement.find', { horizon, ...args }, auth, refusal)
  const home = await issue('landscape', 1, day(2))
  const edge = await issue('square', 2, horizon)
  const laterEnd = new Date(Date.parse(horizon) + 1).toISOString()
  const later = await issue('portrait', 3, laterEnd)
  await tool('placement.record', { cutId: home.cutId, destination: 'Outside', controller: 'Desk', url: 'https://example.org/swatch' })
  const served = await request(home.url)
  assert.equal(sha(Buffer.from(await served.arrayBuffer())), home.digest)
  assert.equal((await request(home.url, { headers: { 'If-None-Match': served.headers.get('etag') } })).status, 304)
  const before = await resource(home.id)
  const { days } = before.originDelivery.revisions[0]
  assert.deepEqual(days.reduce(([ok, cached], d) => [ok + d.get200, cached + d.get304], [0, 0]), [1, 1])
  const page = await find({ limit: 1 })
  assert.equal(page.items.length, 1)
  assert.equal(page.items[0].id, home.id)
  assert.equal(page.total, 2)
  t.diagnostic(JSON.stringify({ asOf: page.asOf, firstEnd: day(2), horizon, laterEnd, replacementEnd: day(9) }))
  const [first] = page.items
  assert.deepEqual([first.status, first.from, first.until, first.width, first.height, first.revision],
    ['upcoming', home.createdAt, day(2), 1920, 1080, 1])
  assert.match(first.reasons.join(), /expired at/)
  assert.equal(first.originDelivery, undefined)
  assert.equal(first.history, undefined)
  const last = await find({ cursor: page.nextCursor, limit: 1 })
  assert.equal(last.nextCursor, null)
  assert.deepEqual(last.items.map(i => [i.id, i.width, i.height, i.until]), [[edge.id, 1080, 1080, horizon]])
  assert.deepEqual(await resource(home.id), before)
  await find({}, reader, 'insufficient_scope')
  for (const args of [{ limit: 0 }, { limit: 51 }, { limit: 1.5 }, { horizon: '2032-02-31T12:00Z' },
    { horizon: '2032-01-01T12:00' }, { cursor: 'bad' }, { assetId: first.assetIds[0] }])
    await find(args, read, 'studio_refused')

  // New terms cannot extend the old cut. The replacement binds both grants.
  await grant(first.assetIds[0], day(9))
  const edited = await tool('project.edit', { cutId: first.cutId, hook: 'Summer colours' })
  assert.equal((await find()).items[0].until, day(2))
  const swap = (cutId, expectedRevision) => tool('placement.publish', { placementId: home.id, cutId, expectedRevision })
  await swap(edited.id, 1)
  await find({ cursor: page.nextCursor }, read, 'studio_refused')
  assert.deepEqual((await find()).items.map(i => i.id), [edge.id])
  const extended = await find({ horizon: day(10) })
  assert.deepEqual(extended.items.map(i => [i.id, i.revision]), [[edge.id, 1], [later.id, 1], [home.id, 2]])
  const replacement = extended.items[2]
  assert.equal(replacement.until, day(9))
  assert.equal(replacement.grantIds.length, 2)
  const job = await tool('job.status', { jobId: replacement.cutId }, read)
  assert.equal(job.digest, replacement.digest)
  assert.equal(replacement.url, home.url)
  const trace = await resource(home.id)
  assert.equal(trace.history[1].cutId, job.id)
  await swap(trace.history[0].cutId, 2)
  const undone = await resource(home.id)
  assert.deepEqual((await find()).items.map(i => [i.id, i.revision, i.until]), [[home.id, 3, day(2)], [edge.id, 1, horizon]])
  assert.deepEqual(await resource(home.id), undone)

  await tool('rights.record_withdrawal', { grantId: edge.grantIds[0], channel: 'website', reason: 'Fixture ended' })
  const [blocked] = (await find()).items
  assert.equal(blocked.id, edge.id)
  assert.equal(blocked.status, 'withdrawn')
  assert.match(blocked.reasons.join(), /Fixture ended/)
  assert.equal((await request(edge.url)).status, 410)
  await tool('placement.remove', { placementId: home.id })
  await tool('placement.publish', { placementId: home.id, expectedRevision: 3, cutId: edited.id }, undefined, 'studio_refused')
  const open = await issue('square', 4)
  const endsAt = new Date(Date.now() + 6000).toISOString()
  const short = await issue('landscape', 5, endsAt)
  const pending = await find()
  assert.equal(pending.retired, 1)
  assert.deepEqual(pending.items.map(i => [i.id, i.status]), [[edge.id, 'withdrawn'], [short.id, 'upcoming'], [open.id, 'unknown']])
  await new Promise(resolve => setTimeout(resolve, Date.parse(endsAt) - Date.now() + 50))
  const expired = (await find()).items.find(i => i.id === short.id)
  assert.deepEqual([expired.allowedNow, expired.status, expired.until], [false, 'expired', endsAt])
  assert.equal((await request(short.url)).status, 410)
  assert.equal((await request(home.url)).status, 410)
})

test('delegated studio recovers documented uses and unpublished work across review and revocation', async t => {
  const { request, cookie, tool, token, authorize, start } = await fixture(t)
  const headers = { Cookie: cookie }
  const owner = (path, body, method) => request('/agents/api/' + path, { headers, body, method })
  async function policy(rule) {
    const document = autonomousPolicy()
    if (rule) document.rules.push({ id: 'company', ...rule })
    if (rule?.do === 'review') document.reviewers = ['sponsor']
    assert.equal((await owner('policy', { document }, 'PUT')).status, 200)
  }
  const png = new PNG({ width: 32, height: 32 })
  png.data.fill(255)
  const { id: assetId } = await tool('asset.ingest', {
    name: 'white.png', mime: 'image/png', origin: 'company', bytesBase64: PNG.sync.write(png).toString('base64'),
    source: 'Synthetic sample', rightsRef: 'Fixture terms',
  })
  const placements = Array.from({ length: 61 }, (_, i) => 'Page ' + i)
  const evidence = {
    assetId, holder: 'Example', terms: 'Website', evidence: 'Fixture terms', channels: ['website'],
    publishers: [origin], purposes: ['Launch'], audiences: ['Public'], territories: ['Worldwide'], edits: ['crop', 'text'],
    placements, attribution: 'Studio', disclosure: 'Demo', endsAt: new Date(Date.now() + 600000).toISOString(),
  }
  const grant = await tool('rights.record_evidence', evidence)
  const inspector = await authorize('rights-reader', 'studio:resource:grant')
  await tool('grant.find', { assetId }, token, 'insufficient_scope')
  const [saved] = (await tool('grant.find', { assetId }, inspector)).items
  assert.deepEqual(saved.placements, placements)
  assert.equal(saved.endsAt, evidence.endsAt)
  assert.equal(saved.id, grant.id)
  const use = { assetId, channel: 'website', publisher: origin, purpose: 'Launch', territory: 'Worldwide', audience: 'Public' }
  assert.equal((await tool('rights.check', use)).allowed, true)
  assert.equal((await tool('rights.check', { ...use, channel: 'paid' })).allowed, false)
  const brief = await tool('brief.save', { ...use, brand: 'Example', product: 'Paper', colour: '#691948',
    claimEvidence: 'Sample sheet', hook: 'White paper', cta: 'See paper' })
  const cut = await tool('variant.make', { ...use, briefId: brief.id, format: 'square', alt: 'Paper' })
  assert.match(cut.disclosure, /Studio/)
  assert.match(cut.disclosure, /Demo/)
  await start()
  const cuts = await tool('cut.find', { assetId })
  assert.deepEqual(cuts.items.map(row => row.id), [cut.id])
  const steps = Array(21).fill(cut.id)
  const tour = await tool('walkthrough.edit', { title: 'Paper', cuts: steps, cta: 'More', href: '/more' })
  assert.deepEqual(tour.cuts, steps)
  const release = { cutId: cut.id, destination: placements.at(-1), controller: 'Desk' }
  await tool('placement.publish', { ...release, destination: 'Unlisted' }, token, 'studio_refused')
  await policy({ class: 'live', do: 'blocked' })
  await tool('placement.publish', release, token, 'policy_blocked')
  await policy({ class: 'live', do: 'approval', approver: ['sponsor'], wait: 'PT1H' })
  const held = await tool('placement.publish', release, token, 'approval_required')
  assert.equal((await tool('placement.find', { assetId })).items.length, 0)
  const path = 'approvals/' + held.approval.id
  const { approval } = await (await owner(path)).json()
  const body = { revision: approval.revision, summary_sha256: approval.summary_sha256 }
  assert.equal((await request('/agents/api/' + path + '/approve', { body, headers: { Authorization: 'Bearer ' + token } })).status, 403)
  assert.equal((await (await owner(path + '/approve', body)).json()).approval.state, 'executed')
  const [link] = (await tool('placement.find', { assetId })).items
  assert.equal((await request(link.url)).status, 200)
  await policy({ class: 'live', do: 'review' })
  const edited = await tool('project.edit', { cutId: cut.id, hook: 'Revised' })
  const change = { placementId: link.id, expectedRevision: 1, cutId: edited.id }
  assert.equal((await tool('placement.publish', change)).revision, 2)
  assert.ok((await (await owner('reviews')).json()).reviews.some(row => row.tool === 'muslin.placement.publish'))
  await policy()
  const undo = { ...change, expectedRevision: 2, cutId: cut.id }
  await owner('pause', { paused: true })
  await tool('placement.publish', undo, token, 'agents_paused')
  await owner('pause', { paused: false })
  assert.equal((await tool('placement.publish', undo)).revision, 3)
  assert.equal((await owner('agents/installer%3Amedia-agent/revoke', {})).status, 200)
  await start()
  const denied = await request('/mcp', { headers: { Authorization: 'Bearer ' + token },
    body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'muslin.placement.remove',
      arguments: { payload: { placementId: link.id }, idempotency_key: 'revoked' } } } })
  assert.equal(denied.status, 401)
  assert.equal(sha(Buffer.from(await (await request(link.url)).arrayBuffer())), cut.digest)
})

test('scoped agent resources resolve real briefs and private request status without invitation material', async t => {
  const { request, tool, authorize } = await fixture(t, ['studio:proof'])
  const reader = await authorize('evidence-reader', 'studio:resource:claim studio:resource:proof-request studio:proof')
  async function read(uri) {
    const response = await request('/mcp', { headers: { Authorization: 'Bearer ' + reader },
      body: { jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri } } })
    const reply = await response.json()
    assert.equal(response.status, 200, reply.error?.data?.code)
    return JSON.parse(reply.result.contents[0].text)
  }
  const brief = await tool('brief.save', { brand: 'Studio', product: 'Paper', colour: '#691948',
    audience: 'Public', channel: 'website', purpose: 'Launch', claimEvidence: 'Sample sheet', hook: 'Paper', cta: 'See paper' })
  assert.deepEqual(await read('muslin://claim/' + brief.id), { briefId: brief.id, claimEvidence: brief.claimEvidence })
  const { requestId } = await tool('proof.request.prepare', { key: 'sample', participant: {
    name: 'Fixture', contact: 'fixture@example.test' }, choices: [], prompts: ['What did you see?'], recordingTerms: 'Private intake' })
  const status = await read('muslin://proof-request/' + requestId)
  assert.equal(status.state, 'prepared')
  assert.equal((await tool('proof.response.read', { requestId }, reader)).response, null)
  await tool('proof.response.read', { requestId, receiptId: 'invented' }, reader, 'not_found')
  assert.doesNotMatch(JSON.stringify(status), /contribute|packet|fixture@example|token/i)
  const { sourceId } = await tool('proof.source.attach', { requestId, key: 'reference', kind: 'unverified', text: 'Sample' })
  const description = await tool('proof.source.describe', { requestId, sourceId }, reader)
  assert.ok(description.gaps.length)
  const history = await tool('proof.rights.inspect', { requestId, subject: { kind: 'source', id: sourceId } }, reader)
  assert.deepEqual(history.records, [])
  assert.equal(history.participant, null)
  assert.equal(history.beforeVersion, null)
})

test('story reads every citation batch and keeps unsupported claims private', async t => {
  const { tool, token, authorize } = await fixture(t, ['studio:proof'])
  const reader = await authorize('proof-reader', 'studio:proof')
  const { requestId } = await tool('proof.request.prepare', { key: 'story', participant: {
    name: 'Fixture', contact: 'fixture@example.test' }, choices: [], prompts: ['What happened?'], recordingTerms: 'Private intake' })
  const { sourceId } = await tool('proof.source.attach', { requestId, key: 'draft', kind: 'unverified', text: 'Sample' })
  const evidence = []
  for (let i = 0; i < 33; i++) {
    const { id, version } = await tool('proof.story.edit', { requestId, sourceId, kind: 'quote', ranges: [{ start: 0, end: 6 }] })
    evidence.push({ id, version, stance: 'supports' })
  }
  const claim = { section: 'use', statement: 'Sample' }
  const draft = { requestId, title: 'Sample', customer: 'Example',
    claims: [{ ...claim, evidence }, ...Array(20).fill(claim)] }
  const { id, version } = await tool('proof.story.edit', draft)
  const saved = await tool('proof.revision.read', { requestId, id, version }, reader)
  assert.equal(saved.material.claims.length, 21)
  assert.equal(saved.material.claims[0].evidence.length, 33)
  assert.deepEqual(saved.material.factual, [])
  evidence[32].version++
  await tool('proof.story.edit', draft, token, 'not_found')
})
