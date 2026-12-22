import assert from 'node:assert/strict'
import test from 'node:test'
import { PNG } from 'pngjs'
import { heldPolicy } from './agent-crypto.mjs'
import { fixture, origin, sha, swatch } from './studio-worker.mjs'

// Run after pnpm run build.
const failure = 'com.runeditrun/error'
const pictures = reply => (reply.result?.content ?? []).filter(item => item.type === 'image')
const bytesOf = picture => Buffer.from(picture.data, 'base64')
const scope = 'studio:read studio:evidence:cut'
const count = (f, sql) => f.storage().prepare(sql).first('n')

function withheld(reply, code) {
  assert.equal(reply.result?._meta?.[failure]?.code ?? reply.error?.data?.code, code)
  assert.equal(reply.result?.structuredContent, undefined)
  assert.deepEqual(pictures(reply), [])
}

test('an agent looks at two versions and publishes only the one that passes', async t => {
  const f = await fixture(t, ['studio:evidence:cut', 'studio:resource:placement'])
  await f.upgradeSchema()
  const { assetId, grant, original, withdraw } = await swatch(f.tool)
  const second = await f.tool('project.edit', { cutId: original.id, hook: 'Autumn colours' })
  const look = (cut, auth = f.token) => f.invoke('job.status', { jobId: cut.id, look: true }, auth)
  const records = await count(f, 'SELECT count(*) AS n FROM studio_records')
  for (const cut of [original, second]) {
    const reply = await look(cut)
    const [picture, ...rest] = pictures(reply)
    assert.deepEqual(rest, [])
    assert.equal(picture.mimeType, 'image/png')
    assert.equal(sha(bytesOf(picture)), cut.digest)
    assert.deepEqual(reply.result.structuredContent.look, { mimeType: 'image/png', bytes: bytesOf(picture).length, exact: true })
    assert.deepEqual(pictures(await f.invoke('job.status', { jobId: cut.id }, f.token)), [])
  }
  assert.equal(await count(f, 'SELECT count(*) AS n FROM studio_records'), records)
  assert.deepEqual((await f.tool('placement.find', { assetId })).items, [])

  withheld(await look(original, await f.authorize('plain', 'studio:read')), 'insufficient_scope')
  const reader = await f.authorize('looker', scope)
  assert.equal(pictures(await look(original, reader)).length, 1)
  withheld(await f.invoke('job.status', { captureId: 'x', look: true }, reader), 'studio_refused')

  const pause = async paused => assert.equal((await f.request('/agents/api/pause',
    { headers: { Cookie: f.cookie }, body: { paused } })).status, 200)
  await pause(true)
  withheld(await look(original, reader), 'agents_paused')
  await pause(false)

  const link = await f.tool('placement.publish', { cutId: second.id, destination: 'Hero', controller: 'Desk' })
  assert.equal((await f.request(link.url)).status, 200)
  assert.deepEqual((await f.tool('placement.find', { assetId })).items.map(item => item.cutId), [second.id])

  await withdraw(grant.id)
  for (const cut of [original, second]) withheld(await look(cut), 'studio_refused')
})

test('a large version arrives as a full-size copy, and an erased one not at all', async t => {
  const f = await fixture(t, ['studio:evidence:cut'])
  await f.upgradeSchema()
  // Noise is the worst case for a PNG and still fits the 1 MiB request.
  const png = new PNG({ width: 480, height: 480 })
  let seed = 7
  for (let i = 0; i < png.data.length; i += 4) {
    for (let c = 0; c < 3; c++) png.data[i + c] = (seed = Math.imul(seed, 1103515245) + 12345 >>> 0) >>> 16
    png.data[i + 3] = 255
  }
  const { original, assetId } = await swatch(f.tool)
  const { id: noise } = await f.tool('asset.ingest', { name: 'noise.png', mime: 'image/png', origin: 'company',
    bytesBase64: PNG.sync.write(png, { colorType: 2 }).toString('base64'), source: 'Synthetic noise', rightsRef: 'Fixture terms' })
  await f.tool('rights.record_evidence', { assetId: noise, holder: 'Example', terms: 'Website', evidence: 'Fixture terms',
    channels: ['website'], publishers: [origin], purposes: ['Launch'], audiences: ['Public'], territories: ['Worldwide'], edits: ['crop', 'text'] })
  const cut = await f.tool('variant.make', { assetId: noise, briefId: original.briefId, channel: 'website', publisher: origin,
    purpose: 'Launch', territory: 'Worldwide', format: 'landscape', alt: 'Noise' })
  const look = id => f.invoke('job.status', { jobId: id, look: true }, f.token)
  const reply = await look(cut.id)
  const [picture] = pictures(reply)
  assert.equal(picture.mimeType, 'image/jpeg')
  assert.equal(reply.result.structuredContent.look.exact, false)
  const { decode } = await import('jpeg-js')
  const { width, height } = decode(bytesOf(picture))
  assert.deepEqual([width, height], [1920, 1080])

  assert.equal((await f.native('proof.erase', { assetId })).erased, true)
  withheld(await look(original.id), 'studio_refused')
  assert.equal(pictures(await look(cut.id)).length, 1)

  // A film still can be far larger than a card. It is refused by its header, before anything is decoded.
  const still = Buffer.alloc(1024 * 1024 + 1)
  PNG.sync.write(new PNG({ width: 16, height: 16 })).copy(still)
  still.writeUInt32BE(3840, 16)
  still.writeUInt32BE(2160, 20)
  const db = f.storage()
  await db.prepare('DELETE FROM studio_outputs WHERE cut_id=?').bind(cut.id).run()
  for (let at = 0; at < still.length; at += 256000)
    await db.prepare('INSERT INTO studio_outputs VALUES(?,?,?)').bind(cut.id, at, [...still.subarray(at, at + 256000)]).run()
  await db.prepare("UPDATE studio_records SET body=json_set(body,'$.digest',?) WHERE id=?").bind(sha(still), cut.id).run()
  const large = await look(cut.id)
  withheld(large, 'studio_refused')
  assert.match(large.result._meta[failure].reason, /3840×2160/)
})

test('an approved look returns the image on collection and never keeps it', async t => {
  const f = await fixture(t)
  await f.upgradeSchema()
  const { original } = await swatch(f.tool)
  const issue = await f.pair()
  const policy = heldPolicy()
  await issue.adopt({ ...policy, rules: [policy.rules[0]] })
  const exp = Math.floor(Date.now() / 1000) + 240
  const auth = await issue(scope, false, { jti: 'looker', exp })
  const call = (auth, requestState) => f.rpc(auth, 'tools/call', { name: 'muslin.job.status',
    arguments: { payload: { jobId: original.id, look: true } }, requestState })
  const pending = await call(auth)
  withheld(pending, 'approval_required')
  const path = '/agents/api/approvals/' + pending.result._meta[failure].approval.id
  const person = async (path, body) => (await f.request(path, { headers: { Cookie: f.cookie }, body })).json()
  const { revision, summary_sha256 } = (await person(path)).approval
  assert.equal((await person(path + '/approve', { revision, summary_sha256 })).approval.state, 'executed')
  const reply = await call(auth, pending.result.requestState)
  assert.equal(reply.result.structuredContent.id, original.id)
  assert.equal(sha(bytesOf(pictures(reply)[0])), original.digest)
  const kept = await f.storage().prepare('SELECT max(length(result)) AS n FROM agent_door_approvals').first('n')
  assert.ok(kept < 20_000, 'the saved approval holds ' + kept + ' characters')
  // Another sponsor cannot look, and a retired credential sees nothing.
  await issue.adopt({ ...policy, rules: [{ id: 'all', class: '*', do: 'autonomous' }] })
  const other = await call(await issue(scope, true))
  assert.ok(other.result?._meta?.[failure])
  assert.deepEqual(pictures(other), [])
  await issue.retire('looker', exp)
  withheld(await call(auth), 'unauthenticated')
})

test('every tool describes its payload, and the descriptions assert nothing', async t => {
  const f = await fixture(t)
  await f.upgradeSchema()
  const jobs = {
    'muslin-studio': 'studio:read studio:edit studio:rights studio:capture studio:render studio:transfer studio:proof studio:contact studio:delivery studio:removal',
    'muslin-archive': 'studio:archive',
  }
  const tools = new Map()
  for (const [job, scope] of Object.entries(jobs)) {
    const auth = await f.authorize(job, scope, job)
    for (const tool of (await f.rpc(auth, 'tools/list', {})).result.tools) tools.set(tool.name, tool)
  }
  for (const name of ['proof.request.prepare', 'import.apply', 'generation.start', 'archive.restore', 'capture.prepare', 'delivery.prepare'])
    assert.ok(tools.has('muslin.' + name), name)
  // An assertion here would replace the studio's own refusal, which names the field.
  // The first creative's tools type a few fields and always have.
  const typed = ['asset.ingest', 'brief.save', 'project.edit', 'rights.record_evidence', 'rights.check', 'rights.record_withdrawal',
    'variant.make', 'placement.publish', 'placement.find', 'placement.remove'].map(name => 'muslin.' + name)
  function annotates(schema, path, allowed) {
    const { properties, items, ...rest } = schema
    assert.deepEqual(Object.keys(rest).filter(key => !allowed.includes(key)), [], path)
    assert.ok(rest.description || rest.type, path)
    for (const [key, child] of Object.entries(properties ?? {})) annotates(child, path + '.' + key, allowed)
    if (items) annotates(items, path + '[]', allowed)
  }
  for (const [name, tool] of tools) {
    const payload = tool.inputSchema.properties.payload
    if (!payload) continue // events.list takes its own arguments.
    assert.ok(payload.properties && !payload.description.startsWith('Native action'), name)
    const { type, additionalProperties, ...annotations } = payload
    assert.equal(type, 'object')
    assert.ok(additionalProperties === undefined || additionalProperties === true, name)
    annotates(annotations, name, ['description', 'examples', ...(typed.includes(name) ? ['type'] : [])])
  }
})
