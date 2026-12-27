import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture, origin, sha, swatch } from './studio-worker.mjs'

const previous = process.env.MUSLIN_COPIES_PARENT
const publisher = 'https://publisher.example.com'
const days = n => new Date(Date.now() + n * 86400000).toISOString()
const recipientId = 'privateRecipient'
const handoffs = ['ads/' + recipientId, 'files/desk']

// The only fake is the outbound HTTPS edge. Keep the actual PUT bytes and
// answer readback from that state, including after a lost HTTP response.
function controller() {
  const calls = [], records = new Map(), live = new Map()
  const destinations = [{ id: 'ads', controllerId: 'network', mode: 'provider',
    baseUrl: publisher + '/v1/', bearerToken: crypto.randomUUID() }]
  const drop = new Set(), hold = new Set(), retire = new Set()
  const rejectUpload = new Set(), immediate = new Set()
  function place(record) {
    const id = record.binding.deliveryId
    record.status = 'placed'
    record.placement = { id: 'slot-' + id, version: 'v1', url: publisher + '/live/' + id }
    live.set(record.placement.url, record.bytes)
  }
  async function fetch(request) {
    const { origin, pathname } = new URL(request.url)
    calls.push(request.method + ' ' + pathname)
    assert.equal(origin, publisher)
    assert.ok(request.headers.get('authorization') === 'Bearer ' + destinations[0].bearerToken)
    const [, deliveryId, removal] = /^\/v1\/deliveries\/([\w-]+)(\/removal)?$/.exec(pathname)
    const header = name => request.headers.get('x-muslin-' + name)
    const binding = { deliveryId, revisionId: header('revision'), destinationId: header('destination'),
      controllerId: header('controller'), manifestSha256: header('manifest-sha256') }
    let record = records.get(deliveryId)
    if (record) assert.deepEqual(binding, record.binding)
    if (request.method === 'PUT' && !removal) {
      assert.ok(!record)
      const packet = await request.formData()
      const text = await packet.get('manifest').text()
      const bytes = Buffer.from(await packet.get('files').arrayBuffer())
      assert.equal(sha(text), binding.manifestSha256)
      assert.equal(sha(bytes), JSON.parse(text).files[0].sha256)
      if (rejectUpload.has(deliveryId)) return new Response(null, { status: 503 })
      record = { binding, bytes, status: 'accepted', placement: null }
      records.set(deliveryId, record)
      if (immediate.has(deliveryId)) place(record)
    } else if (removal) {
      assert.equal(request.method, 'PUT')
      assert.deepEqual(await request.json(), binding)
      record.status = 'removal_requested'
    } else {
      assert.equal(request.method, 'GET')
      if (!record) return Response.json({ schema: 'muslin.receipt.v1', ...binding, status: 'absent' })
      if (immediate.has(deliveryId)) return new Response(null, { status: 503 })
      if (record.status === 'accepted' && !hold.has(deliveryId)) place(record)
      if (record.status === 'removal_requested' && retire.has(deliveryId)) {
        record.status = 'removed'
        live.delete(record.placement.url)
      }
    }
    if (drop.has(deliveryId)) return new Response(null, { status: 503 })
    return Response.json({ schema: 'muslin.receipt.v1', ...record.binding, status: record.status,
      placement: record.placement, receiptId: crypto.randomUUID(), observedAt: new Date().toISOString() })
  }
  return { destinations, fetch, calls, live, drop, hold, retire, rejectUpload, immediate }
}

test('recover the original delivery through a refresh chain, withdrawal and retained Worker reversal', async t => {
  const edge = controller()
  const f = await fixture(t, [], previous, edge)
  const { tool, request, start } = f
  await f.upgradeSchema()
  const horizon = days(8)
  const read = await f.authorize('copy-reader', 'studio:read')
  const payload = { copies: 'external', horizon }
  const find = async (params = {}, auth = read, refusal) => {
    const count = edge.calls.length
    const reply = await f.invoke('placement.find', { ...payload, ...params }, auth)
    assert.equal(edge.calls.length, count)
    assert.doesNotMatch(JSON.stringify(reply), /privateRecipient|privateTerms|privateReason|privateRequest|privateRemoval|privateEvidence|bearerToken|statusUrl/)
    if (refusal) {
      assert.equal(reply.result?._meta?.['com.runeditrun/error']?.code ?? reply.error?.data?.code, refusal)
      assert.equal(reply.result?.structuredContent, undefined)
      return
    }
    assert.ok(reply.result?.structuredContent, reply.result?._meta?.['com.runeditrun/error']?.code)
    return reply.result.structuredContent
  }
  const { assetId, grant, original } = await swatch(tool, {
    endsAt: horizon, handoffs, terms: 'privateTerms', evidence: 'privateEvidence',
  })
  const prepare = (deliveryId, cut, predecessorDeliveryId) => tool('delivery.prepare', {
    deliveryId, cutId: cut.id, predecessorDeliveryId, recipientId, destination: 'ads', provider: true,
    ctaUrl: origin + '/try', campaignId: 'launch', utm: { utm_source: 'desk' },
  })
  const reconcile = deliveryId => tool('placement.reconcile', { deliveryId })
  const send = async (deliveryId, cut, predecessorDeliveryId) => {
    await prepare(deliveryId, cut, predecessorDeliveryId)
    return tool('delivery.send', { deliveryId })
  }
  const old = await send('spring', original)
  assert.equal(old.handoff.status, 'placed')
  const square = await tool('project.edit', { cutId: original.id, format: 'square' })
  await send('tile', square)
  const link = await tool('placement.publish', { cutId: original.id, controller: 'Desk', destination: 'Home' })
  const revised = await tool('project.edit', { cutId: original.id, hook: 'Revised' })
  edge.drop.add('summer')
  await prepare('summer', revised, 'spring')
  // Discard the caller's reply too. Recover from the stored attempt alone.
  await f.invoke('delivery.send', { deliveryId: 'summer' }, f.token, 'summer-send')
  await prepare('draft', revised)
  const record = url => tool('placement.record', { cutId: original.id, destination: 'Agency', controller: 'Desk', url })
  const first = await record(publisher + '/one')
  const second = await record(publisher + '/two')
  await tool('placement.remove', { placementId: first.id, request: 'privateRequest' })
  const managed = await tool('placement.find', { horizon }, read)
  assert.deepEqual(managed.items.map(i => i.id), [link.id])
  if (previous) await find({}, read, 'studio_refused')
  await start()
  const state = async () => (await f.storage().prepare(`
    SELECT (SELECT count(*) FROM studio_records) AS records,
    (SELECT count(*) FROM studio_delivery_events) AS events,
    (SELECT count(*) FROM studio_delivery) AS deliveries,
    (SELECT count(*) FROM studio_locks) AS locks`).first())
  const before = await state()
  const all = await find()
  assert.equal(all.total, 5)
  assert.equal(all.retired, 0)
  assert.deepEqual(all.items.slice(0, 2).map(i => i.id).sort(), [first.id, 'delivery_summer'].sort())
  const by = (page, id) => page.items.find(i => i.deliveryId === id)
  const summer = by(all, 'summer')
  assert.deepEqual([summer.handoff, summer.url, summer.controllerPlacement, summer.predecessor.deliveryId],
    ['unknown', null, null, 'spring'])
  assert.deepEqual(by(all, 'spring').replacements, ['summer'])
  assert.deepEqual(all.items.filter(i => i.kind === 'custodian').map(i => [i.id, i.removal, i.url]),
    [[first.id, 'requested', first.url], [second.id, null, second.url]])
  const page = await find({ limit: 2 })
  const next = await find({ limit: 2, cursor: page.nextCursor })
  const last = await find({ limit: 2, cursor: next.nextCursor })
  assert.equal(last.nextCursor, null)
  assert.deepEqual([...page.items, ...next.items, ...last.items], all.items)
  assert.deepEqual(await state(), before)
  for (const args of [{ assetId }, { sequenceId: 'bad' }, { limit: 51 }, { horizon: undefined },
    { cursor: 'bad' }, { copies: 'both' }, { horizon: days(9), cursor: page.nextCursor }])
    await find(args, read, 'studio_refused')
  await find({}, f.reader, 'insufficient_scope')
  await tool('placement.find', { horizon, cursor: page.nextCursor }, read, 'studio_refused')
  edge.drop.delete('summer')
  assert.equal((await reconcile(summer.deliveryId)).handoff.status, 'placed')
  await find({ cursor: page.nextCursor }, read, 'studio_refused')
  assert.equal(edge.calls.filter(call => call === 'PUT /v1/deliveries/summer').length, 1)
  const verify = (item, cut) => {
    assert.deepEqual([item.cutId, item.digest, item.grantIds, item.assetIds, item.width, item.height, item.campaignId],
      [cut.id, cut.digest, cut.grantIds, [assetId], cut.width, cut.height, 'launch'])
    assert.equal(item.handoff, 'placed')
    assert.equal(item.controllerPlacement.id, 'slot-' + item.deliveryId)
    assert.equal(item.controllerPlacement.version, 'v1')
    assert.equal(sha(edge.live.get(item.url)), item.digest)
  }
  const placed = await find()
  verify(by(placed, 'summer'), revised)
  verify(by(placed, 'spring'), original)
  verify(by(placed, 'tile'), square)
  // The weekly read compares both kinds with the pairs of the permission, and keeps those pairs to who may read them.
  const weekly = await tool('placement.find', { overview: true }, read)
  assert.doesNotMatch(JSON.stringify(weekly), /privateRecipient|privateTerms|privateEvidence/)
  const row = weekly.shown.find(({ deliveryId }) => deliveryId === 'summer'), agency = weekly.shown.find(({ placementId }) => placementId === second.id)
  assert.equal(row.url, by(placed, 'summer').url)
  assert.ok(row.check && agency.check)
  assert.notEqual(row.check, agency.check)
  assert.equal(agency.permissionNamesNeed, 'studio:evidence:grant')
  await tool('placement.remove', { deliveryId: 'spring', replacementDeliveryId: 'summer' })
  const pending = await find()
  assert.equal(by(pending, 'spring').removal, 'requested')
  assert.equal(by(pending, 'spring').replacementDeliveryId, 'summer')
  assert.equal(by(pending, 'summer').supersedes, null)
  edge.retire.add('spring')
  assert.equal((await reconcile('spring')).removal.status, 'provider_confirmed')
  assert.equal(edge.live.has(by(placed, 'spring').url), false)
  edge.hold.add('autumn')
  assert.equal((await send('autumn', original, 'summer')).handoff.status, 'acknowledged')
  const ack = await find()
  assert.equal(ack.retired, 1)
  assert.equal(by(ack, 'spring'), undefined)
  assert.equal(by(ack, 'summer').supersedes, 'spring')
  assert.deepEqual(by(ack, 'summer').replacements, ['autumn'])
  assert.deepEqual([by(ack, 'autumn').handoff, by(ack, 'autumn').url], ['acknowledged', null])
  edge.hold.delete('autumn')
  await reconcile('autumn')
  verify(by(await find(), 'autumn'), original)
  await tool('placement.reconcile', { placementId: first.id, custodianReceipt: 'privateRemoval' })
  const retired = await find()
  assert.equal(retired.retired, 2)
  assert.ok(retired.items.every(i => i.id !== first.id))
  assert.ok(retired.items.some(i => i.id === second.id))
  const open = await request(link.url)
  assert.equal(sha(Buffer.from(await open.arrayBuffer())), original.digest)
  await tool('rights.record_withdrawal', { grantId: grant.id, channel: 'website', reason: 'privateReason' })
  const blocked = await find()
  assert.equal(blocked.total, 4)
  assert.ok(blocked.items.every(i => i.status === 'withdrawn' && !i.allowedNow))
  assert.ok(blocked.items.filter(i => i.deliveryId).every(i => i.removal === 'pending'))
  assert.equal((await request(link.url)).status, 410)
  const owner = async (path, body) => assert.equal((await request('/agents/api/' + path,
    { headers: { Cookie: f.cookie }, body })).status, 200)
  await owner('agents/installer%3Acopy-reader/revoke', {})
  await owner('pause', { paused: true })
  const retained = await state()
  await start(previous)
  await find({}, f.token, 'agents_paused')
  assert.equal((await request(link.url)).status, 410)
  const history = await f.native('placement.find', { assetId })
  assert.equal(history.find(i => i.deliveryId === 'spring').supersededBy, 'summer')
  assert.equal(history.find(i => i.deliveryId === 'summer').removal, 'pending')
  assert.equal(history.find(i => i.id === first.id).removal, 'custodian_confirmed')
  assert.deepEqual(await state(), retained)
  await start()
  await owner('pause', { paused: false })
  assert.equal((await f.invoke('placement.find', payload, read)).status, 401)
  assert.deepEqual((await find({}, f.token)).items, blocked.items)
  assert.deepEqual(await state(), retained)
  assert.equal((await request(link.url)).status, 410)
  assert.deepEqual(edge.calls.filter(s => s.endsWith('/removal')), ['PUT /v1/deliveries/spring/removal'])
})

test('bound ends across assets, later terms, separate destination uses and sponsor isolation', async t => {
  const edge = controller()
  const f = await fixture(t, [], undefined, edge)
  await f.upgradeSchema()
  const { tool } = f
  const horizon = days(7)
  const later = new Date(Date.parse(horizon) + 1).toISOString()
  const read = await f.authorize('forecast', 'studio:read')
  const find = (params = {}, auth = read, refusal) =>
    tool('placement.find', { copies: 'external', horizon, ...params }, auth, refusal)
  const record = cut => tool('placement.record', { cutId: cut.id, destination: 'Studio', controller: 'Desk' })
  const open = await swatch(tool, { handoffs })
  const unknown = await record(open.original)
  const first = await swatch(tool, { handoffs, endsAt: horizon }, 33)
  const old = await record(first.original)
  const laterGrant = await tool('rights.record_evidence', {
    ...first.grant, terms: 'New website terms', evidence: 'New record', endsAt: later,
  })
  const updated = await tool('project.edit', { cutId: first.original.id, hook: 'New edition' })
  const renewed = await record(updated)
  const send = async (deliveryId, cut) => {
    await tool('delivery.prepare', { deliveryId, recipientId, cutId: cut.id, destination: 'ads', provider: true,
      ctaUrl: origin + '/visit', campaignId: 'spring' })
    await tool('delivery.send', { deliveryId })
  }
  await send('both', updated)
  const download = await f.request('/api/studio/download', { headers: { Cookie: f.cookie },
    body: { cutId: first.original.id, controller: 'desk', destination: 'files' } })
  assert.equal(download.status, 200)
  assert.equal(sha(Buffer.from(await download.arrayBuffer())), first.original.digest)
  const initial = await find()
  assert.equal(initial.total, 4)
  const connected = initial.items.find(i => i.deliveryId === 'both')
  assert.deepEqual(connected.grantIds.sort(), [laterGrant.id, first.grant.id].sort())
  assert.equal(connected.until, horizon)
  assert.equal(initial.items.find(i => i.kind === 'download').handoff, undefined)
  assert.ok(initial.items.some(i => i.id === old.id && i.grantIds.length === 1))
  assert.ok(initial.items.slice(0, 3).every(i => i.status === 'upcoming' && i.until === horizon && i.allowedNow))
  const last = initial.items.at(-1)
  assert.deepEqual([last.id, last.allowedNow, last.status, last.until], [unknown.id, true, 'unknown', null])
  const extended = await find({ horizon: later })
  assert.equal(extended.items.find(i => i.id === renewed.id).until, later)
  const { nextCursor } = await find({ limit: 1 })
  await tool('placement.remove', { placementId: renewed.id, request: 'Sent to the desk' })
  await find({ cursor: nextCursor }, read, 'studio_refused')
  const pending = (await find()).items[0]
  assert.deepEqual([pending.id, pending.status, pending.removal, pending.until], [renewed.id, 'later', 'requested', later])
  const issue = await f.pair()
  const other = await issue('studio:read studio:evidence:grant studio:evidence:cut studio:evidence:rights', true)
  const empty = await find({}, other)
  assert.deepEqual([empty.items, empty.total, empty.retired, empty.nextCursor], [[], 0, 0, null])
  await find({ cursor: (await find({ limit: 1 })).nextCursor }, other, 'studio_refused')
  await first.withdraw(first.grant.id)
  const after = await find()
  assert.equal(after.items.find(i => i.id === old.id).status, 'withdrawn')
  // A live copy can be found after permission ended. It joins the removal work.
  const late = await tool('placement.record', { cutId: first.original.id, destination: 'Second account', controller: 'Desk' })
  assert.equal(late.status, 'removal required')
  const found = (await find()).items.find(i => i.id === late.id)
  assert.deepEqual([found.status, found.allowedNow, found.from], ['withdrawn', false, null])
  assert.ok(Date.parse(found.until) <= Date.parse(late.createdAt))
  await tool('placement.reconcile', { placementId: late.id, custodianReceipt: 'Taken down by the desk' })
  assert.equal(after.items.find(i => i.id === renewed.id).allowedNow, true)
  assert.equal(after.items.find(i => i.id === unknown.id).status, 'unknown')
  assert.equal((await f.request('/api/studio/download', { headers: { Cookie: f.cookie },
    body: { cutId: first.original.id, controller: 'desk', destination: 'files' } })).status, 410)
  assert.equal(edge.calls.length, 2)

  // A PUT reporting placement is still only an acknowledgement. Even past
  // the horizon this needs follow-up, while a clean absent readback does not.
  edge.rejectUpload.add('absent')
  edge.immediate.add('accepted')
  const latest = await tool('project.edit', { cutId: updated.id, hook: 'Autumn' })
  assert.deepEqual(latest.grantIds, [laterGrant.id])
  await send('absent', latest)
  await send('accepted', latest)
  const observed = await find()
  assert.equal(observed.absent, 1)
  assert.equal(observed.retired, 1)
  assert.ok(!observed.items.some(i => i.deliveryId === 'absent'))
  const accepted = observed.items.find(i => i.deliveryId === 'accepted')
  assert.deepEqual([accepted.handoff, accepted.url, accepted.controllerPlacement, accepted.status],
    ['acknowledged', null, null, 'later'])
  assert.ok(edge.live.has(publisher + '/live/accepted'))
  assert.equal(edge.calls.length, 6)
})

test('lapse invalidates an open page and leaves outside removal unconfirmed', async t => {
  const edge = controller()
  const f = await fixture(t, [], undefined, edge)
  await f.upgradeSchema()
  const { tool } = f
  const horizon = days(1)
  const endsAt = new Date(Date.now() + 6000).toISOString()
  const { original } = await swatch(tool, { handoffs, endsAt })
  const cutId = original.id
  const link = await tool('placement.publish', { cutId, destination: 'Site', controller: 'Desk' })
  await tool('placement.record', { cutId, destination: 'Site', controller: 'Desk' })
  await tool('delivery.prepare', { deliveryId: 'brief', recipientId, cutId, destination: 'ads', provider: true,
    ctaUrl: origin + '/visit' })
  await tool('delivery.send', { deliveryId: 'brief' })
  const payload = { horizon, copies: 'external' }
  const before = await tool('placement.find', { ...payload, limit: 1 })
  assert.equal(before.items[0].status, 'upcoming')
  assert.ok(before.nextCursor)
  await new Promise(resolve => setTimeout(resolve, Date.parse(endsAt) - Date.now() + 50))
  await tool('placement.find', { ...payload, cursor: before.nextCursor }, f.token, 'studio_refused')
  const after = await tool('placement.find', payload)
  assert.equal(after.total, 2)
  assert.ok(after.items.every(i => !i.allowedNow && i.status === 'expired' && i.until === endsAt && !i.removal))
  assert.equal((await f.request(link.url)).status, 410)
  assert.equal(edge.calls.length, 2)
  assert.equal(sha(edge.live.get(after.items.find(i => i.deliveryId).url)), original.digest)
})
