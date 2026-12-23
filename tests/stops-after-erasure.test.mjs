import assert from 'node:assert/strict'
import test from 'node:test'
import { autonomousPolicy } from './agent-crypto.mjs'
import { fixture } from './studio-worker.mjs'

const base = 'https://relay.example.test/api/managed-mail/'
/** The built studio with its stops, one request to somebody and their private page. `relay` sends through the company's mail relay. */
async function studio(t, relay) {
  const told = [], state = { down: false }
  const f = await fixture(t, ['studio:proof', 'stops:read', 'stops:write'], undefined, relay && {
    bindings: { MAIL_PROVIDER: 'rer', MAIL_RELAY_URL: base + 'send', MAIL_FROM: 'stories@example.test', MAIL_API_KEY: 'synthetic' },
    async fetch(call) {
      assert.equal(call.url, base + 'outside/opt-outs')
      if (state.down) return new Response(null, { status: 503 })
      told.push(...(await call.json()).opt_outs)
      return Response.json({ invalid: [] })
    },
  })
  await f.upgradeSchema()
  const answer = async (name, args) => (await f.rpc(f.token, 'tools/call', { name: 'muslin.' + name, arguments: args })).result
  const call = async (name, args) => {
    const result = await answer(name, args)
    assert.equal(result?.isError ?? false, false, JSON.stringify(result))
    const { _notice, ...said } = result.structuredContent
    return said
  }
  const ask = async contact => {
    const { requestId, packet } = await f.native('proof.request.prepare', { key: crypto.randomUUID(), participant: { name: 'Synthetic customer', contact },
      prompts: ['What changed?'], recordingTerms: 'Private until you choose a use.', choices: [] })
    const link = new URL(packet.url)
    return { requestId, page: path => f.request(link.pathname + path, { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, ...(path === '/stop' && { body: {} }) }) }
  }
  return { f, told, state, ask, answer, read: args => call('stops.read', args),
    take: (stops, since) => call('stops.take', { stops, ...since !== undefined && { since }, idempotency_key: crypto.randomUUID() }) }
}
const stop = (name, at, said_to = 'The shop') => ({ email: name + '@example.test', at, said_to })
const seen = ({ stops }) => stops.map(row => [row.email, row.at.slice(0, 10)])
/** Every table that still holds these words. */
async function holding(f, words) {
  const { results } = await f.storage().prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'").all()
  const found = await Promise.all(results.map(async ({ name }) => JSON.stringify((await f.storage().prepare(`SELECT * FROM "${name}"`).all()).results).toLowerCase().includes(words) ? [name] : []))
  return found.flat()
}

test('a round that brings an earlier day answers with the later one, and a stop list in force takes later stops as before', async t => {
  const { f, read, take } = await studio(t)
  const { mark } = await take([], '')
  await take([stop('later', '2026-06-01')])
  const round = await take([stop('later', '2026-03-01'), stop('same', '2026-03-01')], mark)
  assert.deepEqual([round.taken, round.already, seen(round)], [1, 1, [['later@example.test', '2026-06-01']]])
  assert.deepEqual(seen(await take([stop('later', '2026-06-01')], mark)), [['same@example.test', '2026-03-01']])

  // Put into force where it was made, the list changes nothing, and a stop said again later still counts.
  const { stops } = await f.native('archive.export', { stops: true })
  assert.equal((await f.native('archive.restore', { stops })).inForce, true)
  const now = await read({})
  assert.deepEqual([now.stops.length, now.address_unknown], [2, 0])
  assert.equal((await take([stop('later', '2026-09-01')])).taken, 1)
  assert.deepEqual(seen(await read({ since: now.mark })), [['later@example.test', '2026-09-01']])

  // An older backup holds the first stop from an earlier day, and does not know the second.
  const list = (await f.native('archive.export', { stops: true })).stops, db = f.storage()
  await db.prepare("DELETE FROM studio_records WHERE kind='letters' AND json_extract(body,'$.email')='same@example.test'").run()
  await db.prepare("UPDATE studio_records SET body=json_set(body,'$.at','2026-03-01T23:59:59.999Z') WHERE kind='letters'").run()
  assert.equal((await f.native('archive.restore', { stops: list })).inForce, true)
  const back = await read({})
  assert.deepEqual([seen(back), back.address_unknown], [[['later@example.test', '2026-09-01']], 1])
  assert.match(back.stops[0].said_to, /^Muslin, a stop list made on /)
  // Nobody erased that second person. Another tool still knows their address, from the same day or a later one.
  assert.equal((await take([stop('same', '2026-02-01')])).taken, 0)
  assert.equal((await take([stop('same', '2026-03-01')])).taken, 1)
  const whole = await read({})
  assert.deepEqual([whole.stops.length, whole.address_unknown], [2, 0])
})

test('an older backup brings no address back of somebody who said stop and was erased since', async t => {
  const { f, read, take } = await studio(t)
  await take([stop('gone', '2026-03-01'), stop('stays', '2026-03-01')])
  const db = f.storage(), older = (await db.prepare("SELECT * FROM studio_records WHERE kind='letters' AND json_extract(body,'$.email')='gone@example.test'").all()).results[0]
  assert.equal((await f.native('proof.erase', { email: 'gone@example.test', recordIds: [] })).erased, true)
  const { stops } = await f.native('archive.export', { stops: true })
  await db.prepare('DELETE FROM studio_erased').run()
  await db.prepare('INSERT INTO studio_records(id,kind,actor,created_at,body) VALUES(?,?,?,?,?)').bind(older.id, older.kind, older.actor, older.created_at, older.body).run()

  const put = await f.native('archive.restore', { stops })
  assert.deepEqual([put.inForce, put.erased], [true, { requests: 0, records: 1 }])
  const after = await read({})
  assert.deepEqual([seen(after), after.address_unknown], [[['stays@example.test', '2026-03-01']], 1])
  assert.deepEqual(await holding(f, 'gone@example.test'), [])
  assert.equal((await take([stop('gone', '2026-03-01')])).already, 1)
})

test('a stop from somebody erased reaches the mail relay in the same moment, or is asked for again', async t => {
  const { f, told, state, ask, answer, take } = await studio(t, true)
  const [erased, other] = [await ask('page@example.test'), await ask('other@example.test')]
  for (const name of ['page', 'taken']) await f.native('proof.erase', { email: name + '@example.test', recordIds: [] })
  state.down = true
  assert.equal((await erased.page('/stop')).status, 503)
  assert.deepEqual((await (await erased.page('/view')).json()).letters, { stoppedAt: null })
  assert.match(JSON.stringify(await answer('stops.take', { stops: [stop('taken', '2026-06-01')], idempotency_key: 'taken' })), /Nothing was taken yet.*Take the same stops again/)
  // Muslin keeps the address of anybody else, so that stop waits for the relay by itself.
  assert.ok((await (await other.page('/stop')).json()).stoppedAt)
  assert.equal((await take([stop('kept', '2026-06-01')])).taken, 1)

  state.down = false
  assert.ok((await (await erased.page('/stop')).json()).stoppedAt)
  assert.equal((await take([stop('taken', '2026-06-01')])).taken, 1)
  await take([stop('taken', '2026-06-01')])
  await take([stop('taken', '2026-07-01')])
  await f.scheduled()
  const by = name => told.filter(row => row.email === name + '@example.test').map(row => row.at.slice(0, 10))
  assert.deepEqual([by('page').length, by('taken'), by('other').length, by('kept')], [1, ['2026-06-01', '2026-07-01'], 1, ['2026-06-01']])
  assert.deepEqual(await holding(f, 'taken@example.test'), [])
})

test('without a relay the agent reads on which request somebody erased said stop', async t => {
  const { ask, f, read } = await studio(t)
  const since = new Date(Date.now() - 60_000).toISOString()
  const erased = await ask('page@example.test')
  await f.native('proof.erase', { email: 'page@example.test', recordIds: [] })
  assert.ok((await (await erased.page('/stop')).json()).stoppedAt)
  assert.deepEqual([(await read({})).stops, (await read({})).address_unknown], [[], 1])
  const { key } = await (await f.request('/agents/api/keys', { headers: { Cookie: f.cookie }, body: { name: 'Look', access: 'look', days: 30 } })).json()
  const { result } = await f.rpc(key.token, 'tools/call', { name: 'muslin.outside.list', arguments: { since } })
  const open = { tool: 'muslin.proof.request.status', args: { requestId: erased.requestId } }
  assert.deepEqual(result.structuredContent.events.map(({ id: _id, at: _at, ...event }) => event), [{ kind: 'asked_to_stop', waits: false, open }])
  assert.equal((await f.rpc(key.token, 'tools/call', { name: open.tool, arguments: { payload: open.args } })).result.structuredContent.requestId, erased.requestId)
})

test('erasing a request also ends a waiting call that names the person by address alone', async t => {
  const { f, ask, answer } = await studio(t)
  const { requestId } = await ask('held@example.test')
  const document = autonomousPolicy()
  document.rules.push({ id: 'standard', class: 'standard', do: 'approval', approver: ['role:owner'], wait: 'P30D' })
  assert.equal((await f.request('/agents/api/policy', { method: 'PUT', headers: { Cookie: f.cookie }, body: { document, revision: 2 } })).status, 200)
  const held = await answer('stops.take', { stops: [{ ...stop('held', '2026-03-01'), email: 'Held <HELD@Example.test>' }], idempotency_key: 'held' })
  assert.match(JSON.stringify(held), /approval_required/)
  assert.ok((await holding(f, 'held@example.test')).includes('agent_door_approvals'))
  assert.equal((await f.native('proof.erase', { requestId })).erased, true)
  assert.deepEqual(await holding(f, 'held@example.test'), [])
})
