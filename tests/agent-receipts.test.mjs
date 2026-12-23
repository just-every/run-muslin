import assert from 'node:assert/strict'
import test from 'node:test'
import surface from '../agent-surface.json' with { type: 'json' }
import { autonomousPolicy } from './agent-crypto.mjs'
import generation from './bindings/generation.mjs'
import origin from './bindings/origin.mjs'
import { answered, fixture } from './studio-worker.mjs'

const receipt = 'com.runeditrun/receipt'
const decision = 'com.runeditrun/decision'
const error = 'com.runeditrun/error'
const money = classes => classes.find(item => item.class === 'money').facts.measure
const rule = { id: 'estimate', class: 'money', do: 'approval', approver: ['sponsor'], wait: 'PT1H' }
function policy(extra = rule) {
  const doc = autonomousPolicy()
  doc.rules.push(extra)
  return doc
}
/** Take out what a held call hands the agent for the Business. It names the request, its policy and its classes, and no words. */
function forBusiness(reply) {
  const { arguments: asked, tool } = reply.result._meta[error].business_request
  assert.equal(tool, 'native_approval.reference')
  assert.deepEqual(Object.keys(asked).sort(), ['actor', 'business', 'classes', 'decision', 'effect', 'expires_at', 'id', 'installation',
    'native_owner', 'owner', 'policy', 'rule', 'summary_sha256', 'tool', 'url'])
  assert.doesNotMatch(JSON.stringify(asked), /private-report|prompt/)
  const without = JSON.parse(JSON.stringify(reply, (key, value) => key === 'business_request' || key === 'com.runeditrun/business-request' ? undefined : value))
  for (const part of without.result.content) {
    const { business_request: _, ...said } = JSON.parse(part.text)
    part.text = JSON.stringify(said)
  }
  return { asked, without }
}
function withheld(answer, code) {
  // Only a request that still waits carries it. A closed one tells the agent nothing about the estimate anywhere.
  const reply = code === 'approval_required' ? forBusiness(answer).without : answer
  const meta = reply.result?._meta ?? reply.error?.data?._meta
  assert.equal(meta?.[error]?.code ?? reply.error?.data?.code, code)
  assert.equal(reply.result?.structuredContent, undefined)
  assert.equal(meta?.[receipt], undefined)
  for (const item of meta?.[decision]?.classes ?? []) assert.deepEqual(item.facts, {})
  assert.doesNotMatch(JSON.stringify(reply), /measure|reserveMicros|estimateMicros|counterparty|currency|com.runeditrun\/receipt|private-report/)
}
async function setup(t, previous, beforeReservation) {
  let sends = 0
  const f = await fixture(t, ['studio:render'], previous, {
    beforeReservation,
    bindings: { AI_ENABLED: 'true', AI_API_KEY: crypto.randomUUID(), AI_BASE_URL: origin(), MUSLIN_GENERATION: generation() },
    async fetch() {
      sends++
      return Response.json({ id: 'v1_private_report', status: 'in_progress' })
    },
  })
  await f.upgradeSchema(undefined, previous ? '0033' : undefined)
  const sample = id => surface.journey.find(step => step.id === id).args.payload
  const { id, digest } = await f.tool('asset.ingest', sample('captions'))
  await f.tool('rights.record_evidence', { ...sample('illustration'), assetId: id })
  const issue = await f.pair({ ...policy(), reviewers: ['sponsor'], rules: [...policy().rules,
    { id: 'standard', class: 'standard', do: 'review' }] }, previous)
  const scope = 'studio:render studio:read events:read'
  const auth = await issue(scope)
  const payload = (key, seconds) => ({ key, prompt: { id, revision: digest }, use: 'Preview',
    ...(seconds ? { kind: 'video', purpose: 'b-roll', seconds } : { kind: 'image', purpose: 'concept' }) })
  const call = (key, seconds, bearer = auth) => f.rpc(bearer, 'tools/call', { name: 'muslin.generation.start',
    arguments: { idempotency_key: key, payload: payload(key, seconds) } })
  async function person(path, body) {
    const response = await f.request('/agents/api/' + path, { headers: { Cookie: f.cookie }, body })
    assert.equal(response.status, 200)
    return response.json()
  }
  async function hold(key, seconds, bearer) {
    const retry = () => call(key, seconds, bearer)
    const pending = await retry()
    if (!previous) withheld(pending, 'approval_required')
    const path = 'approvals/' + pending.result._meta[error].approval.id
    const { approval } = await person(path)
    if (!previous) {
      assert.deepEqual(forBusiness(pending).asked.classes, approval.classes)
      // The figure it names is one the same agent reads from the estimate tool.
      const { reserveMicros } = await f.tool('generation.estimate', payload(key, seconds), auth)
      assert.equal(money(approval.classes), Math.ceil(reserveMicros / 10_000))
    }
    const { revision, summary_sha256 } = approval
    const decide = async action => (await person(path + '/' + action, { revision, summary_sha256 })).approval
    return { retry, approval, decide }
  }
  const stop = value => f.storage().prepare('UPDATE bs_settings SET stopped=? WHERE singleton=1').bind(value).run()
  const count = table => f.storage().prepare('SELECT count(*) AS n FROM ' + table).first('n')
  return { ...f, assetId: id, issue, scope, auth, call, person, hold, stop, count, sends: () => sends }
}

test('built Worker withholds two different estimates and returns the original approved decision once admitted', async t => {
  const f = await setup(t)
  const invalid = () => f.invoke('asset.ingest', { name: 'private-report-82917.png' }, f.token, 'invalid-upload')
  withheld(await invalid(), 'invalid_input')
  withheld(await invalid(), 'invalid_input')
  const first = await f.hold('image')
  const second = await f.hold('clip', 6)
  assert.notEqual(money(first.approval.classes), money(second.approval.classes))
  withheld(await first.retry(), 'approval_required')
  assert.equal((await second.decide('reject')).state, 'rejected')
  withheld(await second.retry(), 'approval_rejected')
  assert.equal(f.sends(), 0)
  assert.equal((await first.decide('approve')).state, 'executed')
  const saved = await f.storage().prepare("SELECT outcome FROM agent_door_calls WHERE key='image'").first('outcome')
  const usage = await f.count('agent_door_usage')
  const charged = await f.storage().prepare(`SELECT classes FROM agent_door_usage
    WHERE decision_id=json_extract(?,'$.execution_id')`).bind(saved).first('classes')
  assert.equal(money(JSON.parse(charged)), money(first.approval.classes))
  await f.issue.adopt(autonomousPolicy())
  await f.start()
  const result = (await first.retry()).result
  const original = result._meta[receipt]
  assert.equal(original.id, JSON.parse(saved).receipt.id)
  assert.equal(original.decision.id, first.approval.decision_id)
  assert.equal(original.decision.disposition, 'approval')
  assert.equal(original.decision.revision, first.approval.revision)
  assert.equal(money(original.decision.classes), money(first.approval.classes))
  assert.equal(result._meta[decision].disposition, 'autonomous')
  assert.deepEqual(answered(result), JSON.parse(saved).result)
  assert.equal(await f.count('agent_door_usage'), usage)
  await f.person('pause', { paused: true })
  withheld(await first.retry(), 'agents_paused')
  await f.person('pause', { paused: false })
  await f.stop(1)
  withheld(await first.retry(), 'unauthenticated')
  await f.stop(0)
  await f.issue.adopt(policy({ class: 'money', id: 'limit', do: 'blocked' }))
  withheld(await first.retry(), 'policy_blocked')
  withheld(await f.call('blocked', 8), 'policy_blocked')
  assert.equal(f.sends(), 1)
  assert.equal(await f.count('studio_generation_jobs'), 1)
  const events = (await f.tool('events.list', {}, f.auth)).events.filter(e => e.type.startsWith('approval.'))
  assert.equal(events.length, 4)
  assert.doesNotMatch(JSON.stringify(events), /measure|facts|private-report/)
  const storedEvents = await f.storage().prepare('SELECT event FROM agent_door_events').all()
  assert.doesNotMatch(JSON.stringify(storedEvents.results), /measure|facts|private-report/)
  const audit = await f.person('audit')
  assert.equal(audit.differs_from_policy, 0)
  assert.equal(money(audit.rows.find(row => row.id === first.approval.decision_id).classes), money(first.approval.classes))
  assert.doesNotMatch(JSON.stringify(audit), /businessAuthority|tokenId|private_report|approvedPrompt|bytesBase64/)

  // The approval and its execution have distinct audit IDs. Erasure must cover
  // both, including open text in the execution's accounting row.
  const execution = JSON.parse(saved).execution_id
  assert.match(charged, /"kind"/)
  assert.equal((await f.native('proof.erase', { assetId: f.assetId })).erased, true)
  const retained = await f.storage().prepare('SELECT classes FROM agent_door_usage WHERE decision_id=?')
    .bind(execution).first('classes')
  assert.doesNotMatch(retained, /"kind"/)
  assert.equal(money(JSON.parse(retained)), money(JSON.parse(charged)))
  for (const id of [execution, first.approval.decision_id]) {
    const row = await f.storage().prepare('SELECT row,evidence FROM agent_door_audit WHERE id=?').bind(id).first()
    assert.equal(row.evidence, null)
    assert.ok(JSON.parse(row.row).tombstone)
    assert.doesNotMatch(row.row, /"facts"|private_report|businessAuthority|tokenId/)
  }
})

test('Stop, Pause and signed retirement close pending authority across restart', async t => {
  const f = await setup(t)
  const jti = crypto.randomUUID(), exp = Math.floor(Date.now()/1000) + 180
  const original = await f.issue(f.scope, false, { jti, exp })
  const retired = await f.hold('retired', 3, original)
  const audit = await f.person('audit')
  assert.ok(!JSON.stringify(audit).includes(jti))
  assert.ok(!JSON.stringify(retired.approval).includes(jti))
  const retained = () => f.storage().prepare('SELECT count(*) AS n FROM agent_door_approvals WHERE instr(saved,?)')
    .bind(jti).first('n')
  assert.equal(await retained(), 1)
  await f.issue.retire(jti, exp)
  assert.equal(await retained(), 0)
  withheld(await retired.retry(), 'unauthenticated')
  withheld(await f.call('retired', 3), 'approval_authority_lost')
  const paused = await f.hold('paused')
  await f.person('pause', { paused: true })
  withheld(await paused.retry(), 'agents_paused')
  await f.person('pause', { paused: false })
  const stopped = await f.hold('stop', 6)
  await f.stop(1)
  withheld(await stopped.retry(), 'unauthenticated')
  await f.start()
  await f.stop(0)
  for (const item of [paused, retired, stopped]) assert.equal((await item.decide('approve')).state, 'refused')
  withheld(await stopped.retry(), 'sponsor_unavailable')
  assert.equal(f.sends(), 0)
  assert.equal(await f.count('studio_generation_jobs'), 0)
  assert.equal(await f.count('agent_door_access_revocations'), 1)
})

test('an approved estimate cannot override the active generation budget', async t => {
  const f = await setup(t)
  await f.issue.adopt({ ...policy(), spend: { caps: [
    { seed: 'muslin', specialist: 'media', agent: 'studio', microusd_per_day: 1 },
  ] } })
  const held = await f.hold('over-budget')
  const usage = await f.count('agent_door_usage')
  const result = await held.decide('approve')
  assert.equal(result.state, 'refused')
  assert.equal(result.code, 'conflict')
  withheld(await held.retry(), 'conflict')
  assert.equal(f.sends(), 0)
  assert.equal(await f.count('studio_generation_jobs'), 0)
  assert.equal(await f.count('agent_door_usage'), usage)
  const row = await f.storage().prepare('SELECT saved FROM agent_door_approvals WHERE id=?')
    .bind(held.approval.id).first('saved')
  assert.doesNotMatch(row, /nativeCommitted|businessAuthority/)
})

test('retirement between approval dispatch and D1 reservation prevents the effect', async t => {
  const jti = crypto.randomUUID(), exp = Math.floor(Date.now()/1000) + 180
  let waits = 0
  const f = await setup(t, undefined, async () => {
    waits++
    await f.issue.retire(jti, exp)
    return new Response(null)
  })
  const original = await f.issue(f.scope, false, { jti, exp })
  const held = await f.hold('retire-at-write', 4, original)
  const result = await held.decide('approve')
  assert.equal(waits, 1)
  assert.equal(result.state, 'refused')
  assert.equal(result.code, 'approval_authority_lost')
  withheld(await f.call('retire-at-write', 4), 'approval_authority_lost')
  assert.equal(await f.count('studio_generation_jobs'), 0)
  assert.equal(await f.count('agent_door_access_revocations'), 1)
  assert.equal(f.sends(), 0)
})

// Supply the separately built .17 dist/server to exercise an actual software return.
const previous = process.env.MUSLIN_RECEIPT_PARENT
if (previous) test('retained .17 decisions migrate once and remain closed across an isolated software return', async t => {
  const f = await setup(t, previous)
  const jti = crypto.randomUUID(), exp = Math.floor(Date.now()/1000) + 240
  const denied = await f.issue(f.scope, false, { jti, exp })
  await f.issue.retire(jti, exp)
  const done = await f.hold('done')
  assert.equal((await done.decide('approve')).state, 'executed')
  const pending = await f.hold('legacy', 4)
  const uncertain = await f.hold('interrupted', 5)
  // Reproduce a drained legacy claim whose runner never recorded an outcome.
  await f.storage().prepare("UPDATE agent_door_approvals SET state='executing' WHERE id=?")
    .bind(uncertain.approval.id).run()
  const read = await f.invoke('brand.get', {}, f.auth)
  const path = 'reviews/' + read.result._meta['com.runeditrun/review'].id
  const review = async () => (await f.person('reviews')).reviews.find(item => path === 'reviews/' + item.id)
  const prior = await review()
  const held = await f.storage().prepare("SELECT outcome FROM agent_door_calls WHERE key='done'").first('outcome')
  await f.upgradeSchema('0033', '0034')
  await f.upgradeSchema('0034')
  await f.start()
  assert.deepEqual(await review(), { ...prior, version: 0 })
  assert.equal((await f.person(path + '/flag', {})).review.version, 1)
  assert.equal((await pending.decide('approve')).code, 'approval_unbound')
  withheld(await pending.retry(), 'approval_unbound')
  withheld(await uncertain.retry(), 'approval_uncertain')
  const events = (await f.tool('events.list', {}, f.auth)).events
  assert.ok(events.some(e => e.type === 'approval.pending'))
  assert.ok(events.some(e => e.type === 'review.flagged'))
  assert.doesNotMatch(JSON.stringify(events), /facts|measure|currency/)
  const before = (await done.retry()).result._meta[receipt]
  assert.equal(before.id, JSON.parse(held).receipt.id)
  assert.equal(before.decision.id, done.approval.decision_id)
  const current = await f.hold('before-stop', 8)
  withheld(await current.retry(), 'approval_required')
  await f.stop(1)
  const snapshot = async () => Promise.all(['agent_door_calls','agent_door_approvals','agent_door_audit',
    'agent_door_reviews','agent_door_usage','studio_generation_jobs','agent_door_access_revocations']
    .map(async table => (await f.storage().prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all()).results))
  const closed = await snapshot()
  // No door traffic, decisions, timers or native writes on the old binary, even under Stop.
  await f.start(previous)
  assert.deepEqual(await snapshot(), closed)
  await f.start()
  assert.deepEqual(await snapshot(), closed)
  await f.stop(0)
  withheld(await f.call('done', undefined, denied), 'unauthenticated')
  assert.equal(await f.count('agent_door_access_revocations'), 1)
  withheld(await current.retry(), 'sponsor_unavailable')
  withheld(await pending.retry(), 'approval_unbound')
  withheld(await uncertain.retry(), 'approval_uncertain')
  assert.deepEqual((await done.retry()).result._meta[receipt], before)
  assert.equal((await review()).version, 1)
  assert.equal(f.sends(), 1)
})
