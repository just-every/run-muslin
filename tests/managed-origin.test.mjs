import assert from 'node:assert/strict'
import test from 'node:test'
import { PNG } from 'pngjs'
import { autonomousPolicy } from './agent-crypto.mjs'
import { answered, fixture, origin, sha, swatch } from './studio-worker.mjs'

test('managed origin counts follow the served revision through refresh, restart and undo', async t => {
  const { cookie, start, request, tool, resource, token, upgradeSchema, storage } = await fixture(t)
  const { assetId, grant, original, withdraw } = await swatch(tool)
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
  // A visitor still arrives. What nobody counted reads unknown, never zero.
  const early = await tool('placement.publish', { cutId: original.id, destination: 'Early', controller: 'Desk', href: 'https://tidewater.com/early' })
  const visit = () => request(early.visitUrl, { redirect: 'manual' })
  const visits = async () => (await resource(early.id)).visits
  assert.equal((await visit()).status, 302)
  assert.deepEqual(await visits(), { status: 'unavailable', total: null })
  await upgradeSchema()
  assert.deepEqual(await visits(), { status: 'recordedOnly', coverage: 'unknown', total: null, days: [] })
  await visit()
  const late = await visits()
  assert.deepEqual([late.coverage, late.total], ['partial', 1])
  assert.deepEqual((await inspect(early)).revisions, [{ revision: 1, coverage: 'unknown', days: null }])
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
  // A restored archive holds the same rows in another physical order. The page still shows the newest picture.
  const turn = () => storage().prepare('UPDATE studio_records SET rowid=100000-rowid').run()
  await turn()
  await request(home.url, editor).then(async r => assert.equal(sha(Buffer.from(await r.arrayBuffer())), original.digest))
  assert.deepEqual((await resource(home.id)).history.map(r => r.revision), [1, 2, 3])
  const [ahead] = (await tool('placement.find', { horizon: '2099-01-01T00:00:00Z' })).items.filter(item => item.id === home.id)
  assert.equal(ahead.revision, 3)
  await turn()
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

test('walkthrough publication reconciles lost replies and emits one change per managed step', async t => {
  const { request, start, tool, resource, reader, token, upgradeSchema, pair, invoke, storage, scheduled } = await fixture(t, ['studio:resource:placement'])
  await upgradeSchema()
  const observer = await (await pair())('events:read studio:resource:placement')
  // The scheduled job stood still for three days. A permission that ended meanwhile is still told, once.
  const day = 24 * 3600 * 1000, ended = new Date(Date.now() - 2 * day).toISOString()
  await scheduled()
  await storage().batch([
    storage().prepare("UPDATE studio_locks SET until_at=? WHERE id LIKE 'scheduled-%'").bind(Date.now() - 3 * day),
    storage().prepare("INSERT INTO studio_records VALUES('ended','grant','owner-native',?,?)").bind(ended, JSON.stringify({ endsAt: ended })),
  ])
  const late = await (await request('/health')).json()
  assert.deepEqual([late.ok, late.scheduledJob.late, late.needs.length], [true, true, 1])
  // One part that fails leaves the others their work. The run still counts as failed, and /health goes on saying so.
  await storage().batch([
    storage().prepare("INSERT INTO studio_files VALUES('part:unfinished',?,'')").bind(-(Date.now() - 2 * day)),
    storage().prepare("CREATE TRIGGER stuck BEFORE DELETE ON studio_files BEGIN SELECT RAISE(ABORT,'stuck'); END"),
  ])
  assert.equal((await scheduled()).outcome, 'exception')
  assert.equal((await storage().prepare("SELECT count(*) AS n FROM rer_specialist_events WHERE event_id='expiry:ended'").first()).n, 1)
  assert.equal((await (await request('/health')).json()).scheduledJob.late, true)
  await storage().prepare('DROP TRIGGER stuck').run()
  assert.equal((await scheduled()).outcome, 'ok')
  assert.equal((await storage().prepare("SELECT count(*) AS n FROM studio_files WHERE digest='part:unfinished'").first()).n, 0)
  await scheduled()
  const told = await storage().prepare("SELECT count(*) AS n,min(body) AS body FROM rer_specialist_events WHERE event_id='expiry:ended'").first()
  assert.deepEqual([told.n, JSON.parse(told.body).occurredAt], [1, ended])
  assert.equal((await (await request('/health')).json()).scheduledJob.late, false)
  await storage().prepare("DELETE FROM studio_records WHERE id='ended'").run()
  const long = 'x'.repeat(469) // The generated destination fits through step 9 only.
  const { assetId, grant, original, withdraw } = await swatch(tool, {
    placements: ['Page', long], attribution: 'Studio', disclosure: 'Demo',
  })
  const edited = await tool('project.edit', { cutId: original.id, hook: 'Next colour' })
  const target = { destination: 'Page', controller: 'Desk', campaignId: 'spring' }
  const publish = (payload, key, refusal) => tool('placement.publish', payload, token, refusal, key)
  const find = async () => (await tool('placement.find', { assetId })).items
  const direct = await publish({ ...target, cutId: original.id }, 'regular')
  assert.equal(direct.revision, 1)
  assert.deepEqual(await publish({ ...target, cutId: original.id }, 'regular'), direct)
  const expected = [direct.id], paths = [direct.url]
  const verify = async (url, cut) => {
    const response = await request(url)
    assert.equal(response.status, 200)
    assert.equal(sha(Buffer.from(await response.arrayBuffer())), cut.digest)
  }
  await verify(direct.url, original)
  for (const length of [1, 21]) {
    const steps = Array.from({ length }, (_, i) => i % 2 ? edited : original)
    const { id: sequenceId } = await tool('walkthrough.edit', {
      title: 'Colours', cuts: steps.map(c => c.id), cta: 'More', href: '/more',
    })
    const payload = { ...target, sequenceId }, key = 'tour-' + length
    await tool('placement.publish', payload, reader, 'insufficient_scope')
    await publish({ ...payload, destination: 'Other' }, 'outside-' + length, 'studio_refused')
    await publish({ ...payload, cutId: original.id }, 'mixed-' + length, 'studio_refused')
    if (length === 21) await publish({ ...payload, destination: long }, 'late', 'studio_refused')
    assert.equal((await find()).length, expected.length)

    const empty = await tool('placement.find', { sequenceId })
    assert.deepEqual(empty.tours, [])
    assert.deepEqual(empty.items, [])

    // Lose the first reply. Recover from committed records before replaying the key.
    const lost = await request('/mcp', {
      headers: { Authorization: 'Bearer ' + token },
      body: { jsonrpc: '2.0', id: length, method: 'tools/call', params: {
        name: 'muslin.placement.publish', arguments: { payload, idempotency_key: key },
      } },
    })
    assert.equal(lost.status, 200)
    await lost.body.cancel()
    await start()
    const { tours, items } = await tool('placement.find', { sequenceId })
    assert.equal(tours.length, 1)
    const [{ url, parts }] = tours
    assert.equal(new Set(parts).size, length)
    assert.equal(items.length, length)
    assert.equal(tours[0].sequenceId, sequenceId)
    assert.equal(tours[0].destination, target.destination)
    assert.equal(tours[0].controller, target.controller)
    assert.equal(tours[0].actor, 'owner-native')
    assert.ok(Number.isFinite(Date.parse(tours[0].createdAt)))
    assert.equal(parts.length, length)
    const page = await request(url)
    assert.equal(page.status, 200)
    assert.match(await page.text(), /Demo · Studio/)
    paths.push(url)
    for (const [index, id] of parts.entries()) {
      const p = items.find(item => item.id === id), media = url + '/media/' + index
      assert.equal(p.cutId, steps[index].id)
      assert.equal(p.digest, steps[index].digest)
      assert.equal(p.controller, target.controller)
      assert.equal(p.destination, target.destination + ' · ' + url.split('/').at(-1) + ' · ' + (index + 1))
      assert.equal(p.status, 'available')
      assert.equal(p.kind, 'managed')
      assert.equal(p.revision, 1)
      assert.equal(p.campaignId, target.campaignId)
      assert.deepEqual(p.grantIds, [grant.id])
      await verify(media, steps[index])
      await verify(p.url, steps[index])
      expected.push(id)
      paths.push(media, p.url)
    }
    const { originDelivery } = await resource(parts.at(-1))
    assert.equal(originDelivery.revisions[0].coverage, 'fromPublication')
    assert.equal(originDelivery.revisions[0].days.reduce((sum, day) => sum + day.get200, 0), 1)

    // Only after every record and authorized byte matches, exercise replay.
    const receipt = { sequenceId, url, parts, created: true }
    const { result } = await invoke('placement.publish', payload, token, key)
    assert.deepEqual(answered(result), receipt)
    assert.deepEqual(result.content.filter(c => c.type === 'resource_link').map(c => c.uri),
      parts.map(id => 'muslin://placement/' + id))
    assert.deepEqual(await publish(payload, key + '-again'), { ...receipt, created: false })
    await publish({ ...payload, campaignId: 'other' }, key, 'idempotency_conflict')
    await publish({ ...payload, campaignId: 'other' }, key + '-changed', 'studio_refused')
  }
  const changes = (await tool('events.list', {}, observer)).events.filter(e => e.type === 'placement.changed')
  assert.deepEqual(changes.map(e => e.uri), expected.map(id => 'muslin://placement/' + id))
  assert.ok(changes.every(e => e.actor.agent.id === 'installer:media-agent' && e.actor.for.id === 'owner-native'))
  assert.equal((await find()).length, expected.length)
  assert.equal((await withdraw(grant.id)).affected.length, expected.length)
  await start()
  assert.ok((await find()).every(p => p.status === 'blocked'))
  for (const path of paths) assert.equal((await request(path)).status, 410)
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
  const inspector = await authorize('rights-reader', 'studio:evidence:grant')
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
  await tool('cut.find', { assetId }, token, 'insufficient_scope')
  await tool('job.status', { jobId: cut.id }, token, 'insufficient_scope')
  await tool('rights.check', { cutId: cut.id }, token, 'insufficient_scope')
  const drafts = await authorize('drafts', 'studio:evidence:cut studio:read')
  assert.equal((await tool('job.status', { jobId: cut.id }, drafts)).digest, cut.digest)
  const cuts = await tool('cut.find', { assetId }, drafts)
  assert.deepEqual(cuts.items.map(row => row.id), [cut.id])
  const steps = Array(21).fill(cut.id)
  const tour = await tool('walkthrough.edit', { title: 'Paper', cuts: steps, cta: 'More', href: '/more' })
  assert.deepEqual(tour.cuts, steps)
  const release = { cutId: cut.id, destination: placements.at(-1), controller: 'Desk' }
  await tool('placement.publish', { ...release, destination: 'Unlisted' }, token, 'studio_refused')
  await policy({ class: 'live', do: 'blocked' })
  await tool('placement.publish', release, token, 'policy_blocked')
  // A record with its own public link is a publication too.
  await tool('placement.record', { ...release, href: 'https://example.com/' }, token, 'policy_blocked')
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
  const { request, tool, authorize, rpc, token } = await fixture(t, ['studio:proof'])
  const reader = await authorize('evidence-reader', 'studio:evidence:claim studio:evidence:status studio:evidence:response studio:evidence:rights studio:evidence:source')
  async function read(uri) {
    const response = await request('/mcp', { headers: { Authorization: 'Bearer ' + reader },
      body: { jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri } } })
    const reply = await response.json()
    assert.equal(response.status, 200, reply.error?.data?.code)
    return JSON.parse(reply.result.contents[0].text)
  }
  const brief = await tool('brief.save', { brand: 'Studio', product: 'Paper', colour: '#691948',
    audience: 'Public', channel: 'website', purpose: 'Launch', claimEvidence: 'Sample sheet', hook: 'Paper', cta: 'See paper' })
  const legacy = await authorize('brief-reader', 'studio:resource:brief')
  const saved = await rpc(legacy, 'resources/read', { uri: 'muslin://brief/' + brief.id })
  assert.equal(JSON.parse(saved.result.contents[0].text).claimEvidence, undefined)
  assert.equal((await rpc(token, 'resources/read', { uri: 'muslin://claim/' + brief.id })).status, 403)
  assert.equal((await tool('brand.get', {})).items[0].claimEvidence, undefined)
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
  const reader = await authorize('proof-reader', 'studio:evidence:revision')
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

test('competing walkthrough keys commit a single set of placements', async t => {
  const f = await fixture(t)
  await f.upgradeSchema()
  const { tools } = (await f.rpc(f.token, 'tools/list', {})).result
  for (const name of ['walkthrough.edit', 'placement.publish', 'placement.find']) {
    assert.match(tools.find(tool => tool.name === 'muslin.' + name).description, /sequenceId/)
  }
  const { original, assetId } = await swatch(f.tool)
  const { id: sequenceId } = await f.tool('walkthrough.edit', {
    title: 'Sample', cuts: Array(21).fill(original.id), cta: 'More', href: '/more',
  })
  const payload = { sequenceId, destination: 'Page', controller: 'Desk' }
  const replies = await Promise.all(['first', 'second', 'third'].map(key =>
    f.invoke('placement.publish', payload, f.token, key)))
  await f.start()
  const { tours, items } = await f.tool('placement.find', { sequenceId })
  assert.equal(tours.length, 1)
  assert.equal(items.length, 21)
  assert.equal(new Set(tours[0].parts).size, 21)
  assert.equal((await f.tool('placement.find', { assetId })).items.length, 21)
  assert.equal(replies.filter(r => r.result?.structuredContent?.created).length, 1)
  for (const { result, error } of replies) {
    if (result?.structuredContent) assert.deepEqual(result.structuredContent.parts, tours[0].parts)
    else assert.ok(['revision_conflict', 'studio_refused'].includes(result?._meta?.['com.runeditrun/error']?.code ?? error?.data?.code))
  }
  assert.deepEqual(await f.tool('placement.publish', payload),
    { sequenceId, url: tours[0].url, parts: tours[0].parts, created: false })
})
