// Run explicitly with the built .11 dist/server directory as the argument.
// Both Workers use the same disposable D1 database, installer and owner.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { fixture, sha, swatch } from './studio-worker.mjs'

test('retained .11 upgrade, incomplete events and paused software reversal', async t => {
  const previous = resolve(process.argv[2])
  const f = await fixture(t, ['studio:proof'], previous)
  const { tool, request, token, authorize, start } = f
  await f.upgradeSchema()
  const consent = 'studio:read studio:proof'
  const legacy = await authorize('original', consent)
  const { requestId } = await f.native('proof.request.prepare', { key: 'sample', participant: {
    name: 'Fixture', contact: 'fixture@example.test' }, choices: [], prompts: ['What happened?'], recordingTerms: 'Private intake' })
  const attach = { requestId, key: 'historical', kind: 'unverified', text: 'Historical quotation' }
  const source = await tool('proof.source.attach', attach, token, undefined, 'original-attach')
  assert.equal(source.evidence.originalText, attach.text)
  const snapshot = async () => f.storage().prepare(`
    SELECT decision_id,outcome,(SELECT COUNT(*) FROM proof_sources) AS sources
    FROM agent_door_calls WHERE key='original-attach'
  `).first()
  const retained = await snapshot()
  assert.equal(retained.sources, 1)
  const { original, grant, withdraw } = await swatch(tool)
  const sequence = async length => (await tool('walkthrough.edit', {
    title: 'Sample', cuts: Array(length).fill(original.id), cta: 'More', href: '/more',
  })).id
  const publish = sequenceId => ({ sequenceId, destination: 'Page', controller: 'Desk' })
  const first = await sequence(1)
  await tool('placement.publish', publish(first), token, 'output_invalid', 'old-page')
  await start()
  await tool('proof.response.read', { requestId }, legacy, 'insufficient_scope')
  const renewed = await authorize('original', consent)
  await tool('proof.response.read', { requestId }, renewed, 'insufficient_scope')
  const verifyReceipt = async () => {
    await tool('proof.source.attach', attach, token, 'private_receipt', 'original-attach')
    assert.deepEqual(await snapshot(), retained)
  }
  await verifyReceipt()
  const issue = await f.pair()
  const observer = await issue('events:read studio:resource:placement')
  const events = async () => (await tool('events.list', {}, observer)).events.filter(e => e.type === 'placement.changed')
  assert.equal((await events()).length, 0)
  const discover = async (id, count) => {
    const { tours, items } = await tool('placement.find', { sequenceId: id })
    assert.equal(tours.length, 1)
    assert.equal(items.length, count)
    assert.equal(new Set(tours[0].parts).size, count)
    return [tours[0].url, ...tours[0].parts.flatMap((part, i) => {
      const placement = items.find(item => item.id === part)
      assert.equal(placement.cutId, original.id)
      return [placement.url, tours[0].url + '/media/' + i]
    })]
  }
  const oldPaths = await discover(first, 1)
  assert.equal((await tool('placement.publish', publish(first))).created, false)
  assert.equal((await events()).length, 0)
  const next = await sequence(21)
  const release = await tool('placement.publish', publish(next))
  const paths = [oldPaths, await discover(next, 21)]
  assert.deepEqual((await events()).map(e => e.uri), release.parts.map(id => 'muslin://placement/' + id))
  const check = async status => {
    for (const [page, ...media] of paths) {
      assert.equal((await request(page)).status, status)
      for (const url of media) {
        const reply = await request(url)
        assert.equal(reply.status, status)
        if (status === 200) assert.equal(sha(Buffer.from(await reply.arrayBuffer())), original.digest)
      }
    }
  }
  async function pause(paused) {
    assert.equal((await request('/agents/api/pause', { headers: { Cookie: f.cookie }, body: { paused } })).status, 200)
  }
  await pause(true)
  await start(previous)
  await tool('proof.request.status', { requestId }, renewed, 'agents_paused')
  await check(200)
  await start()
  await pause(false)
  await verifyReceipt()
  await tool('proof.response.read', { requestId }, renewed, 'insufficient_scope')
  assert.equal((await withdraw(grant.id)).affected.length, 22)
  await pause(true)
  await start(previous)
  await check(410)
  await start()
  await check(410)
  await pause(false)
  await verifyReceipt()
  assert.deepEqual(await discover(next, 21), paths[1])
})
