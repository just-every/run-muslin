import assert from 'node:assert/strict'
import test from 'node:test'
import { heldPolicy } from './agent-crypto.mjs'
import { fixture, origin } from './studio-worker.mjs'

const previous = process.env.MUSLIN_PREVIOUS_WORKER
// The discovery baseline already has both cursors. Cross the refresh after
// the first window and keep the older pre-pagination assertions separate.
const queueBase = previous ?? process.env.MUSLIN_DISCOVERY_BASE
const queues = ['approvals', 'reviews']
const api = queue => '/agents/api/' + queue

async function populate(f) {
  await f.storage().prepare(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
    VALUES('reviewer','reviewer@example.test','Reviewer','member','active',3)`).run()
  await f.storage().prepare(`INSERT INTO bs_team(email,operator_id,invite,state,business_id,business_role)
    VALUES('reviewer@example.test','reviewer',0,'active','selected','member')`).run()
  const headers = { Cookie: await f.sessionFor('reviewer') }
  const policy = heldPolicy()
  policy.rules[0].approver = policy.reviewers = ['person:selected']
  const issue = await f.pair(policy, queueBase)
  const auth = await issue('studio:edit studio:read')
  const brief = { brand: 'Example', product: 'Swatch', colour: '#691948', audience: 'Visitors',
    channel: 'website', purpose: 'Preview', claimEvidence: 'Fixture', hook: 'Spring colours', cta: 'See colours' }
  const save = (key, payload) => f.rpc(auth, 'tools/call', { name: 'muslin.brief.save',
    arguments: { payload, idempotency_key: key } })
  async function open(key, payload) {
    const held = (await save(key, payload)).result._meta['com.runeditrun/error']
    assert.equal(held.code, 'approval_required')
    const read = await f.invoke('brand.get', {}, auth)
    return { approvals: held.approval.id, reviews: read.result._meta['com.runeditrun/review'].id }
  }
  const ids = await open('older-brief', brief)

  // Give each synthetic row its own decision. Stop closes calls by decision,
  // so a clone must never point to the real older operation.
  for (const queue of queues) {
    const refs = queue === 'approvals' ? 'approvers' : 'reviewers'
    const inserted = await f.storage().prepare(`WITH RECURSIVE seq(n) AS (
      VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<400)
      INSERT INTO agent_door_${queue}(id,state,saved)
      SELECT 'hidden-'||n,state,json_set(saved,'$.${refs}',json_array('person:elsewhere-'||n),
        '$.decision_id','hidden-'||n,'$.summary.target.id','hidden-target','$.principal.agent.id','elsewhere-'||n) FROM agent_door_${queue},seq WHERE id=?`).bind(ids[queue]).run()
    assert.equal(inserted.meta.changes, 400)
  }
  return { headers, ids, brief, replay: () => save('older-brief', brief),
    addNewer: () => open('newer-brief', { ...brief, hook: 'Summer colours' }) }
}

function reviewer(f, headers) {
  async function request(path, body, status = 200) {
    const response = await f.request(path, { headers, body })
    assert.equal(response.status, status, path)
    return response
  }
  const json = async (path, body, status) => (await request(path, body, status)).json()
  async function list(queue, path) {
    const response = await request(path)
    const data = await response.json()
    assert.deepEqual(Object.keys(data), [queue])
    assert.ok(!JSON.stringify(data).includes('hidden-'))
    const link = response.headers.get('link')
    const next = link?.match(/^<(\/agents\/api\/(?:approvals|reviews)\?after=[1-9][0-9]*)>; rel="next"$/)?.[1]
    if (link !== null) assert.ok(next?.startsWith(api(queue) + '?'))
    return { ids: data[queue].map(item => item.id), next }
  }
  async function dashboard(path) {
    const html = await (await request(path)).text()
    assert.ok(!html.includes('hidden-'))
    return html
  }

  return { request, json, list, dashboard }
}

test('a named reviewer can reach and decide older studio work across two empty windows', async t => {
  const f = await fixture(t, [], queueBase)
  await f.upgradeSchema()
  const { headers, ids, brief, replay, addNewer } = await populate(f)
  const { request, json, list, dashboard } = reviewer(f, headers)
  if (previous) {
    const page = await dashboard('/agents')
    assert.ok(!/Older (approvals|reviews)|data-(approval|review)-id=/.test(page))
    assert.deepEqual(await list('approvals', api('approvals')), { ids: [], next: undefined })
    const first = await list('reviews', api('reviews'))
    assert.deepEqual(first.ids, [])
    const second = await list('reviews', first.next)
    assert.deepEqual(second.ids, [])
    assert.deepEqual(await list('reviews', second.next), { ids: [ids.reviews], next: undefined })
    t.diagnostic('Previous Worker: neither Older link, approvals stopped empty, reviews API reached window three')
    await f.start()
  }

  // Follow the actual Link headers and interleave the two dashboard controls.
  // A cursor marks the last scanned row, even when no item can be returned.
  const paths = { approvals: api('approvals'), reviews: api('reviews') }
  const cursors = {}
  function link(page, label, queue) {
    const href = new RegExp(`href="(/agents[^"]*)">${label} ${queue}</a>`).exec(page)?.[1]
    assert.ok(href, label + ' ' + queue)
    const url = new URL(href.replaceAll('&amp;', '&'), origin)
    assert.equal(url.pathname, '/agents')
    assert.equal(url.hash, '#' + queue + '-title')
    assert.deepEqual([...url.searchParams].sort(), Object.entries(cursors).sort())
    return url.pathname + url.search
  }
  let page = await dashboard('/agents')
  let position, newer
  for (const after of [202, 2]) {
    assert.ok(!/Nothing is waiting for you|data-(approval|review)-id=/.test(page))
    for (const queue of queues) {
      const window = await list(queue, paths[queue])
      assert.deepEqual(window.ids, [])
      assert.equal(window.next, api(queue) + '?after=' + after)
      paths[queue] = window.next
      assert.equal((await f.request(window.next)).status, 401)
      cursors[queue + 'After'] = String(after)
      position = link(page, 'Older', queue)
      page = await dashboard(position)
    }
    if (after === 202) {
      newer = await addNewer()
      await f.start()
    }
  }
  assert.ok(!/>Older (approvals|reviews)</.test(page))
  for (const queue of queues) {
    assert.deepEqual(await list(queue, paths[queue]), { ids: [ids[queue]], next: undefined })
    const attribute = 'data-' + queue.slice(0, -1) + '-id'
    assert.deepEqual([...page.matchAll(new RegExp(attribute + '="([^"]+)"', 'g'))].map(m => m[1]), [ids[queue]])
    delete cursors[queue + 'After']
    const reset = await dashboard(link(page, 'Newest', queue))
    const other = queue === 'approvals' ? 'reviews' : 'approvals'
    assert.ok(reset.includes(ids[other]) && !reset.includes(ids[queue]))
    assert.ok(reset.includes(newer[queue]) && !reset.includes(newer[other]))
    assert.deepEqual((await list(queue, api(queue))).ids, [newer[queue]])
    cursors[queue + 'After'] = '2'
    for (const invalid of ['0', '01', '9007199254740992', '2&after=3']) {
      const bad = await json(api(queue) + '?after=' + invalid, undefined, 400)
      assert.deepEqual(bad, { code: 'invalid_arguments' })
    }
    await request('/agents?' + queue + 'After=0', undefined, 400)
  }

  const detail = '/agents/approvals/' + ids.approvals
  const path = api('approvals') + '/' + ids.approvals
  const approve = path + '/approve'
  const mark = api('reviews') + '/' + ids.reviews + '/reviewed'
  assert.ok(page.includes(`href="${detail}"`) && page.includes(`action="${mark}"`))
  const { approval } = await json(path)
  const choice = { revision: approval.revision, summary_sha256: approval.summary_sha256 }
  const form = await dashboard(detail)
  assert.ok(form.includes(`action="${approve}"`))
  for (const [name, value] of Object.entries(choice)) assert.ok(form.includes(`name="${name}" value="${value}"`))
  await request(api('approvals') + '/hidden-1', undefined, 403)
  await request(api('reviews') + '/hidden-1/reviewed', {}, 403)
  assert.equal((await f.request(approve, { headers: { Cookie: f.cookie }, body: choice })).status, 403)
  const stale = await json(approve, { ...choice, revision: choice.revision + 1 }, 409)
  assert.equal(stale.code, 'revision_conflict')
  const mismatch = await json(approve, { ...choice, summary_sha256: 'different' }, 409)
  assert.equal(mismatch.code, 'approval_summary_mismatch')

  // Saved links and form evidence confer no authority after a roster change or Business Stop.
  async function inaccessible() {
    for (const queue of queues) assert.deepEqual(await list(queue, paths[queue]), { ids: [], next: undefined })
    assert.ok(!/data-(approval|review)-id=/.test(await dashboard(position)))
    await request(approve, choice, 403)
    await request(mark, {}, 403)
  }
  await f.storage().prepare("UPDATE bs_team SET state='conflict' WHERE operator_id='reviewer'").run()
  await inaccessible()
  await f.storage().prepare("UPDATE bs_team SET state='active' WHERE operator_id='reviewer'").run()
  assert.deepEqual(await f.native('brand.get', {}), [])
  const result = (await json(approve, choice)).approval
  assert.equal(result.state, 'executed', result.code)
  assert.equal(result.decision_id, approval.decision_id)
  assert.deepEqual(result.approvals.map(row => row.person), ['reviewer'])
  const { review } = await json(mark, {})
  assert.equal(review.id, ids.reviews)
  assert.equal(review.state, 'reviewed')
  assert.equal(review.marked_by, 'reviewer')

  // Stop permanently withdraws pending Business approvals. Exercise the same
  // saved links while stopped and prove the newer hold cannot be revived.
  const pendingPath = api('approvals') + '/' + newer.approvals
  const pending = (await json(pendingPath)).approval
  assert.equal(pending.state, 'pending')
  const pendingChoice = { revision: pending.revision, summary_sha256: pending.summary_sha256 }
  await f.storage().prepare('UPDATE bs_settings SET stopped=1').run()
  await f.start()
  await inaccessible()
  await request(pendingPath + '/approve', pendingChoice, 403)
  await f.storage().prepare('UPDATE bs_settings SET stopped=0').run()

  const closed = (await json(pendingPath + '/approve', pendingChoice)).approval
  assert.equal(closed.state, 'refused')
  assert.equal(closed.code, 'sponsor_unavailable')
  assert.equal(closed.decision_id, pending.decision_id)

  // Reversing software on the same D1 must retain both outcomes and the single native effect.
  if (queueBase) {
    const pause = paused => f.request('/agents/api/pause', { headers: { Cookie: f.cookie }, body: { paused } })
    assert.equal((await pause(true)).status, 200)
    await f.start(queueBase)
    assert.equal((await json(path)).approval.state, 'executed')
    assert.deepEqual((await json(paths.reviews)).reviews, [review])
    assert.equal((await f.native('brand.get', {})).length, 1)
    await f.start()
    assert.equal((await pause(false)).status, 200)
  }
  await f.start()
  assert.deepEqual((await json(approve, choice)).approval, result)
  assert.deepEqual((await json(paths.reviews)).reviews, [review])
  assert.ok(!/data-(approval|review)-id=/.test(await dashboard(position)))
  assert.deepEqual((await json(pendingPath)).approval, closed)
  assert.equal((await json(api('reviews'))).reviews[0].state, 'open')
  const saved = (await replay()).result.structuredContent
  const briefs = await f.native('brand.get', {})
  assert.equal(briefs.length, 1)
  assert.equal(briefs[0].id, saved.id)
  for (const [field, value] of Object.entries(brief)) assert.equal(briefs[0][field], value)
  assert.equal(briefs[0].actor, 'owner-native')
})

test('tool discovery follows current studio scopes without widening evidence access', async t => {
  const f = await fixture(t, [], previous)
  await f.upgradeSchema()
  const names = async auth => (await f.rpc(auth, 'tools/list', {})).result.tools.map(tool => tool.name)
  if (previous) {
    assert.ok((await names(f.reader)).includes('muslin.brief.save'))
    await f.start()
  }
  assert.deepEqual(await names(f.reader), [])
  assert.ok((await names(f.token)).includes('muslin.brief.save'))
  const issue = await f.pair()
  const cut = await issue('studio:evidence:cut')
  assert.deepEqual(await names(cut), ['muslin.cut.find'])
  const narrowed = await issue('studio:read * studio:* studio:evidence:*')
  const tools = await names(narrowed)
  assert.ok(tools.includes('muslin.brand.get'))
  assert.ok(!tools.includes('muslin.brief.save') && !tools.includes('muslin.cut.find'))
  const refused = await f.invoke('cut.find', {}, narrowed)
  assert.equal(refused.status, 403)
  assert.equal(refused.error.data.code, 'insufficient_scope')
})
