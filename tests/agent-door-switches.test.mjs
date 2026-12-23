import assert from 'node:assert/strict'
import test from 'node:test'
import { PNG } from 'pngjs'
import { autonomousPolicy } from './agent-crypto.mjs'
import { heldMail, meta } from './held-mail.mjs'
import { fixture } from './studio-worker.mjs'

// Run after pnpm run build.
test('the owner stops records coming in, and taking an import back or a stop list still works', async t => {
  const f = await fixture(t, ['studio:transfer'])
  await f.upgradeSchema()
  const issue = await f.pair(autonomousPolicy())
  const headers = { Cookie: await f.sessionFor('owner-native') }
  const picture = path => ({ path, mimeType: 'image/png', base64: PNG.sync.write(new PNG({ width: 40, height: 40 })).toString('base64') })
  const batch = sourceId => ({ product: 'media-library', sourceSet: 'drive', asOf: '2026-12-01T00:00:00Z', files: [picture(sourceId)],
    items: [{ sourceId, media: { path: sourceId } }] })
  let calls = 0
  const call = async (action, payload, scope = 'studio:transfer studio:archive studio:edit') => (await f.rpc(await issue(scope), 'tools/call',
    { name: 'muslin.' + action, arguments: { payload, idempotency_key: 'call-' + ++calls } })).result
  const refused = result => result._meta?.['com.runeditrun/error']
  const turn = async to => (await (await f.request('/agents/api/imports/' + to, { method: 'POST', headers, body: {} })).json()).imports
  const page = async () => (await f.request('/agents', { headers })).text()
  const kept = () => f.storage().prepare('SELECT count(*) AS n FROM studio_import').first('n')

  // The link to the company's Business opens it. Nobody sets anything.
  assert.match(await page(), /data-imports="open"/)
  assert.equal((await call('import.apply', batch('one.png'))).structuredContent.receipts[0].status, 'applied')

  assert.equal(await turn('off'), 'off')
  assert.match(await page(), /data-imports="off"/)
  for (const [action, payload] of [['import.preview', batch('two.png')], ['import.apply', batch('two.png')], ['import.reconcile', batch('two.png')],
    ['archive.restore', { sha256: '0'.repeat(64), archiveId: 'gone' }]]) {
    const closed = refused(await call(action, payload))
    assert.equal(closed.code, 'imports_closed', action)
    assert.match(closed.next, /agents/i)
  }
  assert.equal(await kept(), 1)
  // Ordinary work goes on, and so does everything that takes away.
  assert.equal(refused(await call('brief.save', { brand: 'Example', product: 'Swatch', colour: '#691948', audience: 'Public',
    channel: 'website', purpose: 'Launch', claimEvidence: 'Fixture', hook: 'Spring colours', cta: 'See colours' })), undefined)
  assert.notEqual(refused(await call('archive.restore', { stops: { madeAt: 'never' } }))?.code, 'imports_closed')
  assert.equal((await call('import.undo', { product: 'media-library', sourceSet: 'drive' })).structuredContent.removed.length, 1)
  assert.equal(await kept(), 0)

  assert.equal(await turn('on'), 'open')
  assert.equal((await call('import.apply', batch('two.png'))).structuredContent.receipts[0].status, 'applied')
})

test('a mail that waits outlives the customer opening the page and ends when they answer', async t => {
  const f = await heldMail(t, ['opens', 'answers'])
  const opens = await f.ask('opens'), answers = await f.ask('answers')
  const customer = async (name, path, body) => {
    const { packet } = await f.storage().prepare('SELECT packet FROM proof_links WHERE id=?').bind(f.prepared[name].linkId).first()
    const link = new URL(JSON.parse(packet).url)
    const response = await f.request(link.pathname + path, { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, ...(body && { body: { name: 'Synthetic customer', ...body } }) })
    assert.ok(response.ok, path + ' ' + response.status)
  }
  const opened = name => f.storage().prepare('SELECT opened_at FROM proof_links WHERE id=?').bind(f.prepared[name].linkId).first('opened_at')
  await customer('opens', '/view')
  assert.ok(await opened('opens'))
  assert.equal((await opens.approve()).state, 'executed')
  assert.equal(f.mailed('opens'), 1)

  // They had the link from somebody already and answered. Nobody writes to ask them again, and the agent reads why.
  await customer('answers', '/answer', { outcome: 'returned', recordingAccepted: true, choices: [], text: 'The launch went out on time.' })
  const ended = meta(await answers.again(), 'error')
  assert.deepEqual([ended.code, ended.changed], ['revision_conflict', ['the customer\'s answers']])
  assert.equal((await answers.approve()).code, 'revision_conflict')
  assert.equal(f.mailed('answers'), 0)
})

test('the scheduled job forgets sign-ins that ended long ago and keeps the ones in use', async t => {
  const f = await fixture(t)
  await f.upgradeSchema()
  const day = 86_400_000, now = Date.now()
  const session = (id, expires) => f.storage().prepare(`INSERT INTO oa_sessions(id,token_hash,operator_id,operator_version,kind,created_at,expires_at)
    VALUES(?,?,'owner-native',1,'native',?,?)`).bind(id, id, expires - day, expires).run()
  await session('old', now - 31 * day)
  await session('recent', now - 29 * day)
  await session('current', now + day)
  await f.scheduled()
  const { results } = await f.storage().prepare("SELECT id FROM oa_sessions WHERE id IN ('old','recent','current') ORDER BY id").all()
  assert.deepEqual(results.map(row => row.id), ['current', 'recent'])
})
