import assert from 'node:assert/strict'
import test from 'node:test'
import { autonomousPolicy, heldPolicy } from './agent-crypto.mjs'
import { fixture } from './studio-worker.mjs'

const receipt = 'com.runeditrun/receipt'
const error = 'com.runeditrun/error'
const brief = { brand: 'Hidden swatch', product: 'Swatch', colour: '#691948', audience: 'Visitors',
  channel: 'website', purpose: 'Preview', claimEvidence: 'Restricted source', hook: 'Spring colours', cta: 'See colours' }
const scope = 'studio:read studio:edit'

function visible(reply) {
  assert.equal(reply.result?.structuredContent?.items[0]?.brand, brief.brand)
  assert.ok(!JSON.stringify(reply).includes(brief.claimEvidence))
}
function withheld(reply, code) {
  assert.equal(reply.result?._meta?.[error]?.code ?? reply.error?.data?.code, code)
  assert.equal(reply.result?.structuredContent, undefined)
  assert.ok(!/Hidden swatch|Restricted source|com.runeditrun\/receipt/.test(JSON.stringify(reply)))
}

async function setup(t, initial) {
  let edge, selections = 0
  const f = await fixture(t, [], initial, {
    beforePolicy: initial ? undefined : async adopt => {
      assert.equal(await adopt(autonomousPolicy(), {}, 409, 'different'), 'policy_stale')
      assert.equal(await f.storage().prepare('SELECT envelope FROM agent_door_state').first('envelope'), null)
    },
    async readEdge(request) {
      const phase = new URL(request.url).pathname.slice(1)
      if (phase === 'selected') selections++
      if (edge?.phase === phase) {
        const { change } = edge
        edge = undefined
        await change()
      }
      return new Response(null)
    },
  })
  await f.upgradeSchema()
  const policy = autonomousPolicy()
  policy.rules.push({ ...heldPolicy().rules[0], id: 'private', class: 'sensitive' })
  const issue = await f.pair(policy, initial)
  const exp = Math.floor(Date.now() / 1000) + 240
  const token = (jti, overrides) => issue(scope, false, { jti, exp, ...overrides })
  const retire = id => issue.retire(id, exp)
  const read = (auth, requestState) => f.rpc(auth, 'tools/call', {
    name: 'muslin.brand.get', arguments: { payload: {} }, requestState,
  })
  const save = (auth, key = 'spring') => f.rpc(auth, 'tools/call', {
    name: 'muslin.brief.save', arguments: { payload: brief, idempotency_key: key },
  })
  const writer = await token('writer')
  const pending = await save(writer)
  withheld(pending, 'approval_required')
  const path = 'approvals/' + pending.result._meta[error].approval.id
  const { revision, summary_sha256, decision_id } = (await person(path)).approval
  assert.equal((await person(path + '/approve', { revision, summary_sha256 })).approval.state, 'executed')
  const written = await save(writer)
  assert.equal(written.result._meta[receipt].decision.id, decision_id)
  assert.ok(written.result.structuredContent.id)
  async function during(phase, change, call) {
    const before = selections
    edge = { phase, change }
    const reply = await call()
    assert.equal(edge, undefined)
    assert.equal(selections, before + (phase === 'writing' ? 0 : 1))
    return reply
  }
  async function person(path, body) {
    const response = await f.request('/agents/api/' + path, { headers: { Cookie: f.cookie }, body })
    assert.equal(response.status, 200)
    return response.json()
  }
  return { ...f, issue, token, retire, read, save, written, writer, during, person }
}

test('signed settings bind policy and retained reads, including the return after audit', async t => {
  const { storage, issue, writer, written, save, token, read, during, person, retire } = await setup(t)
  visible(await read(writer))
  const sequence = () => storage().prepare("SELECT json_extract(envelope,'$.seq') AS seq FROM agent_door_state").first('seq')
  const direct = await token('direct')
  withheld(await during('selected', () => retire('direct'), () => read(direct)), 'unauthenticated')
  const subject = 'other-installation'
  await issue.trustSettings(subject)
  withheld(await during('selected', () => issue.settings({ subject }), () => read(writer)), 'sponsor_unavailable')
  assert.equal(await issue.adopt(autonomousPolicy(), {}, 409), 'policy_stale')
  assert.equal(await sequence(), 1)
  withheld(await read(writer), 'unauthenticated')
  withheld(await save(writer), 'unauthenticated')
  await issue.settings()
  visible(await read(writer))
  const pause = paused => person('pause', { paused })
  withheld(await during('audited', () => pause(true), () => read(writer)), 'agents_paused')
  withheld(await save(writer), 'agents_paused')
  await pause(false)
  const revoked = { agents: [], consents: ['fixture'] }
  withheld(await during('selected', () => issue.adopt(autonomousPolicy(), { revoked }), () => read(writer)), 'consent_revoked')
  const fresh = await token('fresh', { consent: 'renewed' })
  visible(await read(fresh))
  withheld(await save(await token('reader', { scope: 'studio:read', consent: 'renewed' })), 'insufficient_scope')
  const collected = await save(fresh)
  assert.deepEqual(collected.result.structuredContent, written.result.structuredContent)
  assert.deepEqual(collected.result._meta[receipt], written.result._meta[receipt])
  assert.equal(await storage().prepare("SELECT count(*) AS n FROM studio_records WHERE kind='brief'").first('n'), 1)
  withheld(await during('selected', () => issue.settings({ detached: true }), () => read(fresh)), 'sponsor_unavailable')
  withheld(await read(fresh), 'unauthenticated')
  await issue.adopt(autonomousPolicy(), { paused: true, revoked })
  assert.equal(await sequence(), 3)
  withheld(await read(fresh), 'unauthenticated')
})

test('a held read needs both credentials through return and keeps native claim filtering', async t => {
  const { issue, read, token, retire, during, person, storage } = await setup(t)
  const policy = heldPolicy()
  await issue.adopt({ ...policy, rules: [policy.rules[0]] })
  async function hold(id) {
    const pending = await read(await token(id))
    withheld(pending, 'approval_required')
    const path = 'approvals/' + pending.result._meta[error].approval.id
    const { revision, summary_sha256 } = (await person(path)).approval
    const approve = async () => (await person(path + '/approve', { revision, summary_sha256 })).approval.state
    assert.ok(pending.result.requestState)
    return { id: pending.result._meta[error].approval.id, approve, poll: auth => read(auth, pending.result.requestState) }
  }
  const interrupted = await hold('interrupted')
  assert.equal(await during('selected', () => retire('interrupted'), interrupted.approve), 'refused')
  const retained = id => storage().prepare("SELECT instr(result,'Hidden swatch') AS found FROM agent_door_approvals WHERE id=?")
    .bind(id).first('found')
  assert.equal(await retained(interrupted.id), 0)
  const { id, approve, poll } = await hold('original')
  assert.equal(await approve(), 'executed')
  assert.ok(await retained(id)) // The private outcome remains in D1.
  const current = await token('current')
  const approved = await poll(current)
  visible(approved)
  assert.ok(approved.result._meta[receipt])
  withheld(await poll(await issue('studio:read')), 'insufficient_scope')
  // A later bearer carries a consent of its own. It collects the read, which stays bound to the consent that asked.
  const later = await poll(await token('changed', { consent: 'changed' }))
  visible(later)
  assert.deepEqual(later.result._meta[receipt], approved.result._meta[receipt])
  withheld(await during('audited', () => retire('current'), () => poll(current)), 'unauthenticated')
  const sibling = await token('sibling')
  const again = await poll(sibling)
  visible(again)
  assert.deepEqual(again.result._meta[receipt], approved.result._meta[receipt])
  withheld(await during('selected', () => retire('original'), () => poll(sibling)), 'approval_authority_lost')
  withheld(await poll(sibling), 'approval_authority_lost')
})

test('a signed settings change before the native batch rolls back a new brief', async t => {
  const { issue, storage, save, writer, during, read } = await setup(t)
  await issue.adopt(autonomousPolicy())
  const subject = 'different-installation'
  await issue.trustSettings(subject)
  visible(await read(writer))
  withheld(await during('writing', () => issue.settings({ subject }), () => save(writer, 'second')), 'write_refused')
  assert.equal(await storage().prepare("SELECT count(*) AS n FROM studio_records WHERE kind='brief'").first('n'), 1)
  withheld(await read(writer), 'unauthenticated')
  await issue.settings()
  visible(await read(writer))
})

test('only the brief owner with claim scope can read evidence, including after audit', async t => {
  const { issue, written, rpc, writer, read, during, retire, token } = await setup(t)
  await issue.adopt(autonomousPolicy())
  const uri = 'muslin://claim/' + written.result.structuredContent.id
  const claim = auth => rpc(auth, 'resources/read', { uri })
  withheld(await claim(writer), 'insufficient_scope')
  const scope = 'studio:read studio:evidence:claim'
  const other = await issue(scope, true)
  visible(await read(other))
  withheld(await claim(other), 'resource_unavailable')
  const authorized = await token('claim', { scope })
  const result = await claim(authorized)
  assert.equal(JSON.parse(result.result.contents[0].text).claimEvidence, brief.claimEvidence)
  withheld(await during('audited', () => retire('claim'), () => claim(authorized)), 'unauthenticated')
})

const signed = process.env.MUSLIN_READ_PARENT
if (signed) test('isolated 0.1.18 software return retains the paused store and original approval', async t => {
  const { start, storage, person, writer, read, save, written, retire, token } = await setup(t, signed)
  await start()
  visible(await read(writer))
  assert.deepEqual((await save(writer)).result._meta[receipt], written.result._meta[receipt])
  await retire('writer')
  await person('pause', { paused: true })
  const snapshot = () => storage().prepare(`SELECT local_paused, json_extract(envelope,'$.seq') AS seq,
    (SELECT count(*) FROM agent_door_usage) AS charges,
    (SELECT count(*) FROM studio_records) AS records,
    (SELECT json_extract(outcome,'$.receipt.id') FROM agent_door_calls WHERE key='spring') AS receipt
    FROM agent_door_state`).first()
  const before = await snapshot()
  assert.equal(before.local_paused, 1)
  assert.equal(before.receipt, written.result._meta[receipt].id)
  await start(signed)
  assert.deepEqual(await snapshot(), before) // No traffic on the old Worker.
  await start()
  assert.deepEqual(await snapshot(), before)
  withheld(await read(writer), 'unauthenticated')
  const next = await token('next')
  withheld(await read(next), 'agents_paused')
  await person('pause', { paused: false })
  withheld(await read(writer), 'unauthenticated')
  assert.deepEqual((await save(next)).result._meta[receipt], written.result._meta[receipt])
  assert.equal((await snapshot()).charges, before.charges)
  visible(await read(next))
})
