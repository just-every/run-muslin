import assert from 'node:assert/strict'
import { createHash, webcrypto } from 'node:crypto'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { DeliveryService } from '../src/studio/delivery/index.ts'

const origin = 'https://publisher.example.com'
const controllerId = 'fixture_controller'
const testBearer = 'local-fixture-only'
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const ownedRights = {
  version: 'website_basis_v1',
  validUntil: null,
  bindings: [
    { assetId: 'private_asset', assetRevision: 'private_take', grantId: 'private_grant',
      grantRevision: 'grant_v1', speakerId: 'private_speaker' },
  ],
}

function inMemoryLedger() {
  const records = new Map()
  const events = []
  const queues = new Map()
  const files = new Map()
  const persistence = {
    async withDelivery(id, work) {
      const previous = queues.get(id) ?? Promise.resolve()
      const { promise, resolve } = Promise.withResolvers()
      const queue = previous.then(() => promise)
      queues.set(id, queue)
      await previous
      try {
        return await work({
          load: async () => structuredClone(records.get(id) ?? null),
          async save(record, event) {
            records.set(id, structuredClone(record))
            events.push({ id, ...structuredClone(event) })
          },
        })
      } finally {
        resolve()
        if (queues.get(id) === queue) queues.delete(id)
      }
    },
    async readFile(revisionId, name) {
      return files.get(revisionId)?.[name] ?? null
    },
  }
  return { records, events, files, persistence }
}

function prepareInput(files, { id = 'delivery_1', revision = 'edit_1', kind = 'http', channel = 'website' } = {}) {
  const contents = {
    'demo.mp4': Buffer.from(`synthetic video rendition ${revision}`),
    'demo.en.vtt': Buffer.from('WEBVTT\n\n00:00.000 --> 00:01.000\nExample product step\n'),
    'cover.png': Buffer.from(`synthetic image rendition ${revision}`),
  }
  files.set(revision, contents)
  const output = (name, facts) => ({ name, sha256: hash(contents[name]), bytes: contents[name].length, ...facts })
  return {
    recipientId: 'private_recipient_reference',
    manifest: {
      deliveryId: id,
      revisionId: revision,
      destination: { kind, id: kind === 'http' ? 'publisher' : 'asset_export', url: 'https://untrusted.invalid/' },
      use: { publisher: 'Example', audience: 'Product teams', channel, purpose: 'Product overview', territory: 'US' },
      sources: [{ kind: 'product_capture', reference: 'recipient_source', revision: 'take1',
        range: { startMs: 0, endMs: 1000 }, original: 'private_source_locator' }],
      files: [
        output('demo.mp4', { type: 'video/mp4', width: 1920, height: 1080, durationMs: 1000,
          audio: 'present', captions: ['demo.en.vtt'] }),
        output('demo.en.vtt', { type: 'text/vtt', language: 'en', label: 'English' }),
        output('cover.png', { type: 'image/png', width: 1200, height: 630, alt: 'The settings panel' }),
      ],
      cta: { text: 'See the demo', url: 'https://www.example.com/demo' },
      disclosures: ['Example uses demo data'],
      grant: { reference: 'use_1', statusUrl: 'https://www.example.com/grant-status', terms: ['Website only'] },
      contact: 'private_contact_reference',
    },
  }
}

async function readBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return Buffer.concat(chunks)
}

async function checkUploadedPacket(req, binding, files) {
  const body = await readBody(req)
  const packet = await new Response(body, { headers: { 'content-type': req.headers['content-type'] } }).formData()
  const manifestFile = packet.get('manifest')
  assert.equal(manifestFile.name, 'manifest.json')
  const manifestBytes = Buffer.from(await manifestFile.arrayBuffer())
  assert.equal(hash(manifestBytes), binding.manifestSha256)
  const manifest = JSON.parse(manifestBytes.toString())
  assert.equal(manifest.deliveryId, binding.deliveryId)
  assert.equal(manifest.revisionId, binding.revisionId)
  assert.equal(manifest.destination.id, binding.destinationId)
  const outputs = packet.getAll('files')
  assert.equal(outputs.length, manifest.files.length)
  for (let index = 0; index < outputs.length; index++) {
    const output = outputs[index]
    const expected = manifest.files[index]
    const bytes = Buffer.from(await output.arrayBuffer())
    assert.equal(output.name, expected.name)
    assert.equal(output.type, expected.type)
    assert.equal(hash(bytes), expected.sha256)
    assert.deepEqual(bytes, files.get(binding.revisionId)[output.name])
  }
  return manifest
}

async function signReceipt(key, receipt) {
  const { schema, deliveryId, revisionId, destinationId, controllerId, manifestSha256,
    status, receiptId, observedAt, placement } = receipt
  const message = JSON.stringify([schema, deliveryId, revisionId, destinationId, controllerId, manifestSha256,
    status, receiptId, observedAt, placement?.id ?? null, placement?.version ?? null, placement?.url ?? null])
  const bytes = await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(message))
  return Buffer.from(bytes).toString('base64url')
}

async function fixture(t, mode = 'provider') {
  const { records, files, events, persistence } = inMemoryLedger()
  const keys = mode === 'custodian'
    ? await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
    : null
  const remote = new Map()
  const requests = []
  const hooks = { before: null, after: null, delayedRemoval: false }
  let peerError

  async function peer(req, res) {
    if (req.url === '/trap') {
      requests.push({ operation: 'trap' })
      res.writeHead(400).end()
      return
    }
    assert.equal(req.headers.authorization === `Bearer ${testBearer}`, true)
    assert.equal(req.headers.cookie, undefined)
    assert.equal(req.headers.referer, undefined)
    assert.equal(req.headers['cache-control'], 'no-store')
    const match = /^\/v1\/deliveries\/([A-Za-z0-9_-]+)(\/removal)?$/.exec(req.url)
    assert.ok(match)
    const [, deliveryId, removalRoute] = match
    const operation = removalRoute ? 'remove' : req.method === 'GET' ? 'readback' : 'send'
    assert.equal(req.method, operation === 'readback' ? 'GET' : 'PUT')
    assert.equal(req.headers['idempotency-key'], operation === 'readback' ? undefined : deliveryId)
    const binding = {
      deliveryId, revisionId: req.headers['x-muslin-revision'],
      destinationId: req.headers['x-muslin-destination'], controllerId: req.headers['x-muslin-controller'],
      manifestSha256: req.headers['x-muslin-manifest-sha256'],
    }
    assert.equal(binding.controllerId, controllerId)
    assert.equal(binding.destinationId, 'publisher')
    const request = { operation, binding }
    requests.push(request)
    if (await hooks.before?.(request, req, res)) return

    const previous = remote.get(deliveryId)
    if (previous) assert.deepEqual(previous.binding, binding)
    if (operation === 'send') {
      request.manifest = await checkUploadedPacket(req, binding, files)
      if (!previous) remote.set(deliveryId, {
        binding, status: 'placed',
        placement: { id: `placement_${deliveryId}`, version: binding.revisionId, url: `${origin}/published/${deliveryId}` },
      })
    }
    if (operation === 'remove') {
      assert.deepEqual(JSON.parse((await readBody(req)).toString()), binding)
      remote.set(deliveryId, {
        binding, status: hooks.delayedRemoval ? 'removal_requested' : 'removed',
        placement: previous?.placement ?? null,
      })
    }
    const current = remote.get(deliveryId)
    const status = operation === 'send' && !previous ? 'accepted' : current?.status ?? 'absent'
    const receipt = { schema: 'muslin.receipt.v1', ...binding, status }
    if (status !== 'absent') {
      receipt.placement = status === 'accepted' ? null : current.placement
      receipt.receiptId = `receipt_${status}_${deliveryId}`
      receipt.observedAt = new Date().toISOString()
      if (keys) receipt.evidence = await signReceipt(keys.privateKey, receipt)
    }
    if (await hooks.after?.(request, receipt, res)) return
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(receipt))
  }

  const server = createServer((req, res) => {
    peer(req, res).catch((error) => {
      peerError = error
      res.destroy()
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    server.closeAllConnections()
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    if (peerError) throw peerError
  })

  const gates = { accessible: true, paused: false, banned: false, rights: new Map(), checks: [] }
  const options = {
    actorId: 'fixture_actor', persistence, timeoutMs: 750,
    allowedOrigins: [origin],
    destinations: [{ id: 'publisher', baseUrl: `${origin}/v1/`, bearerToken: testBearer,
      controllerId, mode, ...(keys && { evidenceKey: keys.publicKey }) }],
    authority: {
      async access() { return gates.accessible },
      async content({ action, deliveryId }) {
        gates.checks.push({ action, deliveryId })
        if (action !== 'verify_live' && gates.paused) return { allowed: false, reason: 'paused' }
        if (gates.banned) return { allowed: false, reason: 'policy' }
        const permission = gates.rights.has(deliveryId) ? gates.rights.get(deliveryId) : ownedRights
        return permission ? { allowed: true, permission } : { allowed: false, reason: 'rights' }
      },
      async control({ action, deliveryId }) {
        gates.checks.push({ action, deliveryId })
        return gates.paused ? { allowed: false, reason: 'paused' } : { allowed: true }
      },
    },
    fetch(url, init) {
      const allowed = new URL(url)
      assert.equal(allowed.origin, origin)
      return fetch(`http://127.0.0.1:${server.address().port}${allowed.pathname}`, init)
    },
  }
  const service = new DeliveryService(options)
  return {
    service, options, records, files, events, remote, requests, hooks, gates,
    prepare: (input = {}) => service.prepare(prepareInput(files, input)),
    operations: () => requests.map(({ operation }) => operation),
  }
}

test('exports an accessible exact revision and distinguishes acknowledged delivery from verified placement',
  { timeout: 5000 }, async (t) => {
    const f = await fixture(t)
    const original = await f.prepare()
    assert.equal(original.handoff.status, 'prepared')
    assert.equal(original.permission.bindings[0].speakerId, 'private_speaker')
    const manifestResponse = await f.service.download('delivery_1', 'manifest.json')
    assert.equal(manifestResponse.headers.get('cache-control'), 'private, no-store')
    const manifestBytes = Buffer.from(await manifestResponse.arrayBuffer())
    assert.equal(hash(manifestBytes), original.manifestSha256)
    const manifest = JSON.parse(manifestBytes.toString())
    assert.equal(manifest.files.find(({ type }) => type === 'image/png').alt, 'The settings panel')
    assert.deepEqual(manifest.files.find(({ type }) => type === 'video/mp4').captions, ['demo.en.vtt'])
    assert.equal(manifest.files.find(({ type }) => type === 'text/vtt').language, 'en')
    assert.deepEqual(manifest.disclosures, ['Example uses demo data'])
    assert.doesNotMatch(manifestBytes.toString(), /private_|untrusted\.invalid/)
    for (const { name, sha256 } of manifest.files) {
      const response = await f.service.download('delivery_1', name)
      assert.equal(hash(Buffer.from(await response.arrayBuffer())), sha256)
      assert.equal(response.headers.get('content-disposition'), `attachment; filename="${name}"`)
    }

    const revised = await f.prepare({ id: 'delivery_2', revision: 'edit_2', kind: 'files' })
    assert.equal(revised.recipientId, original.recipientId)
    assert.notEqual(revised.manifestSha256, original.manifestSha256)
    await assert.rejects(f.prepare({ revision: 'edit_2' }), { code: 'conflict' })
    assert.deepEqual(f.operations(), [])

    const results = await Promise.all([f.service.send('delivery_1'), f.service.send('delivery_1')])
    assert.deepEqual(f.operations(), ['send', 'readback'])
    assert.equal(results[0].handoff.status, 'placed')
    assert.equal(results[1].handoff.receipt.placement.version, 'edit_1')
    assert.deepEqual(f.requests[0].manifest, manifest)
    assert.ok(f.events.some(({ action, handoff, actorId }) =>
      action === 'send' && handoff.status === 'acknowledged' && actorId === 'fixture_actor'))
  })

test('reconciles a committed send after the acknowledgement and immediate readback are lost',
  { timeout: 5000 }, async (t) => {
    const f = await fixture(t)
    await f.prepare()
    f.hooks.after = ({ operation }, receipt, res) => {
      if (operation === 'send') {
        res.destroy()
        return true
      }
      receipt.manifestSha256 = '0'.repeat(64)
    }
    const uncertain = await f.service.send('delivery_1')
    assert.equal(uncertain.handoff.status, 'unknown')
    assert.equal(uncertain.issue, 'receipt_mismatch')
    assert.equal(f.remote.get('delivery_1').status, 'placed')
    f.hooks.after = null
    const recovered = await f.service.send('delivery_1')
    assert.equal(recovered.handoff.status, 'placed')
    assert.deepEqual(f.operations(), ['send', 'readback', 'readback'])
  })

test('only retries an uncertain submission after an authenticated absent readback for the same packet',
  { timeout: 5000 }, async (t) => {
    const f = await fixture(t)
    await f.prepare()
    f.hooks.before = ({ operation }, req, res) => {
      if (operation === 'send') res.destroy()
      else res.writeHead(404).end()
      req.resume()
      return true
    }
    const unknown = await f.service.send('delivery_1')
    assert.equal(unknown.handoff.status, 'unknown')
    assert.equal((await f.service.send('delivery_1')).handoff.status, 'unknown')
    assert.deepEqual(f.operations(), ['send', 'readback', 'readback'])

    f.hooks.before = null
    assert.equal((await f.service.send('delivery_1')).handoff.status, 'placed')
    assert.deepEqual(f.operations(), ['send', 'readback', 'readback', 'readback', 'send', 'readback'])
    assert.deepEqual(f.requests[0].binding, f.requests[4].binding)
  })

test('immediately contains a changed exact grant during upload and leaves a still-permitted use live',
  { timeout: 5000 }, async (t) => {
    const f = await fixture(t)
    await f.prepare({ id: 'web_use' })
    await f.prepare({ id: 'paid_use', channel: 'paid' })
    await f.service.send('web_use')
    f.hooks.after = ({ operation, binding }) => {
      if (operation === 'send' && binding.deliveryId === 'paid_use') {
        f.gates.rights.set('paid_use', { ...ownedRights, version: 'changed_paid_basis' })
      }
    }
    const paid = await f.service.send('paid_use')
    assert.equal(paid.handoff.status, 'acknowledged')
    assert.equal(paid.removal.reason, 'authority_changed')
    assert.equal(paid.removal.status, 'provider_confirmed')
    assert.equal(paid.removal.receipt.placement.id, 'placement_paid_use')
    assert.deepEqual(f.operations(), ['send', 'readback', 'send', 'remove', 'readback'])
    assert.equal(f.remote.get('web_use').status, 'placed')
    assert.ok(f.events.some(({ id, issue, removal }) =>
      id === 'paid_use' && issue === 'permission_changed' && removal?.status === 'pending'))
    await assert.rejects(f.service.download('paid_use', 'cover.png'), { code: 'removal_started' })
  })

test('checks expiry, rights, policy and Pause again before release and resumes held containment',
  { timeout: 5000 }, async (t) => {
    const f = await fixture(t)
    await f.prepare({ id: 'expiring' })
    f.gates.rights.set('expiring', { ...ownedRights, validUntil: Date.now() - 1 })
    assert.equal((await f.service.send('expiring')).issue, 'rights')
    await f.prepare({ id: 'banned' })
    f.gates.banned = true
    assert.equal((await f.service.send('banned')).issue, 'policy')
    f.gates.banned = false
    await f.prepare()
    assert.deepEqual(f.operations(), [])

    f.hooks.after = ({ operation }, receipt, res) => {
      if (operation === 'send') {
        f.gates.rights.set('delivery_1', null)
        f.gates.paused = true
        res.writeHead(200, { 'content-type': 'application/json' }).write('{"schema":')
        return true
      }
    }
    const held = await f.service.send('delivery_1')
    assert.equal(held.handoff.status, 'unknown')
    assert.equal(held.removal.status, 'pending')
    assert.equal(held.issue, 'paused')
    assert.deepEqual(f.operations(), ['send'])
    f.gates.paused = false
    const removed = await f.service.reconcile('delivery_1')
    assert.equal(removed.removal.status, 'provider_confirmed')
    assert.deepEqual(f.operations(), ['send', 'remove', 'readback'])
  })

test('keeps custodian removal open through lost acknowledgement and tampered evidence',
  { timeout: 5000 }, async (t) => {
    const f = await fixture(t, 'custodian')
    await f.prepare()
    assert.equal((await f.service.send('delivery_1')).handoff.status, 'placed')
    f.hooks.delayedRemoval = true
    f.hooks.after = ({ operation }, receipt, res) => {
      if (operation === 'remove') {
        res.destroy()
        return true
      }
      receipt.receiptId = 'tampered_receipt'
    }
    assert.equal((await f.service.remove('delivery_1')).removal.status, 'unknown')
    f.hooks.after = null
    const requested = await f.service.reconcile('delivery_1')
    assert.equal(requested.removal.status, 'requested')
    assert.deepEqual(f.operations(), ['send', 'readback', 'remove', 'readback', 'readback'])

    f.remote.get('delivery_1').status = 'removed'
    const correctPlacement = f.remote.get('delivery_1').placement
    f.remote.get('delivery_1').placement = { ...correctPlacement, version: 'unrelated_revision' }
    const mismatch = await f.service.reconcile('delivery_1')
    assert.equal(mismatch.removal.status, 'requested')
    assert.equal(mismatch.issue, 'receipt_mismatch')
    f.remote.get('delivery_1').placement = correctPlacement
    const confirmed = await f.service.reconcile('delivery_1')
    assert.equal(confirmed.removal.status, 'custodian_confirmed')
    assert.equal(confirmed.removal.receipt.placement.version, 'edit_1')
    assert.ok(confirmed.removal.receipt.evidence)
    await f.service.remove('delivery_1')
    assert.deepEqual(f.operations(), ['send', 'readback', 'remove', 'readback', 'readback', 'readback', 'readback'])
  })

test('rejects untrusted routing, changed endpoint configuration and redirects before leaking a packet',
  { timeout: 5000 }, async (t) => {
    const f = await fixture(t)
    for (const baseUrl of ['https://127.1/v1/', 'https://[::1]/v1/', 'https://outside.example.net/v1/',
      `${origin}/%2e%2e/v1/`, 'https://user@publisher.example.com/v1/']) {
      assert.throws(() => new DeliveryService({
        ...f.options, destinations: [{ ...f.options.destinations[0], baseUrl }],
      }), TypeError)
    }
    await f.prepare()
    const reconfigured = new DeliveryService({
      ...f.options, destinations: [{ ...f.options.destinations[0], baseUrl: `${origin}/another/` }],
    })
    const held = await reconfigured.send('delivery_1')
    assert.equal(held.handoff.status, 'prepared')
    assert.equal(held.issue, 'destination_unavailable')
    assert.deepEqual(f.operations(), [])

    f.hooks.before = (request, req, res) => {
      req.resume()
      res.writeHead(307, { location: '/trap' }).end()
      return true
    }
    const unknown = await f.service.send('delivery_1')
    assert.equal(unknown.handoff.status, 'unknown')
    assert.deepEqual(f.operations(), ['send', 'readback'])
  })

test('refuses corrupted rendition bytes and preserves file-only removal as unconfirmed',
  { timeout: 5000 }, async (t) => {
    const f = await fixture(t)
    await f.prepare()
    f.files.get('edit_1')['cover.png'][0] ^= 1
    await assert.rejects(f.service.send('delivery_1'), { code: 'invalid_packet' })
    assert.equal(f.records.get('delivery_1').handoff.status, 'prepared')

    const exported = await f.prepare({ id: 'file_copy', revision: 'edit_2', kind: 'files' })
    f.gates.accessible = false
    await assert.rejects(f.service.download(exported.manifest.deliveryId, 'cover.png'), { code: 'forbidden' })
    f.gates.accessible = true
    const delivered = await f.service.download('file_copy', 'cover.png')
    assert.equal(delivered.status, 200)
    assert.equal((await f.service.remove('file_copy')).removal.status, 'unconfirmed_copy')
    assert.deepEqual(f.operations(), [])
  })
