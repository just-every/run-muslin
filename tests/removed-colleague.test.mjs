import assert from 'node:assert/strict'
import test from 'node:test'
import { autonomousPolicy } from './agent-crypto.mjs'
import { pages } from './studio-page.mjs'
import { fixture, origin } from './studio-worker.mjs'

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

test('the owner sees the private links a removed colleague left open and ends them in one act, and a customer who is writing keeps their answer', async t => {
  let ahead = 0
  const f = await fixture(t, [], undefined, { now: () => Date.now() + ahead, clock: () => new Response(String(ahead)) }), open = await pages(t, f)
  await f.upgradeSchema()
  const join = (id, name) => f.storage().prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES(?,?,?,'admin','active',2)").bind(id, id + '@example.test', name).run()
  await join('bram', 'Bram'); await join('petra', 'Petra')
  const call = as => async (action, body = {}) => {
    const response = await f.request('/api/studio/' + action, { body, headers: { Cookie: as } })
    return { status: response.status, ...await response.json() }
  }
  const [bram, petra] = [call(await f.sessionFor('bram')), call(await f.sessionFor('petra'))]
  let owner = call(f.cookie)
  const ask = async (who, name) => {
    const { requestId, packet } = await who('proof.request.prepare', { key: 'ask-' + name.split(' ')[0], participant: { name, contact: name.split(' ')[0] + '@customer.example' }, prompts: ['How was the course?'],
      recordingTerms: 'Private until you choose a use.', choices: [{ id: 'site', language: 'On our website.', scope: { publisher: origin, purpose: 'Launch', channel: 'website', audience: 'Public', territory: 'Worldwide', edits: ['verbatim'], attribution: name, disclosure: '' } }] })
    const link = new URL(packet.url)
    return { requestId, url: packet.url, page: async (path, body) => {
      const response = await f.request(link.pathname + '/' + path, { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, body })
      return { status: response.status, ...await response.json() }
    } }
  }
  const yes = (name, text) => ({ name, outcome: 'returned', recordingAccepted: true, choices: ['site'], text })
  const [unread, writing, silent, answered, ours] = [await ask(bram, 'Una Read'), await ask(bram, 'Will Writer'), await ask(bram, 'Sil Ent'), await ask(bram, 'Ann Swer'), await ask(owner, 'Our Own')]
  const customer = await open(writing.url)
  await customer.getByRole('button', { name: 'Open private request' }).click()
  await customer.getByLabel(/Type your full name/).fill('Will Writer')
  await customer.getByLabel(/Write in your own words/).fill('I bake every Sunday now.')
  await customer.getByLabel('I agree to this').check()
  assert.equal((await silent.page('view')).status, 200)
  assert.equal((await answered.page('answer', yes('Ann Swer', 'My first good loaf.'))).status, 200)

  // While the colleague is here their requests are theirs alone.
  assert.deepEqual((await owner('studio')).left, [])
  assert.equal((await owner('proof.response.read', { requestId: answered.requestId })).status, 404)
  assert.equal((await f.request('/auth/operator/status', { headers: { Cookie: f.cookie }, body: { operatorId: 'bram', status: 'inactive' } })).status, 200)
  const another = await petra('links.left.end')
  assert.deepEqual([another.status, (await petra('studio')).left, (await petra('proof.response.read', { requestId: answered.requestId })).status], [403, [], 404])

  const studio = await open('/app', { cookie: f.cookie }), left = studio.locator('#left'), dialog = studio.locator('dialog')
  await left.getByRole('heading', { name: '3 private links of somebody who left are still open' }).waitFor()
  await left.getByText('Will Writer · asked by Bram · not mailed, opened').waitFor()
  await left.getByRole('button', { name: 'End 3 links' }).click()
  await dialog.getByText('2 customers have opened it and may be writing. They can still send an answer for 24 hours.').waitFor()
  await dialog.getByRole('button', { name: 'End 3 links' }).click()
  await left.getByRole('heading').waitFor({ state: 'detached' })

  assert.ok((await unread.page('view')).calledOff)
  assert.equal((await unread.page('answer', yes('Una Read', 'Late.'))).status, 410)
  await customer.getByRole('button', { name: 'Send my contribution' }).click()
  await customer.getByText(/Your (answer|contribution)/).first().waitFor()
  assert.equal((await answered.page('view')).allowed.length, 1)
  assert.equal((await ours.page('view')).calledOff, undefined)

  // The owner reads both answers, and changes nothing under the name of somebody who left.
  const stories = await open('/app?view=stories', { cookie: f.cookie })
  await stories.getByRole('button', { name: 'Read the answer: Will Writer' }).click()
  await stories.locator('dialog').getByText('I bake every Sunday now.').waitFor()
  assert.equal((await owner('proof.response.read', { requestId: answered.requestId })).response.originalText, 'My first good loaf.')
  assert.equal((await owner('proof.request.reissue', { requestId: answered.requestId, key: 'again' })).status, 404)
  // The customer can still take back what they allowed.
  assert.equal((await answered.page('withdraw', { name: 'Ann Swer', key: 'back', choice: 'private_intake', type: 'withdraw' })).status, 200)

  // A list for a restore carries the end. An older backup holds the later day, and the list brings the earlier one back.
  const { stops } = await owner('archive.export', { stops: true }), closes = async () => (await owner('studio')).left.find(row => row.id === silent.requestId).link.until
  assert.deepEqual(stops.cancelled.map(row => row.requestId), [unread.requestId])
  const ended = await closes()
  await f.storage().prepare('UPDATE proof_links SET expires_at=expires_at+864000000 WHERE request_id=?').bind(silent.requestId).run()
  assert.notEqual(await closes(), ended)
  assert.deepEqual([(await owner('archive.restore', { stops })).added.closedLinks, await closes()], [1, ended])
  assert.equal((await owner('archive.restore', { stops })).added.closedLinks, 0)
  // A day later nobody can answer any of them.
  ahead = 25 * 3600_000
  assert.equal((await silent.page('view')).status, 404)
  owner = call(await f.sessionFor('owner-native'))
  assert.equal((await owner('studio')).left.find(row => row.id === silent.requestId), undefined)
})

test('a customer whose yes came by mail keeps the page that ends it when the links of a removed colleague are ended', async t => {
  const f = await fixture(t, []), open = await pages(t, f)
  await f.upgradeSchema()
  await f.storage().prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('bram','bram@example.test','Bram','admin','active',2)").run()
  const call = as => async (action, body = {}) => {
    const response = await f.request('/api/studio/' + action, { body, headers: { Cookie: as } })
    assert.equal(response.status, 200, action)
    return response.json()
  }
  const bram = call(await f.sessionFor('bram')), owner = call(f.cookie)
  const scope = { publisher: origin, purpose: 'Launch', channel: 'website', audience: 'Public', territory: 'Worldwide', edits: ['verbatim'], attribution: 'Mai Letter', disclosure: '' }
  const { requestId, packet } = await bram('proof.request.prepare', { key: 'mai', participant: { name: 'Mai Letter', contact: 'mai@customer.example' }, prompts: ['How was it?'],
    recordingTerms: 'Private until you choose a use.', choices: [{ id: 'site', language: 'On our website.', scope }] })
  const { sourceId } = await bram('proof.source.attach', { requestId, key: 'mail', kind: 'business_evidence', text: 'We come back every spring.', speaker: 'Mai Letter', sourceRef: 'Mail 7', custodian: 'Bram',
    capturedAt: '2026-12-09T09:00:00.000Z', identityEvidence: 'Sent from the address on the order' })
  await bram('rights.record_evidence', { requestId, subject: { kind: 'source', id: sourceId }, key: 'yes', expectedVersion: 0, outcome: 'granted',
    authority: { holder: 'Mai Letter', capacity: 'Wrote it', evidence: 'Mail of 9 December' }, language: 'Yes, on your website.', scope })
  await f.request('/auth/operator/status', { headers: { Cookie: f.cookie }, body: { operatorId: 'bram', status: 'inactive' } })

  // Nothing waits for an answer here, and the owner can read what was allowed.
  const [row] = (await owner('studio')).left
  assert.deepEqual([row.id, row.answered, row.link], [requestId, true, null])
  await owner('links.left.end')
  const link = new URL(packet.url), page = async (path, body) => (await f.request(link.pathname + '/' + path, { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, body })).status
  assert.equal(await page('view'), 200)
  const stories = await open('/app?view=stories', { cookie: f.cookie }), dialog = stories.locator('dialog'), read = () => stories.getByRole('button', { name: 'Read the answer: Mai Letter' }).click()
  await read()
  await dialog.getByText('Yes, on your website.', { exact: true }).waitFor()
  assert.equal(await page('answer', { name: 'Mai Letter', outcome: 'declined' }), 200)
  await stories.reload()
  await read()
  await dialog.getByText('No longer allowed: Yes, on your website.').waitFor()
})

test('the owner’s agent reads which links a removed colleague left open and ends the one it is told to', async t => {
  const f = await fixture(t, ['studio:proof', 'studio:evidence:status', 'studio:evidence:response'])
  await f.upgradeSchema()
  await f.storage().prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('bram','bram@example.test','Bram','admin','active',2)").run()
  const cookie = await f.sessionFor('bram')
  const ask = async name => {
    const response = await f.request('/api/studio/proof.request.prepare', { headers: { Cookie: cookie }, body: { key: name, participant: { name, contact: name + '@customer.example' }, prompts: ['How was it?'],
      recordingTerms: 'Private until you choose a use.', choices: [] } })
    const { requestId, packet } = await response.json(), link = new URL(packet.url)
    return { requestId, page: async (path, body) => (await f.request(link.pathname + '/' + path, { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, body })).status }
  }
  const [una, will, ann] = [await ask('Una'), await ask('Will'), await ask('Ann')]
  assert.equal(await will.page('view'), 200)
  assert.equal(await ann.page('answer', { name: 'Ann', outcome: 'returned', recordingAccepted: true, choices: [], text: 'My first good loaf.' }), 200)
  assert.equal((await f.tool('placement.find', {})).leftOpen, undefined)
  await f.tool('proof.request.cancel', { requestId: una.requestId }, undefined, 'not_found')
  assert.equal((await f.request('/auth/operator/status', { headers: { Cookie: f.cookie }, body: { operatorId: 'bram', status: 'inactive' } })).status, 200)

  const { requests } = (await f.tool('placement.find', {})).leftOpen
  assert.deepEqual(requests.map(row => [row.requestId, row.participant, row.askedBy, row.mail, row.opened]).sort(),
    [[una.requestId, 'Una', 'Bram', 'not_sent', false], [will.requestId, 'Will', 'Bram', 'not_sent', true]].sort())
  assert.equal((await f.tool('placement.find', {}, await f.authorize('library', 'studio:read'))).leftOpen, undefined)
  // What a customer already answered is not lost with the colleague's access.
  assert.equal((await f.tool('proof.response.read', { requestId: ann.requestId })).response.originalText, 'My first good loaf.')

  assert.equal((await f.tool('proof.request.cancel', { requestId: una.requestId })).outcome, 'cancelled')
  const ending = await f.tool('proof.request.cancel', { requestId: will.requestId })
  assert.equal(ending.outcome, 'ends_soon')
  assert.ok(Date.parse(ending.until) - Date.now() <= 86_400_000)
  assert.equal(await una.page('answer', { name: 'Una', outcome: 'returned', recordingAccepted: true, choices: [], text: 'Late.' }), 410)
  assert.equal(await will.page('answer', { name: 'Will', outcome: 'returned', recordingAccepted: true, choices: [], text: 'I bake every Sunday now.' }), 200)
  assert.equal((await f.tool('proof.request.status', { requestId: will.requestId })).leftOpen, undefined)
})
