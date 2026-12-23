import assert from 'node:assert/strict'
import test from 'node:test'
import { autonomousPolicy } from './agent-crypto.mjs'
import { fixture } from './studio-worker.mjs'

// Run after pnpm run build. Every removal here is one the emitted Worker makes itself.
const mending = '0043_removed_people.sql'
const code = reply => reply.result?._meta?.['com.runeditrun/error']?.code ?? reply.error?.data?.code
const brief = { brand: 'Example', product: 'Swatch', colour: '#691948', audience: 'Visitors',
  channel: 'website', purpose: 'Preview', claimEvidence: 'Fixture', hook: 'Spring colours', cta: 'See colours' }

/** The owner and an administrator of one studio, each with an agent, and company policy that asks `approver` about every change. */
async function studio(t, approver, until, readEdge) {
  const f = await fixture(t, [], undefined, { readEdge })
  await f.upgradeSchema(undefined, until)
  const policy = autonomousPolicy()
  policy.rules.push({ id: 'changes', class: 'sensitive', do: 'approval', approver: [approver], wait: 'P30D' })
  const issue = await f.pair(policy)
  const agent = async other => {
    const token = await issue('studio:edit studio:read', other)
    const save = key => f.rpc(token, 'tools/call', { name: 'muslin.brief.save', arguments: { payload: { ...brief, purpose: key }, idempotency_key: key } })
    return { save, async ask(key) {
      const held = (await save(key)).result._meta['com.runeditrun/error']
      assert.equal(held.code, 'approval_required')
      return held.approval.id
    } }
  }
  const person = async (id, cookie) => {
    cookie ??= await f.sessionFor(id)
    const send = async (path, body) => {
      const response = await f.request(path, { headers: { Cookie: cookie }, body })
      return { ...await response.json(), status: response.status }
    }
    return { send, async answer(id, shown) {
      const { revision, summary_sha256 } = shown ?? (await send('/agents/api/approvals/' + id)).approval
      return send(`/agents/api/approvals/${id}/approve`, { revision, summary_sha256 })
    } }
  }
  const row = async id => {
    const { state, result, saved } = await f.storage().prepare('SELECT state,result,saved FROM agent_door_approvals WHERE id=?').bind(id).first()
    return { state, code: JSON.parse(result)?.code, saved: JSON.parse(saved) }
  }
  const ended = async id => { const { state, code } = await row(id); return [state, code] }
  const owner = await person('owner-native', f.cookie)
  const access = async status => assert.equal((await owner.send('/auth/operator/status', { operatorId: 'admin', status })).status, 200)
  return { ...f, issue, owner, admin: await person('admin'), agents: { owner: await agent(false), admin: await agent(true) }, row, ended, access }
}

test('removing a colleague closes what their agent waits for, and nobody else’s', async t => {
  const s = await studio(t, 'sponsor')
  const theirs = await s.agents.admin.ask('theirs'), other = await s.agents.admin.ask('other'), ours = await s.agents.owner.ask('ours')
  const { approval: shown } = await s.admin.send('/agents/api/approvals/' + theirs)
  // Only the colleague could answer it, so nobody can once they are gone.
  assert.equal((await s.owner.answer(theirs, shown)).status, 403)
  assert.equal((await s.admin.answer(other)).approval.state, 'executed')

  await s.access('inactive')
  assert.deepEqual(await s.ended(theirs), ['refused', 'sponsor_unavailable'])
  assert.equal((await s.ended(other))[0], 'executed')
  assert.equal((await s.ended(ours))[0], 'pending')
  assert.equal((await s.admin.answer(theirs, shown)).status, 401)
  assert.equal((await s.owner.answer(theirs, shown)).status, 403)
  assert.equal(code(await s.agents.admin.save('theirs')), 'unauthenticated')
  const page = await (await s.request('/agents', { headers: { Cookie: s.cookie } })).text()
  assert.match(page, /the person it works for is unavailable/)
  const { results: removals } = await s.storage().prepare("SELECT actor_id FROM oa_auth_audit WHERE action='operators:deactivate'").all()
  assert.deepEqual(removals, [{ actor_id: 'owner-native' }])
  // What was asked is private and goes with the next clean-up, as for every closed request.
  await s.scheduled()
  assert.equal((await s.row(theirs)).saved.args, undefined)

  // Access given back is new access. It does not bring the old request back.
  await s.access('active')
  const back = await s.sessionFor('admin')
  await s.storage().prepare("UPDATE oa_sessions SET operator_version=(SELECT version FROM oa_operators WHERE id='admin') WHERE operator_id='admin'").run()
  const late = await s.request(`/agents/api/approvals/${theirs}/approve`, { headers: { Cookie: back }, body: { revision: shown.revision, summary_sha256: shown.summary_sha256 } })
  assert.deepEqual([late.status, (await late.json()).approval.state], [200, 'refused'])
  assert.equal(code(await s.agents.admin.save('theirs')), 'sponsor_unavailable')

  assert.equal((await s.owner.answer(ours)).approval.state, 'executed')
  const { results: saved } = await s.storage().prepare("SELECT json_extract(body,'$.purpose') AS purpose FROM studio_records WHERE kind='brief' ORDER BY purpose").all()
  assert.deepEqual(saved.map(row => row.purpose), ['other', 'ours'])
})

test('a request that only a removed colleague could approve closes when the Business removes them', async t => {
  const s = await studio(t, 'person:other')
  const waiting = await s.agents.owner.ask('waiting')
  await s.issue.settings({ team: [] })
  assert.equal(await s.storage().prepare("SELECT status FROM oa_operators WHERE id='admin'").first('status'), 'inactive')
  assert.deepEqual(await s.ended(waiting), ['refused', 'approval_evidence_changed'])
  // The agent works for somebody who is still here, so it reads why.
  assert.equal(code(await s.agents.owner.save('waiting')), 'approval_evidence_changed')
  assert.deepEqual(await s.native('brand.get', {}), [])
})

test('a colleague removed while their own yes runs changes nothing, and the request does not wait again', async t => {
  let remove
  const s = await studio(t, 'sponsor', undefined, async request => {
    if (request.url.endsWith('/writing')) await remove?.()
    return new Response(null)
  })
  const theirs = await s.agents.admin.ask('theirs')
  remove = async () => { remove = undefined; await s.access('inactive') }
  const { approval } = await s.admin.answer(theirs)
  assert.equal(remove, undefined)
  assert.deepEqual([approval.state, approval.code], ['refused', 'approval_authority_lost'])
  assert.deepEqual(await s.native('brand.get', {}), [])
})

test('the update closes what already waits for somebody who was removed before it', async t => {
  const s = await studio(t, 'sponsor', mending)
  const theirs = await s.agents.admin.ask('theirs'), ours = await s.agents.owner.ask('ours')
  await s.access('inactive')
  assert.equal((await s.ended(theirs))[0], 'pending')
  const people = async () => (await s.storage().prepare('SELECT id,role,status,version FROM oa_operators ORDER BY id').all()).results
  const before = await people()
  await s.upgradeSchema(mending)
  assert.deepEqual(await people(), before)
  assert.deepEqual(await s.ended(theirs), ['refused', 'sponsor_unavailable'])
  assert.equal((await s.ended(ours))[0], 'pending')
})
