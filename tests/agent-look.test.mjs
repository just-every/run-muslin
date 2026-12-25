import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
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
  // Noise is the worst case for a PNG and still fits one request.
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

test('a moved-in company finds, corrects, takes back and erases what the old product held', async t => {
  const f = await fixture(t, ['studio:transfer', 'studio:evidence:source', 'studio:proof'])
  await f.upgradeSchema()
  const picture = green => PNG.sync.write(Object.assign(new PNG({ width: 40, height: 40 }), { data: Buffer.alloc(6400, green) })).toString('base64')
  const drive = { product: 'media-library', sourceSet: 'drive', asOf: '2026-12-01T00:00:00Z' }
  const file = (path, green) => ({ path, mimeType: 'image/png', base64: picture(green) })
  const own = { ...drive,
    items: [{ sourceId: 'Öppet hus/IMG_1.png', title: 'Red jacket by the lake', media: { path: 'a.png' } }, { sourceId: 'ADS/b.png', media: { path: 'b.png' } }],
    files: [file('a.png', 90), file('b.png', 120)] }
  const say = (decision, terms) => [{ sourceId: 'mail', version: 1, action: 'publication', decision, terms }]
  const uses = (observedState, observedAt) => [{ id: 'reviews', destination: 'https://example.test/reviews', observedState, observedAt }]
  const quotes = { ...drive, product: 'senja', sourceSet: 'wall', items: [
    { sourceId: 'ada', text: 'It paid for itself.', contributor: { name: 'Ada', email: 'Ada@Customer.example' }, uses: uses('live', '2026-12-01T00:00:00Z') },
    { sourceId: 'bo', text: 'Never cold again.', contributor: { name: 'Bo', email: 'bo@customer.example' }, permissions: say('withdrawn', 'Please stop.') }] }
  const search = (payload, auth) => f.tool('asset.search', payload, auth)

  // A wrong batch names the part to correct.
  assert.equal((await f.tool('import.preview', { ...own, asOf: '01/12/2026' }, f.token, 'invalid_input')).field, 'asOf')
  // Which files the company made is a person's statement. An agent brings them in and lists them, no more.
  const statement = { origin: 'company', rightsRef: "Owner's statement" }
  assert.match((await f.tool('import.apply', { ...own, ...statement }, f.token, 'studio_refused')).reason, /signed in.*Import sources/s)
  assert.equal(await count(f, 'SELECT count(*) AS n FROM studio_import'), 0)
  const { attached } = await f.tool('import.apply', own)
  await f.tool('import.apply', quotes)
  assert.equal((await search({})).items.length, 2)
  assert.deepEqual((await search({ imported: true, kind: 'creative' })).items.map(item => [item.origin, item.imported.permission]),
    [['unverified', 'unknown'], ['unverified', 'unknown']])
  const terms = { holder: 'Example', terms: 'Website', evidence: 'Statement', channels: ['website'], publishers: [origin], purposes: ['Launch'],
    audiences: ['Public'], territories: ['Worldwide'], edits: ['crop', 'text'] }
  await f.tool('rights.record_evidence', { assetId: attached[0].assetId, ...terms }, f.token, 'studio_refused')
  const sourceIds = own.items.map(item => item.sourceId)
  assert.deepEqual(await f.native('import.vouch', { product: 'media-library', sourceSet: 'drive', rightsRef: statement.rightsRef, sourceIds: [...sourceIds, 'gone.png'] }),
    { company: sourceIds, kept: [], notFound: ['gone.png'] })

  const { items: [found], total } = await search({ query: 'oppet LAKE' })
  assert.deepEqual([total, found.id, found.origin, found.imported.permission], [1, attached[0].assetId, 'company', 'company'])
  const seen = await f.invoke('asset.search', { assetId: found.id, look: true }, f.token)
  assert.equal(sha(bytesOf(pictures(seen)[0])), found.digest)

  // Nobody recorded an answer from Ada, so that is what it says. Without the scope the words stay out and the gap is named.
  const open = await search({ kind: 'customer', inUse: true, permission: 'uncovered', asked: false })
  assert.deepEqual(open.items.map(({ id, imported }) => [id, imported.sourceId, imported.permission]), [[null, 'ada', 'unknown']])
  const plain = await f.authorize('plain', 'studio:read')
  const reply = await f.invoke('asset.search', { kind: 'customer' }, plain)
  assert.deepEqual([reply.result.structuredContent.items, reply.result.structuredContent.withheld], [[], 2])
  assert.doesNotMatch(JSON.stringify(reply), /customer\.example|paid for itself/i)
  // Nor can a guess be tested by what the count does.
  for (const query of ['ada', 'nobody']) assert.equal((await f.invoke('asset.search', { query }, plain)).result.structuredContent.withheld, 2)
  const { requestId } = await f.tool('proof.request.prepare', { key: 'ada', participant: { name: 'Ada', contact: 'ada@customer.example' },
    prompts: ['May we keep your words?'], recordingTerms: 'Private until you choose.', choices: [] })
  assert.deepEqual((await search({ query: 'ada' })).items[0].imported.requests, [{ requestId, name: 'Ada', state: 'prepared' }])
  assert.equal((await search({ kind: 'customer', asked: false })).items[0].imported.sourceId, 'bo')

  await f.tool('import.apply', { ...drive, product: 'senja', sourceSet: 'wall', items: [{ sourceId: 'ada', uses: uses('removed', '2026-12-02T00:00:00Z') }] })
  assert.equal((await search({ kind: 'customer', inUse: true })).total, 0)

  // The company's own file can carry a permission, and then taking the import back leaves it alone.
  await f.tool('rights.record_evidence', { assetId: found.id, ...terms })
  const undone = await f.tool('import.undo', { product: 'media-library', sourceSet: 'drive' })
  assert.deepEqual([undone.removed.map(row => row.sourceId), undone.kept.map(row => row.sourceId)], [['ADS/b.png'], ['Öppet hus/IMG_1.png']])
  assert.equal(await count(f, 'SELECT count(DISTINCT digest) AS n FROM studio_files'), 1)
  assert.deepEqual((await f.tool('import.apply', own)).receipts.map(row => row.status), ['unchanged', 'applied'])
  assert.deepEqual((await search({ imported: true, kind: 'creative' })).counts.permissions, { company: 1, unknown: 1 })
  const wall = await f.tool('import.undo', { product: 'senja', sourceSet: 'wall' })
  assert.deepEqual([wall.removed.map(row => row.sourceId), wall.kept.map(row => row.sourceId)], [['ada'], ['bo']])
  // Somebody in the company's picture says stop, and the old product exports it. The permission recorded before ends too.
  const allowed = async () => (await f.tool('rights.check', { assetId: found.id, channel: 'website', publisher: origin, purpose: 'Launch', audience: 'Public', territory: 'Worldwide' })).allowed
  assert.equal(await allowed(), true)
  await f.tool('import.apply', { ...own, items: [{ ...own.items[0], permissions: say('withdrawn', 'Please stop.') }] })
  assert.equal(await allowed(), false)

  // Bo asks for everything to go. The same export does not bring Bo back.
  const eraser = await f.authorize('eraser', 'studio:erasure', 'muslin-erasure')
  const { recordId } = (await search({ query: 'never cold' })).items[0].imported
  const erased = await f.rpc(eraser, 'tools/call', { name: 'muslin.proof.erase', arguments: { payload: { recordId }, idempotency_key: 'bo' } })
  assert.equal(erased.result.structuredContent.erased, true)
  assert.equal(await count(f, "SELECT count(*) AS n FROM agent_door_calls WHERE outcome LIKE '%Never cold again%'"), 0)
  assert.deepEqual((await f.tool('import.apply', quotes)).receipts.map(row => row.field ?? row.status), ['applied', 'source.erased'])
  // An original takes its imported words and bytes with it.
  await f.native('proof.erase', { assetId: found.id })
  assert.equal((await search({ query: 'red jacket' })).total, 0)
  assert.equal(await count(f, `SELECT count(*) AS n FROM studio_files WHERE digest='${found.digest}'`), 0)
})

test('an imported no is not asked again, stays after undo, and an erased row stays gone', async t => {
  const f = await fixture(t, ['studio:transfer', 'studio:evidence:source', 'studio:proof', 'studio:contact'])
  await f.upgradeSchema()
  const wall = { product: 'senja', sourceSet: 'wall', asOf: '2026-12-01T00:00:00Z' }
  const say = (action, decision, version = 1) => [{ sourceId: 'mail', version, action, decision }]
  const person = (name, permissions) => ({ sourceId: name, text: 'Words of ' + name, contributor: { name, email: name + '@customer.example' }, permissions })
  await f.tool('import.apply', { ...wall, items: [person('Willa', say('publication', 'withdrawn')), person('Cy', say('recording', 'declined')),
    { ...person('Bo'), legacyConsent: { choice: 'No' } }, { ...person('Bea'), legacyConsent: { choice: 'No thanks' } }, { ...person('Ana'), legacyConsent: { choice: 'approved' }, attachments: ['ana.png'] }],
    files: [{ path: 'ana.png', mimeType: 'image/png', base64: PNG.sync.write(new PNG({ width: 16, height: 16 })).toString('base64') }] })
  // A picture that came with somebody's words is named beside them.
  const kept = (await f.tool('asset.search', { query: 'Words of' })).items.map(({ imported }) => [imported.contributor.name, imported.attachments])
  assert.deepEqual(kept.filter(([, files]) => files), [['Ana', ['ana.png']]])
  const ask = (name, contact = name.toLowerCase() + '@customer.example') => ({ key: name + contact.length, participant: { name, contact },
    prompts: ['May we ask?'], recordingTerms: 'Private until you choose.', choices: [] })
  // Whoever imports reads every answer of the consent column, and which of them is a no here.
  const answers = ['Yes', 'Yes', 'Nope', 'Rather not'].map((choice, i) => ({ ...person('Form ' + i), legacyConsent: { choice } }))
  assert.deepEqual((await f.tool('import.preview', { ...wall, sourceSet: 'form', items: answers })).consentWords, [
    { said: 'Yes', records: 2, countsAsNo: false }, { said: 'Nope', records: 1, countsAsNo: true }, { said: 'Rather not', records: 1, countsAsNo: false }])
  for (const name of ['Willa', 'Cy', 'Bo', 'Bea']) assert.match((await f.tool('proof.request.prepare', ask(name), f.token, 'studio_refused')).reason, /already said no/)
  assert.equal(await count(f, 'SELECT count(*) AS n FROM proof_requests'), 0)
  // Only the name is the same, so the agent is told and can check. An old "approved" is no permission, and no refusal either.
  assert.equal((await f.tool('proof.request.prepare', ask('Willa', 'other.willa@elsewhere.example'))).possibleNo.recordIds.length, 1)
  const ana = await f.tool('proof.request.prepare', ask('Ana'))
  assert.deepEqual([ana.saidNo, ana.earlierRequests], [undefined, undefined])
  assert.deepEqual((await f.tool('proof.request.prepare', { ...ask('Ana', 'Ana@customer.example'), key: 'ana-again' })).earlierRequests, [{ requestId: ana.requestId, state: 'prepared' }])
  // A person can decide to ask again, and reads that there was a no.
  assert.equal((await f.native('proof.request.prepare', ask('Willa'))).saidNo.length, 1)
  // A later yes in the same evidence counts. A later "unknown" does not take a no back.
  await f.tool('import.apply', { ...wall, items: [person('Willa', say('publication', 'allowed', 2)), person('Cy', say('recording', 'unknown', 2))] })
  assert.ok((await f.tool('proof.request.prepare', { ...ask('Willa'), key: 'again' })).requestId)
  await f.tool('proof.request.prepare', ask('Cy'), f.token, 'studio_refused')
  // Whoever said yes in the old product and no in its next export has said no. An export of before does not undo it.
  const ida = choice => ({ ...wall, sourceSet: 'turn', asOf: choice === 'No' ? '2026-12-02T00:00:00Z' : wall.asOf,
    items: [{ ...person('Ida'), title: 'Release', legacyConsent: { choice, date: choice === 'No' ? '2026-12-02' : '2026-11-01' } }] })
  for (const [choice, status] of [['approved', 'applied'], ['No', 'applied'], ['approved', 'conflict']])
    assert.equal((await f.tool('import.apply', ida(choice))).receipts[0].status, status)
  await f.tool('proof.request.prepare', ask('Ida'), f.token, 'studio_refused')
  // An old export can spell the address its own way. The no is still found, and so is the record when they are erased.
  const odd = { ...wall, sourceSet: 'odd', items: [{ ...person('Joé', say('publication', 'declined')), contributor: { name: 'Joé', email: '\u201cjoe\u0301\u200b@xn--mller-kva.example.\u201d' } }] }
  await f.tool('import.apply', odd)
  await f.tool('proof.request.prepare', ask('Joé', 'jo\u00e9@m\u00fcller.example'), f.token, 'studio_refused')
  const { records } = await f.native('proof.erase', { email: 'jo\u00e9@m\u00fcller.example' })
  assert.equal(records.length, 1)
  await f.native('proof.erase', { email: 'jo\u00e9@m\u00fcller.example', recordIds: records.map(row => row.recordId) })
  assert.equal((await f.tool('import.preview', { ...odd, sourceSet: 'other' })).sources[0].field, 'source.erased')
  // The no can arrive between the request and the send.
  const eva = await f.tool('proof.request.prepare', ask('Eva'))
  await f.tool('import.apply', { ...wall, items: [person('Eva', say('publication', 'declined'))] })
  const send = await f.tool('proof.request.send', { requestId: eva.requestId, linkId: eva.linkId, key: 'first', intent: 'initial' }, f.token, 'studio_refused')
  assert.match(send.reason, /said no.*Nothing was sent/s)
  // This studio has no mail service, so nobody is asked to approve a mail that cannot leave.
  assert.match((await f.tool('proof.request.send', { requestId: ana.requestId, linkId: ana.linkId, key: 'first', intent: 'initial' }, f.token, 'studio_refused')).reason, /No eligible sender/)
  assert.equal(await count(f, 'SELECT count(*) AS n FROM proof_transport'), 0)

  const undone = await f.tool('import.undo', { product: 'senja', sourceSet: 'wall' })
  assert.deepEqual([undone.removed.map(row => row.sourceId), undone.kept.map(row => row.sourceId).sort()], [['Ana'], ['Bea', 'Bo', 'Cy', 'Eva', 'Willa']])

  // A customer's picture is not listed, nor read as a source, without the scope that reads customers.
  const picture = PNG.sync.write(Object.assign(new PNG({ width: 40, height: 40 }), { data: Buffer.alloc(6400, 77) })).toString('base64')
  const { attached } = await f.tool('import.apply', { ...wall, product: 'media-library', sourceSet: 'inbox',
    items: [{ sourceId: 'greta', media: { path: 'greta-at-home.png' }, contributor: { name: 'Greta' } }], files: [{ path: 'greta-at-home.png', mimeType: 'image/png', base64: picture }] })
  assert.deepEqual((await f.tool('asset.search', {})).items.map(item => item.name), ['greta-at-home.png'])
  const plain = await f.authorize('plain', 'studio:read studio:resource:source')
  assert.deepEqual((await f.tool('asset.search', {}, plain)).items, [])
  const read = await f.rpc(plain, 'resources/read', { uri: 'muslin://source/' + attached[0].assetId })
  assert.doesNotMatch(JSON.stringify(read), /greta-at-home/)
  // Nor can anybody vouch for it.
  const vouched = await f.native('import.vouch', { product: 'media-library', sourceSet: 'inbox', rightsRef: 'Ours', sourceIds: ['greta'] })
  assert.deepEqual([vouched.company, vouched.kept.length], [[], 1])

  // Yuki's owner added a line in the old product. A later export brings that as a new record, and the answer names both.
  const words = text => ({ ...wall, sourceSet: 'late', csv: `customer_name,customer_email,text,date\nVera,vera@customer.example,${text},2026-04-21\nOle,ole@customer.example,Ole words.,2026-04-22` })
  const [before] = (await f.tool('import.apply', words('So much progress.'))).receipts
  const edited = await f.tool('import.apply', words('So much progress. She passed!'))
  assert.deepEqual(edited.sameAnswer.map(group => group.map(row => [row.recordId === before.assetId, row.inThisBatch]).sort()), [[[false, true], [true, false]]])
  const older = edited.sameAnswer[0].find(row => !row.inThisBatch).sourceId
  assert.equal((await f.tool('import.undo', { product: 'senja', sourceSet: 'late', sourceIds: [older] })).removed.length, 1)
  assert.equal((await f.tool('import.apply', words('So much progress. She passed!'))).sameAnswer, undefined)
  // The next one corrects her line and no longer has Ole. The preview says both before anything is written.
  const third = role => ({ ...words(''), asOf: '2026-12-01T00:00:00Z', csv: `customer_name,customer_email,customer_tagline,text,date\nVera,vera@customer.example,${role},So much progress. She passed!,2026-04-21` })
  const ahead = await f.tool('import.preview', third('"Samoyed, Leeds"'))
  assert.deepEqual([ahead.alreadyHere.unchanged, ahead.alreadyHere.changed.length, ahead.alreadyHere.conflicts, ahead.absent.total], [0, 1, [], 1])
  assert.equal((await f.tool('import.apply', third('"Samoyed, Leeds"'))).receipts[0].status, 'applied')
  assert.equal((await f.tool('import.preview', third('Someone else'))).alreadyHere.conflicts[0].field, 'source.contributor.role')
  assert.deepEqual((await f.tool('asset.search', { imported: true, query: 'she passed' })).items.map(item => item.imported.contributor.role), ['Samoyed, Leeds'])

  // A row without an ID is the same row whether or not the agent gave it one.
  const eraser = await f.authorize('eraser', 'studio:erasure', 'muslin-erasure')
  const csv = 'customer_name,customer_email,text,date\nZoe,zoe@customer.example,Zoe words.,2026-02-02'
  const plainRow = { ...wall, csv }, namedRow = { ...plainRow, items: [{ csvRow: 1, sourceId: 'zoe' }] }
  for (const [sourceSet, first, second] of [['one', namedRow, plainRow], ['two', plainRow, namedRow]]) {
    const { receipts } = await f.tool('import.apply', { ...first, sourceSet })
    const erased = await f.rpc(eraser, 'tools/call', { name: 'muslin.proof.erase', arguments: { payload: { recordId: receipts[0].assetId }, idempotency_key: sourceSet } })
    assert.equal(erased.result.structuredContent.erased, true)
    for (const again of [first, second]) assert.equal((await f.tool('import.apply', { ...again, sourceSet })).receipts[0].field, 'source.erased')
  }
})

test('an agent brings a large original in by itself, in parts, and a refused one leaves nothing', async t => {
  const f = await fixture(t, ['studio:transfer', 'studio:evidence:source'])
  await f.upgradeSchema()
  const staged = () => count(f, "SELECT count(*) AS n FROM studio_files WHERE digest LIKE 'part:%'")
  // A full-size original: 8 MiB of a valid sound file.
  const wav = size => {
    const file = Buffer.alloc(size, 7)
    file.write('RIFF', 0); file.writeUInt32LE(size - 8, 4); file.write('WAVEfmt ', 8)
    for (const [at, value] of [[16, 16], [24, 48000], [28, 96000], [40, size - 44]]) file.writeUInt32LE(value, at)
    for (const [at, value] of [[20, 1], [22, 1], [32, 2], [34, 16]]) file.writeUInt16LE(value, at)
    file.write('data', 36)
    return file
  }
  const parts = (file, size) => Array.from({ length: Math.ceil(file.length / size) }, (_, i) => ({ sha256: sha(file), bytes: file.length,
    part: i + 1, parts: Math.ceil(file.length / size), base64: file.subarray(i * size, (i + 1) * size).toString('base64') }))
  const film = wav(8 * 1024 * 1024), path = 'films/tour.wav'
  const batch = (part, more = {}) => ({ product: 'media-library', sourceSet: 'drive', asOf: '2026-12-01T00:00:00Z',
    items: [{ sourceId: path, media: { path } }], files: [{ path, mimeType: 'audio/wav', ...part, ...more }] })
  const [one, two, three] = parts(film, 3_000_000)

  // One byte over: refused with its size and the limit at the first part.
  assert.match((await f.tool('import.apply', batch(one, { bytes: film.length + 1 }), f.token, 'studio_refused')).reason, /8388609 bytes.*8388608 bytes.*Nothing was stored/)
  assert.deepEqual([await staged(), await count(f, 'SELECT count(*) AS n FROM studio_import')], [0, 0])
  // Any order, and a part sent again after its answer was lost changes nothing.
  assert.deepEqual((await f.tool('import.apply', batch(three))).waiting[0].missing, [1, 2])
  await f.tool('import.apply', batch(one))
  assert.deepEqual((await f.tool('import.apply', batch(one))).waiting[0].missing, [2])
  const done = await f.tool('import.apply', batch(two))
  assert.equal(done.waiting, undefined)
  const [{ assetId }] = done.attached
  assert.equal((await f.tool('asset.search', { assetId })).items[0].digest, sha(film))
  assert.equal(await staged(), 0)
  // And out again: a company that leaves takes the exact file with it. Reading a customer's needs its scope.
  const out = []
  for (let part = 1, parts = 1; part <= parts; part++) {
    const { result } = await f.invoke('asset.search', { assetId, part }, f.token)
    out.push(Buffer.from(result.content.find(block => block.type === 'resource').resource.blob, 'base64'))
    parts = result.structuredContent.file.parts
    assert.equal(result.structuredContent.file.sha256, sha(film))
  }
  assert.deepEqual([out.length, sha(Buffer.concat(out))], [3, sha(film)])
  assert.match((await f.tool('asset.search', { assetId, part: 4 }, f.token, 'studio_refused')).reason, /from 1 to 3/)
  const ada = await f.tool('import.apply', { product: 'senja', sourceSet: 'wall', asOf: '2026-12-01T00:00:00Z',
    items: [{ sourceId: 'ada', contributor: { name: 'Ada' }, media: { path: 'ada.wav' } }], files: [{ path: 'ada.wav', mimeType: 'audio/wav', base64: wav(4000).toString('base64') }] })
  const plain = await f.authorize('plain', 'studio:read')
  assert.match(JSON.stringify(await f.invoke('asset.search', { assetId: ada.attached[0].assetId, part: 1 }, plain)), /No original you may read/)
  const again = await f.tool('import.apply', batch(two))
  assert.deepEqual([again.receipts[0].status, again.attached[0].assetId, again.waiting], ['unchanged', assetId, undefined])
  assert.equal(await count(f, `SELECT sum(length(data)) AS n FROM studio_files WHERE digest='${sha(film)}'`), Math.ceil(film.length / 3) * 4)
  // An early part comes without the quote it belongs to, also when the studio has the whole film already.
  const { items, ...early } = batch(one)
  const known = await f.tool('import.apply', { ...early, product: 'senja', sourceSet: 'wall' })
  assert.deepEqual([known.receipts, known.waiting[0].missing], [[], []])
  assert.match(known.waiting[0].next, /together with that item/)

  // The same for a single original, where a wrong part drops them all.
  const jingle = wav(5000), about = { name: 'jingle.wav', mime: 'audio/wav', origin: 'company', source: 'Drive', rightsRef: 'Ours' }
  const send = ({ base64, ...part }, refusal) => f.tool('asset.ingest', { ...about, ...part, bytesBase64: base64 }, f.token, refusal)
  const [head, tail] = parts(jingle, 3000)
  await send(head)
  assert.match((await send({ ...tail, base64: head.base64 }, 'studio_refused')).reason, /They were dropped/)
  assert.deepEqual((await send(head)).waiting.missing, [2])
  const { id } = await send(tail)
  assert.equal((await send(tail)).id, id)
  assert.equal((await f.tool('asset.search', { assetId: id })).items[0].digest, sha(jingle))

  // Parts nobody finishes stay for a day. The scheduled job drops them after that.
  await send(parts(wav(7000), 3000)[0])
  const health = async () => { const r = await f.request('/health'); return { code: r.status, ...await r.json() } }
  assert.deepEqual((await health()).scheduledJob, { lastRun: null, late: false })
  await f.scheduled()
  assert.ok(await staged())
  const ran = await health()
  assert.deepEqual([ran.code, ran.status, ran.ok, ran.needs, ran.scheduledJob.late], [200, 'ok', true, [], false])
  assert.ok(Date.parse(ran.scheduledJob.lastRun) > 0)
  // An installation that stopped half way through an update says so, by the name of what is missing.
  const files = (await readdir('migrations/core')).filter(file => file.endsWith('.sql')).sort(), last = files.pop()
  await f.storage().prepare('CREATE TABLE d1_migrations(name TEXT)').run()
  await f.storage().prepare('INSERT INTO d1_migrations SELECT value FROM json_each(?)').bind(JSON.stringify(files)).run()
  const halfway = await health()
  assert.deepEqual([halfway.code, halfway.ok, halfway.needs.length], [503, false, 1])
  assert.ok(halfway.needs[0].includes(last))
  await f.storage().prepare('INSERT INTO d1_migrations VALUES(?)').bind(last).run()
  assert.equal((await health()).code, 200)
  await f.storage().prepare("UPDATE studio_files SET part=part+? WHERE digest LIKE 'part:%' AND part<0").bind(25 * 3600 * 1000).run()
  await f.scheduled()
  assert.equal(await staged(), 0)

  // With a person's approval on every call a part waits for the answer. A no takes it out of the store.
  const headers = { Cookie: f.cookie }
  assert.equal((await f.request('/agents/api/policy', { method: 'PUT', headers, body: { document: heldPolicy('sensitive') } })).status, 200)
  const secret = wav(6000), [first] = parts(secret, 3000)
  const { approval: { id: held } } = await f.tool('import.apply', batch(first, { path: 'secret.wav' }), f.token, 'approval_required')
  const kept = () => f.storage().prepare("SELECT count(*) AS n FROM agent_door_approvals WHERE instr(saved,?)").bind(first.base64).first('n')
  assert.equal(await kept(), 1)
  const { approval } = await (await f.request('/agents/api/approvals/' + held, { headers })).json()
  assert.equal((await f.request(`/agents/api/approvals/${held}/reject`, { headers, body: { revision: approval.revision, summary_sha256: approval.summary_sha256 } })).status, 200)
  assert.deepEqual([await kept(), await staged()], [0, 0])
})

test('one erasure takes every imported record of a person, and no later export brings them back', async t => {
  const f = await fixture(t, ['studio:transfer', 'studio:evidence:source', 'studio:proof'])
  await f.upgradeSchema()
  const wall = { product: 'senja', sourceSet: 'wall', asOf: '2026-12-01T00:00:00Z' }
  const said = (sourceId, name, email, text, more = {}) => ({ sourceId, text, contributor: { name, ...(email && { email }) }, ...more })
  const items = [said('a1', 'Ada Bell', 'Ada@Customer.example', 'It paid for itself.'), said('a2', 'Ada B.', 'ada@customer.example ', 'Second winter.'),
    said('b1', 'Ada Bell', 'ada.bell@elsewhere.example', 'Another Ada.'), said('c1', 'Cy', 'cy@customer.example', 'Warm.')]
  const { receipts } = await f.tool('import.apply', { ...wall, items })
  const id = Object.fromEntries(items.map((item, i) => [item.sourceId, receipts.find(row => row.assetId && i === receipts.indexOf(row)).assetId]))
  const video = { ...wall, product: 'company', sourceSet: 'inbox', items: [said('a3', 'Ada Bell', 'ada@customer.example', 'Third.', {
    permissions: [{ sourceId: 'mail', version: 1, action: 'publication', decision: 'withdrawn' }] })] }
  id.a3 = (await f.tool('import.apply', video)).receipts[0].assetId
  const eraser = await f.authorize('eraser', 'studio:erasure', 'muslin-erasure')
  const erase = async (payload, key) => {
    const reply = await f.rpc(eraser, 'tools/call', { name: 'muslin.proof.erase', arguments: { payload, idempotency_key: key } })
    return reply.result?.structuredContent ?? reply.result?._meta?.[failure] ?? reply.error.data
  }
  // The list first. A shared name is named and never taken by itself.
  const email = 'ada@customer.example', list = await erase({ email }, 'list')
  assert.deepEqual([list.erased, list.records.map(row => row.recordId).sort(), list.possible.map(row => row.recordId)],
    [false, [id.a1, id.a2, id.a3].sort(), [id.b1]])
  // Permission to erase is not permission to read what customers gave.
  assert.doesNotMatch(JSON.stringify(list), /Ada|elsewhere/)
  assert.equal(await count(f, 'SELECT count(*) AS n FROM studio_import'), 5)
  assert.match((await erase({ email, recordIds: [id.a1, id.a2] }, 'short')).reason, /Nothing was erased.*Missing/s)
  assert.match((await erase({ email, recordIds: [id.a1, id.a2, id.a3, id.c1] }, 'wide')).reason, /Nothing was erased.*not records of this address/s)
  const recordIds = [id.a1, id.a2, id.a3]
  assert.equal((await erase({ email, recordIds }, 'all')).erased, true)
  // A second try after a lost answer is no error.
  assert.equal((await erase({ email, recordIds }, 'all again')).erased, true)
  const { items: left } = await f.tool('asset.search', { kind: 'customer' })
  assert.deepEqual(left.map(item => item.imported.sourceId).sort(), ['b1', 'c1'])
  // The same export, and a later one with a new row of hers under another ID.
  assert.deepEqual((await f.tool('import.apply', { ...wall, items: [...items, said('a9', 'Ada', email, 'New words.')] })).receipts.map(row => row.field ?? row.status),
    ['source.erased', 'source.erased', 'unchanged', 'unchanged', 'source.erased'])
  assert.equal((await f.tool('import.apply', video)).receipts[0].field, 'source.erased')
  const seen = await f.tool('import.preview', { ...wall, items })
  assert.deepEqual(seen.sources.map(row => row.field ?? row.status), ['source.erased', 'source.erased', 'ready', 'ready'])
  assert.deepEqual([seen.counts.acceptedSources, seen.counts.rejectedSources], [2, 2])
  // Her no went with the record, so the erasure itself keeps an agent from asking again.
  assert.match((await f.tool('proof.request.prepare', { key: 'ada', participant: { name: 'Ada', contact: email }, prompts: ['May we?'],
    recordingTerms: 'Private until you choose.', choices: [] }, f.token, 'studio_refused')).reason, /was erased here/)
  for (const table of ['studio_import', 'studio_erased', 'agent_door_calls', 'agent_door_audit', 'agent_door_approvals', 'agent_door_events'])
    for (const { value } of (await f.storage().prepare(`SELECT json_array(${(await f.storage().prepare(`PRAGMA table_info(${table})`).all()).results.map(row => row.name)}) AS value FROM ${table}`).all()).results)
      assert.doesNotMatch(value, /ada@customer\.example|paid for itself/i, table)
})
