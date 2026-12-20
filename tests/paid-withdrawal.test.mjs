import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
  const writes = []
  const live = new Map()
  const state = { dropNextAck: false, failNextRead: false, confirmRemoval: false, uploads: 0, removals: 0 }
  async function handle(url, init) {
    if (new URL(url).pathname.startsWith('/live/')) {
      return live.has(url) ? new Response(live.get(url)) : new Response(null, { status: 410 })
    }
    const match = /^\/v1\/deliveries\/([A-Za-z0-9_-]+)(\/removal)?$/.exec(new URL(url).pathname)
    assert.ok(match, url)
    const headers = new Headers(init.headers)
    assert.equal(headers.get('authorization'), 'Bearer synthetic-controller')
    const [, id, removal] = match
    if (init.method === 'PUT') writes.push(id + (removal ?? ''))
    const binding = {
      schema: 'muslin.receipt.v1', deliveryId: id, revisionId: headers.get('x-muslin-revision'),
      destinationId: headers.get('x-muslin-destination'), controllerId: headers.get('x-muslin-controller'),
      manifestSha256: headers.get('x-muslin-manifest-sha256'),
    }
    if (placed.has(id)) for (const [key, value] of Object.entries(binding)) assert.equal(placed.get(id)[key], value)
    const at = () => new Date().toISOString()
    if (init.method === 'PUT' && !removal) {
      if (!placed.has(id)) {
        const packet = await new Response(init.body).formData()
        const manifest = await packet.get('manifest').text()
        assert.equal(sha(manifest), binding.manifestSha256)
        manifests.set(id, JSON.parse(manifest))
        const predecessor = manifests.get(id).predecessor
        if (predecessor) {
          const prior = placed.get(predecessor.deliveryId)
          assert.equal(prior.status, 'placed')
          assert.deepEqual(predecessor, { deliveryId: prior.deliveryId, revisionId: prior.revisionId,
            manifestSha256: prior.manifestSha256, placementId: prior.placement.id, version: prior.placement.version })
        }
        const bytes = Buffer.from(await packet.get('files').arrayBuffer())
        assert.equal(sha(bytes), manifests.get(id).files[0].sha256)
        live.set(liveUrl(id), bytes)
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
      const { schema, ...target } = binding
      assert.deepEqual(JSON.parse(init.body), target)
      if (state.disconnectRemoval) {
        state.disconnectRemoval = false
        state.failNextRead = true
        throw new TypeError('lost removal before commit')
      }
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
    if (state.wrongVersion === id) return Response.json({ ...entry, placement: { ...entry.placement, version: 'other' } })
    if (entry.status === 'removal_requested' && state.confirmRemoval) {
      live.delete(liveUrl(id))
      placed.set(id, { ...entry, status: 'removed', receiptId: 'rmc' + state.removals, observedAt: at() })
    }
    return Response.json(placed.get(id))
  }
  return { state, manifests, handle, writes, live }
}

async function fixture(t) {
  const dirPath = await mkdtemp(join(tmpdir(), 'muslin-'))
  const dbPath = join(dirPath, 'studio.sqlite')
  let sqlite = new DatabaseSync(dbPath)
  t.after(async () => { sqlite.close(); await rm(dirPath, { recursive: true }) })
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
  t.mock.method(globalThis, 'fetch', (url, init) => {
    assert.equal(new URL(url).origin, controllerOrigin)
    return controller.handle(String(url), init)
  })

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
    scope: 'studio:read studio:edit studio:rights studio:delivery studio:removal studio:resource:placement studio:resource:delivery',
    agent: { id: 'media-agent', name: 'Media agent' }, expires_in: 3600, iat, exp: iat + 30, jti: crypto.randomUUID(),
  }) } })
  assert.equal(issued.status, 201, await issued.clone().text())
  const { grant: { token } } = await issued.json()

  let next = 0
  async function call(action, payload, key) {
    const response = await request('/mcp', {
      headers: { Authorization: `Bearer ${token}` },
      body: { jsonrpc: '2.0', id: ++next, method: 'tools/call',
        params: { name: `muslin.${action}`, arguments: { payload, idempotency_key: key ?? `${action}-${next}` } } },
    })
    assert.ok(response.status < 500, action + ' failed with HTTP ' + response.status)
    const reply = await response.json()
    return { error: reply.result?._meta?.['com.runeditrun/error'] ?? reply.error?.data, result: reply.result?.structuredContent }
  }
  return {
    controller, view: (path, headers) => request(path, { headers }),
    restart() {
      sqlite.close()
      sqlite = new DatabaseSync(dbPath)
      env.DB = d1(sqlite)
    },
    async resource(uri) {
      const response = await request('/mcp', {
        headers: { Authorization: `Bearer ${token}` },
        body: { jsonrpc: '2.0', id: ++next, method: 'resources/read', params: { uri } },
      })
      return JSON.parse((await response.json()).result.contents[0].text)
    },
    async tool(action, payload, key) {
      const { error, result } = await call(action, payload, key)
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

async function campaignFixture(t) {
  const f = await fixture(t)
  const { live, writes, state } = f.controller
  const image = new PNG({ width: 36, height: 32 })
  image.data.fill(187)
  const { id: assetId } = await f.tool('asset.ingest', {
    name: 'swatch.png', mime: 'image/png', origin: 'company', bytesBase64: PNG.sync.write(image).toString('base64'),
    source: 'Synthetic swatch', rightsRef: 'Fixture terms',
  })
  const grant = await f.tool('rights.record_evidence', {
    assetId, holder: 'Example', terms: 'Launch', evidence: 'Fixture terms', channels: ['paid'],
    publishers: [origin], purposes: ['Launch'], audiences: ['Public'], territories: ['Worldwide'],
    edits: ['crop', 'text'], handoffs: ['ads/ad_controller', 'ads-retarget/ad_controller'],
  })
  const brief = await f.tool('brief.save', {
    brand: 'Example', product: 'Swatch', colour: '#691948', audience: 'Public', channel: 'paid', purpose: 'Launch',
    claimEvidence: 'Fixture', hook: 'Spring colours', cta: 'See colours',
  })
  const make = format => f.tool('variant.make', {
    assetId, briefId: brief.id, channel: 'paid', publisher: origin, purpose: 'Launch', territory: 'Worldwide', format, alt: 'Swatch',
  })
  const packet = (deliveryId, cut, predecessorDeliveryId) => ({
    deliveryId, cutId: cut.id, provider: true, recipientId: 'ad_controller', destination: 'ads',
    campaignId: 'launch', utm: { utm_content: cut.format }, ctaUrl: origin + '/try?utm_content=' + cut.format,
    predecessorDeliveryId,
  })
  const send = (deliveryId, key) => f.tool('delivery.send', { deliveryId }, key)
  const find = async () => (await f.tool('placement.find', { assetId })).items
  const square = await make('square')
  const old = await make('portrait')
  for (const [id, cut] of [['tile', square], ['spring', old]]) {
    await f.tool('delivery.prepare', packet(id, cut))
    assert.equal((await send(id)).handoff.status, 'placed')
  }
  const revised = await f.tool('project.edit', { cutId: old.id, hook: 'Summer colours' })
  assert.notEqual(revised.digest, old.digest)
  const inspect = id => f.resource('muslin://placement/delivery_' + id)
  const checkLive = async expected => {
    assert.equal(live.size, Object.keys(expected).length)
    const observed = []
    for (const [id, cut] of Object.entries(expected)) {
      const { width, height, digest: sha256 } = cut
      const copy = await opened(await fetch(liveUrl(id)))
      assert.deepEqual(copy, { status: 200, sha256, width, height })
      observed.push({ id: 'ad-' + id, bytes: live.get(liveUrl(id)).length, sha256: copy.sha256 })
    }
    t.diagnostic(JSON.stringify({ writes, live: observed }))
  }
  const retire = { deliveryId: 'spring', replacementDeliveryId: 'summer' }
  const proposal = packet('summer', revised, 'spring')
  return { f, writes, state, grant, square, old, revised, packet, inspect, send, find, checkLive, retire, proposal }
}

test('refresh one controller placement, reconcile after restart and roll back the exact bytes', async t => {
  const { f, writes, state, grant, square, old, revised, packet, inspect, send, find,
    checkLive, retire, proposal } = await campaignFixture(t)
  const original = await inspect('spring')
  const conflict = await f.refused('delivery.prepare', packet('spring', revised))
  assert.equal(conflict.code, 'delivery_conflict')
  assert.match(conflict.reason, /new delivery ID/)
  for (const input of [packet('summer', revised, 'tile'), { ...proposal, destination: 'ads-retarget' }]) {
    assert.equal((await f.refused('delivery.prepare', input)).code, 'delivery_predecessor_mismatch')
  }
  const prepared = await f.tool('delivery.prepare', proposal)
  assert.equal((await f.tool('delivery.prepare', proposal)).manifestSha256, prepared.manifestSha256)
  for (const change of [{ predecessorDeliveryId: undefined }, { recipientId: 'other' }, { campaignId: 'another' }]) {
    assert.equal((await f.refused('delivery.prepare', { ...proposal, ...change })).code, 'delivery_conflict')
  }
  assert.equal((await inspect('spring')).replacements[0].status, 'prepared')
  await checkLive({ tile: square, spring: old })

  state.dropNextAck = state.failNextRead = true
  const attempted = await send('summer', 'summer-send')
  assert.equal(attempted.handoff.status, 'unknown')
  f.restart()
  assert.deepEqual(await send('summer', 'summer-send'), attempted)
  assert.equal((await f.refused('placement.remove', retire)).code, 'delivery_replacement_unconfirmed')
  assert.equal((await f.refused('placement.remove', { deliveryId: 'spring' })).code, 'delivery_replacement_pending')
  assert.equal((await inspect('spring')).supersededBy, undefined)
  assert.equal((await f.view('/permission/spring')).status, 200)
  await checkLive({ tile: square, spring: old, summer: revised })
  const result = await f.tool('placement.reconcile', { deliveryId: 'summer' })
  assert.equal(result.handoff.status, 'placed')
  assert.deepEqual(f.controller.manifests.get('summer').predecessor, {
    deliveryId: 'spring', revisionId: old.id, manifestSha256: original.receipt.manifestSha256,
    placementId: 'ad-spring', version: 'v1',
  })
  assert.deepEqual((await inspect('summer')).predecessor, prepared.manifest.predecessor)
  assert.equal((await f.refused('placement.remove', { ...retire, deliveryId: 'tile' })).code, 'delivery_predecessor_mismatch')
  state.wrongVersion = 'summer'
  assert.equal((await f.refused('placement.remove', retire)).code, 'delivery_replacement_unconfirmed')
  state.wrongVersion = false
  await f.tool('placement.reconcile', { deliveryId: 'summer' })
  assert.deepEqual(writes, ['tile', 'spring', 'summer'])

  assert.equal((await f.tool('placement.remove', retire)).removal.status, 'requested')
  assert.equal((await inspect('spring')).supersededBy, undefined)
  f.restart()
  state.confirmRemoval = true
  const confirmed = await f.tool('placement.reconcile', { deliveryId: 'spring' })
  assert.equal(confirmed.removal.status, 'provider_confirmed')
  assert.equal(confirmed.supersededBy, 'summer')
  assert.equal((await f.view('/permission/spring')).status, 404)
  await f.tool('placement.remove', retire)
  await send('summer')
  assert.deepEqual(writes, ['tile', 'spring', 'summer', 'spring/removal'])
  assert.equal((await fetch(original.url)).status, 410)
  await checkLive({ tile: square, summer: revised })
  const retired = await inspect('spring')
  assert.deepEqual(retired.receipt, original.receipt)
  assert.equal(retired.supersededBy, 'summer')
  assert.equal(retired.removalReceipt.placement.id, 'ad-spring')
  assert.equal((await f.resource('muslin://delivery/spring')).supersededBy, 'summer')
  assert.equal((await f.refused('delivery.prepare', packet('spring', old))).code, 'delivery_removal_started')

  // A tombstone is permanent. Restore the original cut with a new delivery binding.
  const restore = { deliveryId: 'autumn', cutId: old.id, predecessorDeliveryId: 'summer',
    provider: true, destination: 'ads', recipientId: 'ad_controller' }
  const rollback = { deliveryId: 'summer', replacementDeliveryId: 'autumn' }
  for (let attempt = 0; attempt < 2; attempt++) {
    await f.tool('delivery.prepare', restore)
    await send('autumn')
    assert.equal((await f.tool('placement.remove', rollback)).removal.status, 'provider_confirmed')
    f.restart()
  }
  assert.deepEqual(writes, ['tile', 'spring', 'summer', 'spring/removal', 'autumn', 'summer/removal'])
  assert.equal((await fetch(liveUrl('summer'))).status, 410)
  await checkLive({ tile: square, autumn: old })
  const uses = await find()
  assert.equal(uses.length, 4)
  const restored = uses.find(p => p.deliveryId === 'autumn')
  assert.deepEqual([restored.grantIds, restored.campaignId, restored.utm, restored.ctaUrl, restored.predecessor.deliveryId],
    [[grant.id], original.campaignId, original.utm, original.ctaUrl, 'summer'])
  assert.equal((await inspect('summer')).supersededBy, 'autumn')
  assert.equal((await inspect('tile')).replacements.length, 0)
})

test('an interrupted retirement needs current evidence, while withdrawal still removes each affected copy', async t => {
  const { f, writes, state, grant, proposal, send, retire, inspect } = await campaignFixture(t)
  await f.tool('delivery.prepare', proposal)
  assert.equal((await f.refused('delivery.prepare', { ...proposal, deliveryId: 'duplicate' })).code, 'delivery_replacement_pending')
  state.failNextRead = true
  assert.equal((await send('summer')).handoff.status, 'acknowledged')
  assert.equal((await f.refused('placement.remove', retire)).code, 'delivery_replacement_unconfirmed')
  await f.tool('placement.reconcile', { deliveryId: 'summer' })
  state.disconnectRemoval = true
  assert.equal((await f.tool('placement.remove', retire)).removal.status, 'unknown')
  f.restart()
  assert.equal((await f.refused('placement.remove', { deliveryId: 'summer' })).code, 'delivery_retirement_pending')
  state.wrongVersion = 'summer'
  assert.equal((await f.refused('placement.reconcile', { deliveryId: 'spring' })).code, 'delivery_replacement_unconfirmed')
  assert.deepEqual(writes, ['tile', 'spring', 'summer', 'spring/removal'])
  assert.equal((await inspect('spring')).supersededBy, undefined)

  state.wrongVersion = false
  state.confirmRemoval = true
  const ended = await f.tool('rights.record_withdrawal', { grantId: grant.id, channel: 'paid', reason: 'Fixture grant ended' })
  assert.deepEqual(ended.pending.sort(), ['delivery_spring', 'delivery_summer', 'delivery_tile'])
  for (const deliveryId of ['spring', 'summer', 'tile']) {
    const { removal, supersededBy } = await f.tool('placement.reconcile', { deliveryId })
    assert.equal(removal.status, 'provider_confirmed')
    assert.equal(supersededBy, undefined)
  }
  assert.deepEqual(writes.slice(4), ['spring/removal', 'summer/removal', 'tile/removal'])
  assert.equal(f.controller.live.size, 0)
})

test('managed cut refresh and undo keep one URL, revalidate bytes and leave controller copies alone', async t => {
  const { f, writes, old, revised, square, find, inspect } = await campaignFixture(t)
  const controller = await inspect('spring')
  const grant = await f.tool('rights.record_evidence', {
    assetId: old.use.assetIds[0], holder: 'Example', terms: 'Web preview', evidence: 'Fixture terms',
    channels: ['website'], publishers: [origin], purposes: ['Launch'], audiences: ['Public'],
    territories: ['Worldwide'], edits: ['crop', 'text'], placements: ['Home'],
  })
  const web = cut => f.tool('project.edit', { cutId: cut.id, channel: 'website' })
  const original = await web(old), updated = await web(revised)
  const publish = (payload, key) => f.tool('placement.publish', payload, key)
  const home = await publish({ cutId: original.id, destination: 'Home', controller: 'Desk', campaignId: 'spring' })
  const tile = await publish({ cutId: square.id, destination: 'Tile', controller: 'Desk' })
  const read = tag => f.view(home.url, tag ? { 'If-None-Match': tag } : {})
  assert.equal((await find()).length, 4)
  const before = await read()
  const etag = before.headers.get('etag')
  assert.equal(etag, '"' + original.digest + '"')
  assert.equal((await opened(before)).sha256, original.digest)
  assert.equal((await read(etag)).status, 304)
  const edit = { placementId: home.id, expectedRevision: home.revision, cutId: updated.id }
  await f.refused('placement.publish', { ...edit, placementId: controller.id })
  await f.refused('placement.publish', { ...edit, cutId: (await web(square)).id })
  const changed = await publish(edit, 'refresh-home')
  assert.deepEqual([changed.id, changed.url, changed.revision, changed.campaignId], [home.id, home.url, 2, 'spring'])
  f.restart()
  assert.deepEqual(await publish(edit, 'refresh-home'), changed)
  assert.equal((await f.refused('placement.publish', edit)).code, 'revision_conflict')
  const after = await read(etag)
  const currentTag = after.headers.get('etag')
  assert.equal((await opened(after)).sha256, updated.digest)
  assert.equal((await read(currentTag)).status, 304)
  const link = await f.resource('muslin://placement/' + home.id)
  assert.deepEqual(link.history.map(r => r.digest), [original.digest, updated.digest])
  const undo = await publish({ placementId: link.id, cutId: link.history[0].cutId, expectedRevision: link.revision })
  assert.equal((await opened(await read(currentTag))).sha256, original.digest)
  assert.equal((await f.refused('placement.publish', edit)).code, 'revision_conflict')
  await publish({ ...edit, expectedRevision: undo.revision })
  assert.equal((await find()).length, 4)
  const result = await f.tool('rights.record_withdrawal', { grantId: grant.id, channel: 'website', reason: 'Preview ended' })
  assert.deepEqual(result.affected.map(p => [p.id, p.cutId, p.status]), [[home.id, updated.id, 'blocked']])
  assert.equal((await read(currentTag)).status, 410)
  assert.equal((await opened(await f.view(tile.url))).sha256, square.digest)
  const newTile = await f.tool('project.edit', { cutId: square.id, hook: 'Another tile' })
  await f.tool('placement.remove', { placementId: tile.id })
  await f.refused('placement.publish', { placementId: tile.id, cutId: newTile.id, expectedRevision: 1 })
  assert.equal((await f.view(tile.url)).status, 410)
  assert.deepEqual(await inspect('spring'), controller)
  assert.deepEqual(writes, ['tile', 'spring'])
})

test('trace the authorized managed cut at a campaign time and reopen that exact revision', async t => {
  const f = await fixture(t)
  const png = new PNG({ width: 36, height: 32 })
  for (let i = 0; i < png.data.length; i += 4) png.data.set([(i / 4 % 36) * 7, 127, 11, 255], i)
  const { id: assetId } = await f.tool('asset.ingest', {
    name: 'swatch.png', mime: 'image/png', origin: 'company', bytesBase64: PNG.sync.write(png).toString('base64'),
    source: 'Synthetic gradient', rightsRef: 'Fixture terms',
  })
  const brief = await f.tool('brief.save', {
    brand: 'Example', product: 'Swatch', colour: '#691948', audience: 'Public', channel: 'website', purpose: 'Launch',
    claimEvidence: 'Fixture', hook: 'Spring colours', cta: 'See colours',
  })
  const grant = () => f.tool('rights.record_evidence', {
    assetId, holder: 'Example', terms: 'Website', evidence: 'Fixture terms', channels: ['website'],
    publishers: [origin], purposes: ['Launch'], audiences: ['Public'], territories: ['Worldwide'], edits: ['crop', 'text'],
  })
  const withdraw = grantId => f.tool('rights.record_withdrawal', { grantId, channel: 'website', reason: 'Fixture ended' })
  const make = format => f.tool('variant.make', {
    assetId, briefId: brief.id, channel: 'website', publisher: origin, purpose: 'Launch', territory: 'Worldwide', format, alt: 'Swatch',
  })
  const publish = cut => f.tool('placement.publish', {
    cutId: cut.id, destination: 'Home', controller: 'Desk', campaignId: 'spring', utm: { utm_source: 'desk' },
  })
  const first = await grant()
  const original = await make('landscape')
  const home = await publish(original)
  const second = await grant()
  const edit = x => f.tool('project.edit', { cutId: original.id, crop: { x, y: 0, width: 0.5, height: 1 } })
  const left = await edit(0), right = await edit(0.5)
  const change = (cutId, expectedRevision) => ({ placementId: home.id, cutId, expectedRevision })
  const refresh = () => f.tool('placement.publish', change(left.id, 1), 'left-crop')
  const campaign = await refresh()
  const check = async (link, cut) => {
    assert.deepEqual(await opened(await f.view(link.url)), {
      status: 200, sha256: cut.digest, width: cut.width, height: cut.height,
    })
  }
  await check(home, left)
  const latest = await f.tool('placement.publish', change(right.id, 2))
  await check(home, right)
  await grant()
  const square = await make('square'), tile = await publish(square)
  f.restart()
  assert.deepEqual(await refresh(), campaign)
  const inspect = link => f.resource('muslin://placement/' + link.id)
  const before = await inspect(home)
  await withdraw(first.id)
  const items = (await f.tool('placement.find', { assetId })).items
  assert.equal(items.length, 2)
  const link = items.find(p => p.id === home.id)
  assert.deepEqual(link.history, (await inspect(home)).history)
  assert.deepEqual(link.history.map(r => r.authorization), before.history.map(r => r.authorization))
  assert.deepEqual(link.history.map(r => [r.cutId, r.digest, r.grantIds, r.format, r.width, r.height, r.briefId]),
    [original, left, right].map(c => [c.id, c.digest, c.grantIds, c.format, c.width, c.height, brief.id]))
  assert.deepEqual(link.history.map(r => r.rightsNow.allowed), [false, true, true])
  assert.deepEqual(link.history.map(r => r.selectedUntil), [campaign.changedAt, latest.changedAt, null])
  const [selected] = link.history.filter(({ authorization: a }) =>
    a.from <= campaign.changedAt && (!a.until || campaign.changedAt < a.until))
  assert.deepEqual(selected.authorization, { from: campaign.changedAt, until: latest.changedAt,
    endedBy: 'superseded', grantIdsAtStart: left.grantIds })
  assert.deepEqual(selected.rightsNow.grantIds, [second.id])
  assert.deepEqual((await f.tool('job.status', { jobId: selected.cutId })).crop, left.crop)
  await f.refused('placement.publish', change(original.id, link.revision))
  const undo = await f.tool('placement.publish', change(selected.cutId, link.revision))
  assert.equal(undo.revision, 4)
  await check(home, left)

  const { event } = await withdraw(second.id)
  assert.equal((await f.view(home.url, { 'If-None-Match': '"' + left.digest + '"' })).status, 410)
  await f.refused('job.status', { jobId: selected.cutId })
  await check(tile, square)
  const remove = link => f.tool('placement.remove', { placementId: link.id })
  const retired = await remove(tile)
  await remove(tile)
  await remove(home)
  f.restart()
  const ended = await inspect(home), sibling = await inspect(tile)
  assert.equal(ended.status, 'removed')
  assert.deepEqual(ended.history[1].authorization, selected.authorization)
  assert.deepEqual(ended.history[3].authorization, { from: undo.changedAt, until: event.at,
    endedBy: 'rights', grantIdsAtStart: [second.id] })
  assert.equal(ended.history[3].selectedUntil, ended.removedAt)
  assert.equal(sibling.history.length, 1)
  const [only] = sibling.history
  assert.deepEqual([only.format, only.width, only.height], ['square', square.width, square.height])
  assert.deepEqual([only.authorization.endedBy, only.authorization.until, only.rightsNow.allowed],
    ['removed', retired.createdAt, true])
  assert.equal((await f.view(tile.url)).status, 410)
})
