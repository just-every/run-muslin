import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { PNG } from 'pngjs'
import { studioResponse } from '../src/studio/routes.ts'
import { INSTALLER_GRANT_TYPE } from '../src/modules/agent-door/index.ts'
import { hashToken } from '../src/modules/operator-auth/crypto.mjs'
import { autonomousPolicy, signJws } from './agent-crypto.mjs'

// One redistributable source through the agent door and the native studio:
// two channel files, every placement traced, paid use withdrawn while the
// website copy keeps serving. Only the ad controller's HTTPS edge is faked.

const origin = 'https://muslin.example.com'
const controllerOrigin = 'https://publisher.example.com'
const liveUrl = id => controllerOrigin + '/live/' + id + '?utm_source=desk&utm_campaign=launch'
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

function d1(sqlite) {
  const result = (results, changes = 0) => ({ results, success: true, meta: { changes } })
  function prepare(sql, params = []) {
    return {
      bind: (...values) => prepare(sql, values.map(v => v instanceof ArrayBuffer ? new Uint8Array(v) : v)),
      async first(column) {
        const row = sqlite.prepare(sql).get(...params)
        return (column === undefined ? row : row?.[column]) ?? null
      },
      async raw() {
        const stmt = sqlite.prepare(sql)
        stmt.setReturnArrays(true)
        return stmt.all(...params)
      },
      async all() { return result(sqlite.prepare(sql).all(...params)) },
      execute() {
        const rows = sqlite.prepare(sql).all(...params)
        return result(rows, sqlite.prepare('SELECT changes() AS n').get().n)
      },
      async run() { return this.execute() },
    }
  }
  return {
    prepare,
    withSession() { return this },
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE')
      try {
        const results = statements.map(statement => statement.execute())
        sqlite.exec('COMMIT')
        return results
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
  }
}

// The configured ad controller: one idempotent placement per delivery ID. It can
// lose one acknowledgement and one readback, and holds removal at "requested"
// until its own readback confirms it.
function adController() {
  const placed = new Map()
  const manifests = new Map()
  const state = { dropNextAck: false, failNextRead: false, confirmRemoval: false, uploads: 0, removals: 0 }
  async function handle(url, init) {
    const match = /^\/v1\/deliveries\/([A-Za-z0-9_-]+)(\/removal)?$/.exec(new URL(url).pathname)
    assert.ok(match, url)
    const headers = new Headers(init.headers)
    assert.equal(headers.get('authorization'), 'Bearer synthetic-controller')
    const [, id, removal] = match
    const binding = {
      schema: 'muslin.receipt.v1', deliveryId: id, revisionId: headers.get('x-muslin-revision'),
      destinationId: headers.get('x-muslin-destination'), controllerId: headers.get('x-muslin-controller'),
      manifestSha256: headers.get('x-muslin-manifest-sha256'),
    }
    const at = () => new Date().toISOString()
    if (init.method === 'PUT' && !removal) {
      if (!placed.has(id)) {
        const packet = await new Response(init.body).formData()
        manifests.set(id, JSON.parse(await packet.get('manifest').text()))
        state.uploads++
        placed.set(id, { ...binding, status: 'placed', placement: { id: 'ad-' + id.slice(0, 8), version: 'v1', url: liveUrl(id) },
          receiptId: 'r' + state.uploads, observedAt: at() })
      }
      if (state.dropNextAck) {
        state.dropNextAck = false
        throw new TypeError('connection reset after the controller committed')
      }
      return Response.json({ ...placed.get(id), status: 'accepted', placement: null })
    }
    if (init.method === 'PUT') {
      state.removals++
      placed.set(id, { ...placed.get(id), status: 'removal_requested', receiptId: 'rm' + state.removals, observedAt: at() })
      return Response.json(placed.get(id))
    }
    if (state.failNextRead) {
      state.failNextRead = false
      throw new TypeError('readback timed out')
    }
    const entry = placed.get(id)
    if (!entry) return Response.json({ ...binding, status: 'absent' })
    if (entry.status === 'removal_requested' && state.confirmRemoval) {
      placed.set(id, { ...entry, status: 'removed', receiptId: 'rmc' + state.removals, observedAt: at() })
    }
    return Response.json(placed.get(id))
  }
  return { state, manifests, handle }
}

async function fixture(t) {
  const sqlite = new DatabaseSync(':memory:')
  t.after(() => sqlite.close())
  const dir = new URL('../migrations/core/', import.meta.url)
  for (const file of (await readdir(dir)).sort()) if (file.endsWith('.sql')) sqlite.exec(await readFile(new URL(file, dir), 'utf8'))
  sqlite.exec(`
    INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
      VALUES('owner-native','owner@example.test','Synthetic owner','owner','active',1);
    INSERT INTO oa_bootstrap VALUES(1,'owner-native',1);
  `)
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const env = {
    DB: d1(sqlite), AUTH_ORIGIN: origin, OWNER_EMAIL: 'owner@example.test', SESSION_SECRET: crypto.randomUUID(),
    INSTALLATION_KEY: sha(crypto.randomUUID()),
    RER_AGENT_INSTALLER_KEYS: JSON.stringify({ fixture: await crypto.subtle.exportKey('jwk', keys.publicKey) }),
    MUSLIN_DELIVERY: JSON.stringify(['ads', 'ads-retarget'].map(id => ({
      id, controllerId: 'ad_controller', mode: 'provider', baseUrl: controllerOrigin + '/v1/', bearerToken: 'synthetic-controller',
    }))),
  }
  const session = randomBytes(32).toString('base64url')
  sqlite.prepare(`INSERT INTO oa_sessions(id,token_hash,operator_id,operator_version,kind,created_at,expires_at)
      VALUES('fixture',?,'owner-native',1,'native',?,?)`)
    .run(await hashToken(env.SESSION_SECRET, 'session', session), Date.now(), Date.now() + 600000)
  const cookie = `__Host-operator_session=${session}`

  const controller = adController()
  const realFetch = globalThis.fetch
  t.mock.method(globalThis, 'fetch', (url, init) =>
    String(url).startsWith(controllerOrigin + '/') ? controller.handle(String(url), init) : realFetch(url, init))

  const request = (path, { body, method = body ? 'POST' : 'GET', headers = {} } = {}) =>
    studioResponse(new Request(new URL(path, origin), {
      method, headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
      ...(body && { body: JSON.stringify(body) }),
    }), env)

  const policy = await request('/agents/api/policy', { method: 'PUT', headers: { Cookie: cookie }, body: { document: autonomousPolicy() } })
  assert.equal(policy.status, 200)
  const iat = Math.floor(Date.now() / 1000)
  const issued = await request('/api/rer/agent-grants', { body: { request: await signJws(keys.privateKey, 'fixture', INSTALLER_GRANT_TYPE, {
    v: 1, aud: origin + '/api/rer/agent-grants', job: 'muslin-studio',
    scope: 'studio:read studio:edit studio:rights studio:delivery studio:removal studio:resource:placement',
    agent: { id: 'media-agent', name: 'Media agent' }, expires_in: 3600, iat, exp: iat + 30, jti: crypto.randomUUID(),
  }) } })
  assert.equal(issued.status, 201, await issued.clone().text())
  const { grant: { token } } = await issued.json()

  let next = 0
  async function call(action, payload) {
    const response = await request('/mcp', {
      headers: { Authorization: `Bearer ${token}` },
      body: { jsonrpc: '2.0', id: ++next, method: 'tools/call',
        params: { name: `muslin.${action}`, arguments: { payload, idempotency_key: `${action}-${next}` } } },
    })
    const reply = await response.json()
    return { error: reply.result?._meta?.['com.runeditrun/error'] ?? reply.error?.data, result: reply.result?.structuredContent }
  }
  return {
    controller, view: path => request(path),
    async tool(action, payload) {
      const { error, result } = await call(action, payload)
      assert.equal(error, undefined, `${action} refused: ${JSON.stringify(error)}`)
      return result
    },
    async refused(action, payload) {
      const { error } = await call(action, payload)
      assert.ok(error, `${action} was not refused`)
      return error
    },
  }
}

async function opened(response) {
  const bytes = Buffer.from(await response.arrayBuffer())
  const { width, height } = PNG.sync.read(bytes)
  return { status: response.status, sha256: sha(bytes), width, height }
}

test('paid use withdrawn from a redistributable source: queued and managed paid copies stop, outside copies stay open until confirmed, the website copy keeps serving', async t => {
  const f = await fixture(t)
  const found = async id => (await f.tool('placement.find', { assetId: id })).items

  // MEDIA-002: an actual redistributable file from this repository, ingested with its source and rights reference.
  const bytes = await readFile(new URL('../public/apple-touch-icon.png', import.meta.url))
  const licence = await readFile(new URL('../LICENSE', import.meta.url), 'utf8')
  const source = await f.tool('asset.ingest', {
    name: 'apple-touch-icon.png', mime: 'image/png', origin: 'company', bytesBase64: bytes.toString('base64'),
    source: 'just-every/run-muslin public/apple-touch-icon.png', rightsRef: 'just-every/run-muslin LICENSE (MIT)',
  })
  assert.equal(source.digest, sha(bytes))
  assert.equal(source.origin, 'company')

  // PROOF-003: the holder's actual licence text is the recorded terms.
  const grant = await f.tool('rights.record_evidence', {
    assetId: source.id, holder: 'Run Edit Run', terms: licence, evidence: 'MIT LICENSE distributed with just-every/run-muslin',
    channels: ['website', 'paid'], publishers: [origin], purposes: ['Launch'], audiences: ['Public'], territories: ['Worldwide'],
    edits: ['crop', 'text'], handoffs: ['ads/ad_controller', 'ads-retarget/ad_controller'], attribution: 'Copyright (c) 2026 Run Edit Run',
  })
  assert.equal(grant.terms, licence.trim())
  const brief = await f.tool('brief.save', {
    brand: 'Muslin', colour: '#691948', product: 'Studio', audience: 'Public', channel: 'website', purpose: 'Launch',
    claimEvidence: 'Product page', hook: 'Every placement traced', cta: 'Try Muslin',
  })
  const use = { assetId: source.id, briefId: brief.id, publisher: origin, territory: 'Worldwide', purpose: 'Launch' }
  const check = channel => f.tool('rights.check', { ...use, channel, audience: 'Public' })
  assert.equal((await check('paid')).allowed, true)

  // MEDIA-005: a square website tile and a portrait ad from the same original.
  const web = await f.tool('variant.make', { ...use, channel: 'website', format: 'square', alt: 'Muslin mark on a square website tile' })
  const ad = await f.tool('variant.make', { ...use, channel: 'paid', format: 'portrait', hook: 'Know where every image runs', alt: 'Muslin mark in a portrait ad' })
  for (const [cut, width, height] of [[web, 1080, 1080], [ad, 1080, 1920]]) {
    assert.deepEqual([cut.width, cut.height, cut.sourceDigest, cut.grantIds], [width, height, source.digest, [grant.id]])
    assert.equal(cut.disclosure, 'Copyright (c) 2026 Run Edit Run')
  }

  // PROOF-006: each placement by ID. A retried publish returns the same placement.
  const webLink = await f.tool('placement.publish', { cutId: web.id, destination: 'Website home', controller: 'Web team' })
  assert.equal((await f.tool('placement.publish', { cutId: web.id, destination: 'Website home', controller: 'Web team' })).id, webLink.id)
  const adLink = await f.tool('placement.publish', { cutId: ad.id, destination: 'Ad landing creative', controller: 'Growth' })
  const logged = { cutId: ad.id, destination: 'Agency media plan', controller: 'Agency', url: liveUrl('agency'), campaignId: 'spring-paid' }
  await f.refused('placement.record', { ...logged, url: logged.url + '&token=private' })
  const agency = await f.tool('placement.record', logged)
  // Open both files: pixels, digest and the recorded facts agree.
  assert.deepEqual(await opened(await f.view('/share/' + webLink.id)), { status: 200, sha256: web.digest, width: 1080, height: 1080 })
  assert.deepEqual(await opened(await f.view('/share/' + adLink.id)), { status: 200, sha256: ad.digest, width: 1080, height: 1920 })

  // MEDIA-007: the ad goes to the configured ad controller; a second paid copy stays queued.
  const campaign = channel => ({ campaignId: 'spring-' + channel, utm: { utm_source: 'desk', utm_campaign: 'launch', utm_content: channel } })
  const prepare = (destination, cut = ad) => f.tool('delivery.prepare', {
    cutId: cut.id, destination, recipientId: 'ad_controller', provider: true,
    ctaUrl: origin + '/try?utm_content=' + cut.use.channel, ...campaign(cut.use.channel),
  })
  const sent = await prepare('ads')
  const [file] = sent.manifest.files
  assert.deepEqual([file.width, file.height, file.alt, file.sha256], [1080, 1920, 'Muslin mark in a portrait ad', ad.digest])
  assert.deepEqual(sent.manifest.sources.map(item => item.revision), [source.digest])
  assert.equal(sent.manifest.grant.reference, grant.id)
  const queued = await prepare('ads-retarget')

  // The controller commits the upload but the acknowledgement and first readback are lost.
  f.controller.state.dropNextAck = true
  f.controller.state.failNextRead = true
  const deliveryId = sent.manifest.deliveryId
  assert.equal((await f.tool('delivery.send', { deliveryId })).handoff.status, 'unknown')
  // The retry reads the original delivery back instead of uploading again.
  const retried = await f.tool('delivery.send', { deliveryId })
  assert.equal(retried.handoff.status, 'placed')
  assert.equal(f.controller.state.uploads, 1)
  assert.deepEqual(f.controller.manifests.get(deliveryId).files[0].sha256, ad.digest)
  const webDelivery = (await prepare('ads', web)).manifest.deliveryId
  await f.tool('delivery.send', { deliveryId: webDelivery })
  const before = await found(source.id)
  for (const [id, cut] of [[deliveryId, ad], [webDelivery, web]]) {
    const { campaignId, utm } = campaign(cut.use.channel)
    const manifest = f.controller.manifests.get(id)
    assert.deepEqual([manifest.campaignId, manifest.utm], [campaignId, utm])
    const p = before.find(item => item.deliveryId === id)
    assert.deepEqual([p.cutId, p.grantIds, p.url, p.ctaUrl, p.campaignId, p.utm],
      [cut.id, [grant.id], liveUrl(id), manifest.cta.url, campaignId, utm])
  }
  assert.equal(before.filter(p => p.deliveryId === deliveryId).length, 1)
  assert.deepEqual(before.map(p => p.status).sort(), ['available', 'available', 'delivered', 'placed', 'placed'])

  // PROOF-007: withdraw paid use only.
  const withdrawal = await f.tool('rights.record_withdrawal', { grantId: grant.id, channel: 'paid', reason: 'Holder ended paid use' })
  const byId = Object.fromEntries(withdrawal.affected.map(p => [p.id, p]))
  assert.deepEqual(Object.keys(byId).sort(), ['delivery_' + deliveryId, adLink.id, agency.id].sort())
  assert.equal(byId[agency.id].url, logged.url)
  assert.equal(byId['delivery_' + deliveryId].campaignId, logged.campaignId)
  assert.deepEqual([byId[adLink.id].status, byId[agency.id].status], ['blocked', 'removal required'])
  assert.deepEqual([byId['delivery_' + deliveryId].status, byId['delivery_' + deliveryId].removal], ['removal required', 'pending'])
  assert.deepEqual(withdrawal.queued, [{ deliveryId: queued.manifest.deliveryId, cutId: ad.id, destination: 'ads-retarget', status: 'closed_locally' }])
  assert.deepEqual(withdrawal.pending.sort(), ['delivery_' + deliveryId, agency.id].sort())

  // Managed paid serving stops; the website copy and its rights stay as they were.
  assert.equal((await f.view('/share/' + adLink.id)).status, 410)
  assert.deepEqual(await opened(await f.view('/share/' + webLink.id)), { status: 200, sha256: web.digest, width: 1080, height: 1080 })
  assert.equal((await check('website')).allowed, true)
  const paid = await check('paid')
  assert.equal(paid.allowed, false)
  assert.match(paid.reasons.join('\n'), /withdrawn for channel "paid".*Holder ended paid use/)
  // Rechecked at delivery: the queued copy never leaves, and a new paid release is refused with its reason.
  assert.equal((await f.tool('delivery.send', { deliveryId: queued.manifest.deliveryId })).removal.status, 'closed_locally')
  assert.equal(f.controller.state.uploads, 2)
  const refused = await f.refused('delivery.prepare', { cutId: ad.id, destination: 'ads', recipientId: 'ad_controller', provider: true, ctaUrl: origin + '/try' })
  assert.equal(refused.code, 'studio_refused')
  assert.match(refused.reason, /withdrawn for channel "paid"/)

  // The controller acknowledges the removal request; that alone is not a removal.
  const requested = await f.tool('placement.remove', { deliveryId })
  assert.equal(requested.removal.status, 'requested')
  assert.equal((await found(source.id)).find(p => p.deliveryId === deliveryId).status, 'removal required')
  f.controller.state.confirmRemoval = true
  assert.equal((await f.tool('placement.reconcile', { deliveryId })).removal.status, 'provider_confirmed')
  assert.equal(f.controller.state.removals, 1)

  // Only the agency can remove its copy: the agent records its request, not a removal.
  const ask = await f.refused('placement.remove', { placementId: agency.id })
  assert.match(ask.reason, /Ask Agency to remove the copy at Agency media plan/)
  const asked = await f.tool('placement.remove', { placementId: agency.id, request: 'Emailed the agency account lead to pull the portrait ad from the media plan' })
  assert.deepEqual([asked.status, asked.removal], ['removal requested', 'requested'])
  const confirmed = await f.tool('placement.reconcile', { placementId: agency.id, custodianReceipt: 'Agency confirmation: portrait ad removed from all flights' })
  assert.equal(confirmed.placementId, agency.id)

  const after = Object.fromEntries((await found(source.id)).map(p => [p.id, [p.status, p.removal ?? null]]))
  assert.deepEqual(after, {
    [webLink.id]: ['available', null],
    ['delivery_' + webDelivery]: ['placed', null],
    [adLink.id]: ['blocked', null],
    ['delivery_' + deliveryId]: ['removed', 'provider_confirmed'],
    [agency.id]: ['removed', 'custodian_confirmed'],
  })
  console.log(JSON.stringify({ proof: 'MEDIA-002/005/007+PROOF-003/005-007.paid-withdrawal', source: source.digest, web: [web.id, '1080x1080', web.digest], ad: [ad.id, '1080x1920', ad.digest],
    uploads: f.controller.state.uploads, removals: f.controller.state.removals, queued: withdrawal.queued.map(q => q.status), placements: after }))
})
