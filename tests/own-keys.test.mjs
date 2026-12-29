import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import surface from '../agent-surface.json' with { type: 'json' }
import { ownerSigninDigest } from '../src/modules/operator-auth/owner-signin-grant.mjs'
import { autonomousPolicy } from './agent-crypto.mjs'
import { fixture, origin, swatch } from './studio-worker.mjs'

// Run after pnpm run build. An owner's own agent works on the emitted Worker with a key made on /agents/keys.
// MUSLIN_PUBLISHED_WORKER names the dist/server of the version before own keys, for the update and the way back.
const published = process.env.MUSLIN_PUBLISHED_WORKER
const day = 86_400_000
const code = reply => reply.result?._meta?.['com.runeditrun/error']?.code ?? reply.error?.data?.code

/** The owner's pages and API with one session, and calls with a bearer as the owner's agent makes them. */
function hands(f, cookie) {
  const person = async (path, body, method) => {
    const response = await f.request('/agents/api/' + path, { headers: { Cookie: cookie }, body, method })
    return { status: response.status, ...await response.json() }
  }
  const page = async path => (await f.request(path, { headers: { Cookie: cookie } })).text()
  const make = async (access, name = access + ' agent') => {
    const { status, key, connect } = await person('keys', { name, access, days: 30 })
    assert.equal(status, 201)
    assert.equal(connect.address, origin + '/mcp')
    // What the owner runs in a terminal never holds the key. Both clients call this key's connection by the same name.
    const connection = /^\[mcp_servers\.([\w-]+)\]/.exec(connect.codex)[1]
    assert.ok(!connect.claude_code.includes(key.token) && connect.codex.includes(key.token))
    assert.ok(connect.claude_code.includes(connection) && connect.claude_code.includes(connect.address))
    return { ...key, connection }
  }
  const answer = async (id, action = 'approve') => {
    const { approval } = await person('approvals/' + id)
    return person(`approvals/${id}/${action}`, { revision: approval.revision, summary_sha256: approval.summary_sha256 })
  }
  return { person, page, make, answer, stop: key => person(`agents/${encodeURIComponent(key.agent)}/revoke`, {}) }
}
const call = (f, token, name, args) => f.rpc(token, 'tools/call', { name: 'muslin.' + name, arguments: args })
const read = (f, token, name, payload = {}) => call(f, token, name, { payload })

test('an owner without a Business or mail lets an agent look or work, answers it, pauses it and stops it', async t => {
  const f = await fixture(t, [], undefined, { bindings: { MAIL_PROVIDER: 'none' } })
  await f.upgradeSchema()
  // What a setup link leaves in the browser. Nobody could mail this owner anything.
  const cookie = await f.sessionFor('owner-native', true), owner = hands(f, cookie)
  assert.match(await owner.page('/app'), /<body[^>]* data-owner>/)
  assert.match(await owner.page('/agents'), /href="\/agents\/keys"/)
  const form = await owner.page('/agents/keys')
  assert.match(form, /data-own-key-form/)
  // The owner reads what looking means here before they choose it, and once is enough.
  assert.match(form, /<div id="access-look"><p class="meta">It reads\. It cannot change anything\. It also reads what your customers wrote, said or filmed for you/)
  assert.equal(form.split('your customers wrote').length, 2)
  const { assetId, original } = await swatch(f.tool)

  const look = await owner.make('look'), work = await owner.make('work')
  const tools = async key => (await f.rpc(key.token, 'tools/list', {})).result.tools
  const writers = new Set(surface.tools.filter(tool => !tool.readOnly).map(tool => tool.name))
  const seen = await tools(look)
  assert.deepEqual(seen.filter(tool => writers.has(tool.name)), [])
  for (const name of ['asset.search', 'placement.find', 'proof.response.read', 'outside.list']) assert.ok(seen.some(tool => tool.name === 'muslin.' + name), name)
  const offered = (await tools(work)).map(tool => tool.name)
  for (const name of ['asset.ingest', 'variant.make', 'placement.publish', 'proof.request.send']) assert.ok(offered.includes('muslin.' + name), name)
  // A key never does what nobody would be asked about.
  for (const name of ['rights.record_evidence', 'rights.record_withdrawal', 'proof.erase', 'archive.export', 'import.apply']) assert.ok(!offered.includes('muslin.' + name), name)
  // Model clients refuse a tool whose schema offers a choice at its top.
  for (const tool of await tools(work)) assert.ok(!['anyOf', 'oneOf', 'allOf'].some(key => key in tool.inputSchema), tool.name)

  for (const { token } of [look, work]) assert.equal((await read(f, token, 'asset.search')).result.structuredContent.items[0].id, assetId)
  const publish = { payload: { cutId: original.id, destination: 'Home page', controller: 'Web desk' }, idempotency_key: 'first' }
  assert.equal(code(await call(f, look.token, 'placement.publish', publish)), 'insufficient_scope')
  // Both read who wants no more mail. Only the one that works can take it from another tool.
  const stop = { stops: [{ email: 'ada@customer.example', at: '2026-11-02', said_to: 'The shop' }], idempotency_key: 'round' }
  assert.equal(code(await call(f, look.token, 'stops.take', stop)), 'insufficient_scope')
  assert.equal((await call(f, work.token, 'stops.take', stop)).result.structuredContent.taken, 1)
  for (const { token } of [look, work]) assert.deepEqual((await call(f, token, 'stops.read', {})).result.structuredContent.stops.map(row => row.email), ['ada@customer.example'])

  // The owner wants to see what goes live. The agent waits for them and goes on with the same call.
  const document = autonomousPolicy()
  document.rules.push({ id: 'live', class: 'live', do: 'approval', approver: ['role:owner'], wait: 'P30D' })
  const { revision } = await owner.person('policy')
  assert.equal((await owner.person('policy', { document, revision }, 'PUT')).status, 200)
  const waiting = await call(f, work.token, 'placement.publish', publish)
  assert.equal(code(waiting), 'approval_required')
  const { id } = waiting.result._meta['com.runeditrun/error'].approval
  const decision = await owner.page('/agents/approvals/' + id)
  assert.match(decision, /data-approval-action="approve"/)
  // What a no does stands above its button, and the button names it.
  assert.match(decision, /<p id="decline-means"[^>]*>Decline ends this one request, and nothing in it happens\.[^<]*<\/p><p><button [^>]*data-approval-action="reject"[^>]*aria-describedby="decline-means"/)
  assert.equal((await owner.answer(id)).approval.state, 'executed')
  const placed = (await call(f, work.token, 'placement.publish', publish)).result.structuredContent
  assert.equal((await f.request(placed.url)).status, 200)
  // The agent cannot answer for its owner.
  assert.equal((await f.request('/agents/api/keys', { headers: { Authorization: 'Bearer ' + work.token }, body: { name: 'x', access: 'work', days: 1 } })).status, 403)

  await owner.person('pause', { paused: true })
  const paused = await read(f, work.token, 'asset.search')
  assert.equal(code(paused), 'agents_paused')
  assert.match(JSON.stringify(paused), /Lifting the pause is a person's step at \S*\/agents/)
  assert.equal((await owner.person('pause', { paused: false })).status, 200)
  assert.equal(code(await read(f, work.token, 'asset.search')), undefined)

  assert.equal((await owner.stop(look)).status, 200)
  assert.equal((await read(f, look.token, 'asset.search')).status, 401)
  assert.equal((await read(f, work.token, 'asset.search')).status, 200)
  for (const token of ['rerk_' + '0'.repeat(64), 'rerk_made-up']) assert.equal((await read(f, token, 'asset.search')).status, 401)
  // A key in its place is another agent under the same name. The list tells the owner which connection to remove.
  const next = await owner.make('look')
  assert.equal(next.name, look.name)
  assert.equal(new Set([look, work, next].flatMap(key => [key.agent, key.connection])).size, 6)
  assert.deepEqual([(await read(f, next.token, 'asset.search')).status, (await read(f, look.token, 'asset.search')).status], [200, 401])
  const { keys } = await owner.person('keys'), list = await owner.page('/agents/keys')
  assert.deepEqual(keys.map(key => [key.access, key.state]).sort(), [['look', 'active'], ['look', 'stopped'], ['work', 'active']])
  for (const key of [look, work, next]) assert.ok(list.includes(key.connection) && list.includes(key.agent))
  assert.ok(!JSON.stringify(keys).includes('rerk_') && !list.includes('rerk_'))
})

test('where mail reaches the owner, a key takes a sign-in or a mailed link of the last ten minutes', async t => {
  const mail = []
  const f = await fixture(t, [], undefined, {
    bindings: { MAIL_PROVIDER: 'resend', MAIL_FROM: 'studio@example.test', MAIL_API_KEY: 'synthetic' },
    async fetch(call) {
      mail.push(await call.json())
      return Response.json({ id: 'message-' + mail.length })
    },
  })
  await f.upgradeSchema()
  const ask = cookie => hands(f, cookie).person('keys', { name: 'Agent', access: 'look', days: 7 })
  assert.equal((await ask(f.cookie)).status, 201)

  // A browser left open since this morning, and one that a printed link signed in just now.
  const older = await f.sessionFor('owner-native')
  await f.storage().prepare('UPDATE oa_sessions SET created_at=created_at-660000').run()
  const printed = await f.sessionFor('owner-native', true)
  const waits = async cookie => {
    const { status, code } = await ask(cookie), page = await hands(f, cookie).page('/agents/keys')
    assert.deepEqual([status, code], [403, 'step_up_required'])
    assert.match(page, /data-own-key-confirm/)
    assert.doesNotMatch(page, /data-own-key-form/)
  }
  await waits(older)
  await waits(printed)

  const post = (path, fields, cookie) => f.navigate(path, fields, { Origin: origin, Cookie: cookie })
  assert.equal((await post('/auth/step-up', { action: 'credentials:mint', returnTo: '/agents/keys' }, older)).status, 303)
  assert.deepEqual([mail.length, [mail[0].to].flat()], [1, ['owner@example.test']])
  const token = new URL(/https:\/\/[^\s"<]+\/auth\/confirm\?token=[^\s"<]+/.exec(mail[0].text)[0]).searchParams.get('token')
  // The link counts in the browser that asked for it, and only there.
  assert.equal((await post('/auth/confirm', { token }, printed)).status, 400)
  assert.equal((await post('/auth/confirm', { token }, older)).status, 303)
  await waits(printed)
  assert.match(await hands(f, older).page('/agents/keys'), /data-own-key-form/)
  const { status, key } = await ask(older)
  assert.equal(status, 201)
  assert.equal((await read(f, key.token, 'asset.search')).status, 200)
  // Stopping takes away, so it waits for nothing.
  assert.equal((await hands(f, printed).stop(key)).status, 200)
})

const use = { purpose: 'Launch', territory: 'Worldwide', audience: 'Public', publisher: origin }
/** One customer's request, answered on their own private page. */
async function customer(f, key, answer = {}) {
  const name = 'Nadia Example', contact = key + '@customer.example'
  const { requestId, linkId } = await f.tool('proof.request.prepare', { key, participant: { name, contact }, prompts: ['What changed?'], recordingTerms: 'Private until you choose a use.',
    choices: [{ id: 'website', language: 'You may use this on the website.', scope: { ...use, channel: 'website', edits: ['verbatim', 'technical'], attribution: name, disclosure: 'No payment.' } }] })
  const link = new URL((await f.native('proof.request.packet', { requestId, linkId })).packet.url)
  const post = async (path, body) => {
    const response = await f.request(link.pathname + '/' + path, { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, body: { name, ...body } })
    assert.ok(response.ok, path + ' ' + response.status)
  }
  await post('answer', { outcome: 'returned', recordingAccepted: true, choices: ['website'], text: `It went out on time, says ${key}.`, ...answer })
  return { requestId, noMail: () => post('stop', {}), withdraw: (choice, more = { type: 'withdraw' }) => post('withdraw', { key: 'stop-' + choice, choice, ...more }) }
}

test('outside.list says by id what customers answered or took back, and what still waits', async t => {
  const f = await fixture(t, ['studio:proof', 'studio:evidence:response'])
  await f.upgradeSchema()
  const owner = hands(f, f.cookie), look = await owner.make('look'), since = new Date(Date.now() - day).toISOString()
  const list = async (from = since) => {
    const { result } = await call(f, look.token, 'outside.list', { since: from })
    assert.doesNotMatch(JSON.stringify(result), /Nadia|customer\.example|on time/)
    return result.structuredContent.events
  }
  const brief = [event => [event.kind, event.waits, event.open.args.requestId]]
  const told = async () => (await list()).map(...brief)
  assert.deepEqual(await list(), [])

  const first = await customer(f, 'first')
  await customer(f, 'no', { outcome: 'declined', recordingAccepted: undefined, choices: [], text: undefined })
    .then(({ requestId }) => { first.other = requestId })
  assert.deepEqual(await told(), [['wrote', true, first.requestId], ['declined', false, first.other]])
  assert.deepEqual(await list(new Date(Date.now() + day).toISOString()), [])

  // `open` is ready to call as it stands, beside the usual form.
  const [{ open }] = await list()
  const words = (await f.rpc(look.token, 'tools/call', { name: open.tool, arguments: open.args })).result.structuredContent
  assert.equal(words.response.originalText, 'It went out on time, says first.')
  assert.deepEqual((await read(f, look.token, 'proof.response.read', open.args)).result.structuredContent, words)
  assert.equal(code(await call(f, look.token, 'proof.response.read', {})), 'invalid_arguments')

  // Once an agent takes the answer in, nobody is woken for it again.
  const { receiptId } = words.response, { requestId } = first
  const { sourceId } = await f.tool('proof.source.attach', { requestId, key: 'taken', receiptId })
  assert.deepEqual(await told(), [['declined', false, first.other]])
  const { id: assetId } = await f.tool('asset.ingest', { requestId, sourceId, receiptId })
  const { id: briefId } = await f.tool('brief.save', { brand: 'Tidewater', product: 'Planner', colour: '#14342b', hook: 'Every crew covered', cta: 'See it',
    audience: 'Public', channel: 'website', purpose: 'Launch', claimEvidence: 'Planner page' })
  const cut = await f.tool('variant.make', { assetId, briefId, ...use, channel: 'website', format: 'contribution', cardFormat: 'square', alt: 'Quote' })
  const page = await f.tool('placement.publish', { cutId: cut.id, destination: 'Customer page', controller: 'Web desk' })
  await first.withdraw('website')
  await first.withdraw('private_intake')
  const stopped = ['asked_to_stop', true, requestId]
  assert.deepEqual(await told(), [['declined', false, first.other], stopped, stopped])
  const [, one] = await list()
  assert.equal((await call(f, look.token, 'proof.response.read', one.open.args)).result.structuredContent.withdrawalCount, 2)
  await f.tool('placement.remove', { placementId: page.id })
  assert.deepEqual(await told(), [['declined', false, first.other]])

  // An answer whose maker took everything back wakes nobody for its words. The withdrawal itself is told, and nothing is left to do.
  const second = await customer(f, 'second')
  await second.withdraw('private_intake')
  assert.deepEqual((await told()).slice(1), [['asked_to_stop', false, second.requestId]])
  // Somebody who asks for narrower terms waits for new ones.
  const third = await customer(f, 'third')
  await third.withdraw('website', { type: 'narrow', note: 'Only until March' })
  assert.deepEqual((await told()).slice(2).sort(), [['asked_to_stop', true, third.requestId], ['wrote', true, third.requestId]])
  // Within one moment the withdrawal comes first.
  await f.storage().prepare('UPDATE proof_withdrawals SET created_at=(SELECT created_at FROM proof_answers a WHERE a.id=answer_id)').run()
  assert.deepEqual((await told()).filter(([, , id]) => id === third.requestId).map(([kind]) => kind), ['asked_to_stop', 'wrote'])

  // Another administrator's customers are theirs, and Pause ends this read like any other.
  await f.storage().prepare("UPDATE proof_requests SET owner='somebody-else'").run()
  assert.deepEqual(await list(), [])
  // Whoever wants no more mail wants none from the company. What came with another tool or was erased is no news here.
  await third.noMail()
  await f.rpc((await owner.make('work')).token, 'tools/call', { name: 'muslin.stops.take', arguments: { stops: [{ email: 'ada@customer.example', at: '2026-11-02', said_to: 'The shop' }], idempotency_key: 'round' } })
  const [ended, ...more] = await list()
  assert.deepEqual([ended.kind, ended.waits, ended.open, more], ['asked_to_stop', false, { tool: 'muslin.stops.read', args: {} }, []])
  assert.deepEqual((await f.rpc(look.token, 'tools/call', { name: ended.open.tool, arguments: ended.open.args })).result.structuredContent.stops.map(stop => stop.email), ['third@customer.example', 'ada@customer.example'])
  await f.native('proof.erase', { email: 'third@customer.example', recordIds: [] })
  assert.deepEqual(await list(), [])
  await owner.person('pause', { paused: true })
  assert.equal(code(await call(f, look.token, 'outside.list', { since })), 'agents_paused')
})

/** The owner opens Muslin from the Business: its one-time row, and the two forms their browser posts. */
async function openFrom(f, issuer, sign) {
  const id = 'business_open:' + crypto.randomUUID(), token = randomBytes(32).toString('base64url'), now = Date.now(), iat = Math.floor(now / 1000)
  await f.storage().prepare(`INSERT INTO oa_business_opens(id,token_hash,operator_id,operator_version,created_at,expires_at,issuer_origin,tool_origin)
    SELECT ?,?,id,version,?,?,?,? FROM oa_operators WHERE id='owner-native'`).bind(id, await ownerSigninDigest(token), now, now + 60_000, issuer, origin).run()
  const statement = sign && { signed: await sign(id, iat) }
  const begun = await f.navigate('/auth/business-open', { token, ...statement }, { Origin: issuer })
  assert.equal(begun.status, 200)
  const done = await f.navigate('/auth/owner-signin', { businessOpen: id, ...statement }, { Origin: origin, Cookie: begun.cookie })
  assert.equal(done.status, 303)
  return done.cookie
}

test('with a Business, whoever only holds the deployment reads, and the owner who opens Muslin from it decides', async t => {
  const f = await fixture(t, [], undefined, { bindings: { MAIL_PROVIDER: 'none' } })
  await f.upgradeSchema()
  const issue = await f.pair()
  const holder = hands(f, await f.sessionFor('owner-native', true))
  const refused = async owner => assert.equal((await owner.person('keys', { name: 'Agent', access: 'look', days: 7 })).code, 'person_proof_required')
  await refused(holder)
  assert.equal((await holder.person('keys')).status, 200)
  const head = await f.request('/auth/business-open', { method: 'HEAD' })
  assert.equal(head.headers.get('rer-business-open-signed'), '1')
  const issuer = 'https://business.example.test'
  await refused(hands(f, await openFrom(f, issuer)))
  const owner = hands(f, await openFrom(f, issuer, issue.open)), key = await owner.make('look')
  assert.equal((await read(f, key.token, 'asset.search')).status, 200)
  assert.equal((await read(f, await issue('studio:read'), 'asset.search')).status, 200)
  // Stopping takes away, so it never waits for a better sign-in.
  assert.equal((await holder.stop(key)).status, 200)
  assert.equal((await read(f, key.token, 'asset.search')).status, 401)
})

test('a store of the published version keeps its people, requests and Business grants, forward and back', { skip: !published }, async t => {
  const f = await fixture(t, [], published)
  await f.upgradeSchema(undefined, '0039')
  // The published tools answer without the notice this fixture looks for, so the owner makes the picture in the studio.
  const { original } = await swatch(f.native), { original: other } = await swatch(f.native, {}, 60)
  const policy = autonomousPolicy()
  policy.rules.push({ id: 'live', class: 'live', do: 'approval', approver: ['role:owner'], wait: 'P30D' })
  const issue = await f.pair(policy, published), business = () => issue('studio:read studio:delivery')
  const ask = async key => call(f, await business(), 'placement.publish', { payload: { cutId: (key === 'later' ? other : original).id, destination: key, controller: 'Web desk' }, idempotency_key: key })
  const waiting = async key => (await ask(key)).result._meta['com.runeditrun/error'].approval.id
  const [before, later] = [await waiting('before'), await waiting('later')]
  const people = async () => (await f.storage().prepare('SELECT id,email,role,status,version FROM oa_operators ORDER BY id').all()).results
  const known = await people()

  await f.upgradeSchema('0039')
  await f.start()
  assert.deepEqual(await people(), known)
  const owner = hands(f, f.cookie)
  // A session from before the update does not say who made it, so it reads on and signs in once more to decide.
  const older = hands(f, await f.sessionFor('owner-native', true))
  assert.equal((await older.answer(before)).code, 'person_proof_required')
  // Its page says more now than when the agent asked. A yes stands for what a person read, so the request ends and nothing goes out.
  const { approval } = await owner.answer(before)
  assert.deepEqual([approval.state, approval.code, approval.changed], ['refused', 'approval_evidence_changed', ['the details']])
  assert.equal(code(await ask('before')), 'approval_evidence_changed')
  const pages = async () => (await f.storage().prepare("SELECT count(*) AS n FROM studio_records WHERE kind='placement'").first()).n
  assert.equal(await pages(), 0)
  // The agent asks again, the owner reads the whole page, and the yes carries it out.
  assert.equal((await owner.answer(await waiting('after'))).approval.state, 'executed')
  assert.ok((await ask('after')).result.structuredContent.url)
  assert.equal(await pages(), 1)
  const key = await owner.make('work')
  assert.equal((await read(f, key.token, 'asset.search')).status, 200)

  await f.start(published)
  assert.deepEqual(await people(), known)
  assert.equal((await read(f, key.token, 'asset.search')).status, 401)
  assert.equal((await f.request('/agents/keys', { headers: { Cookie: f.cookie } })).status, 404)
  assert.equal((await owner.answer(later)).approval.state, 'executed')
  assert.ok((await ask('later')).result.structuredContent.url)

  await f.start()
  assert.equal((await read(f, key.token, 'asset.search')).status, 200)
})
