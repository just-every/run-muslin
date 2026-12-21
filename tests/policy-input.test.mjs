import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from '@playwright/test'
import { canonical, heldPolicy } from './agent-crypto.mjs'
import { fixture, origin, sha, swatch } from './studio-worker.mjs'

const invalid = ['1e-400', '1.0000000000000000001', '8589934591.9999999', '7,"amou\\u006et":25']
const exact = ['0', '1.0', '250e-1', '8589934592']
const receipt = 'Rer-Adopted-Policy-Sha256'
const path = '/agents/api/policy'
const wrap = source => '{"document":' + source + '}'

function documentSource(field, literal) {
  const doc = heldPolicy()
  doc.rules.unshift({ id: 'limit', class: 'money', seed: 'muslin', do: 'blocked',
    [field]: { amount: 'literal', currency: 'USD' } })
  return JSON.stringify(doc, null, 2).replace('"literal"', literal)
}

async function populated(t) {
  const f = await fixture(t)
  await f.upgradeSchema()
  const { grant, withdraw } = await swatch(f.tool)
  await withdraw(grant.id)
  await f.checkRetainedResults()
  const headers = { Cookie: f.cookie }
  const owner = async route => {
    const response = await f.request(route, { headers })
    assert.equal(response.status, 200)
    return response.json()
  }
  // Hash private rows so even a failed assertion cannot dump a signed envelope.
  const tables = ['agent_door_state', 'agent_door_events', 'agent_door_approvals', 'agent_door_calls',
    'agent_door_audit', 'agent_door_usage', 'studio_records', 'bs_settings']
  async function snapshot() {
    const db = f.storage()
    const rows = await db.batch(tables.map(table => db.prepare('SELECT * FROM ' + table)))
    return rows.map(({ results }) => sha(JSON.stringify(results)))
  }
  return { ...f, headers, owner, snapshot }
}

async function refused(response, field) {
  assert.equal(response.status, 400)
  assert.equal(response.headers.get(receipt), null)
  assert.deepEqual(await response.json(), { code: 'policy_document_invalid', path: '$.rules[0].' + field + '.amount' })
}

test('owner PUT rejects lost digits and duplicate names without changing local policy or retained work', async t => {
  const { request, headers, owner, snapshot } = await populated(t)
  const save = source => request(path, { method: 'PUT', headers, raw: wrap(source) })
  for (const field of ['max', 'max_per_day']) {
    const before = await snapshot(), current = await owner(path)
    for (const literal of invalid) {
      await refused(await save(documentSource(field, literal)), field)
      assert.deepEqual(await snapshot(), before)
      assert.deepEqual(await owner(path), current)
    }
    let revision = current.revision
    for (const literal of exact) {
      const source = documentSource(field, literal)
      const response = await save(source)
      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), { complete: true, revision: ++revision })
      assert.deepEqual(await owner(path), { complete: true, revision, document: JSON.parse(source) })
    }
  }
})

test('signed delivery checks original JSON even with a matching integer revision and receipts the compact JWS', async t => {
  const { pair, request, owner, snapshot, headers, start, invoke } = await populated(t)
  const initial = heldPolicy()
  const issue = await pair({ ...initial, rules: [initial.rules[0]] })
  const pending = await invoke('brand.get', {}, await issue('studio:read'))
  assert.equal(pending.result._meta['com.runeditrun/error'].code, 'approval_required')
  assert.equal(pending.result.structuredContent, undefined)
  const head = async () => (await owner(path + '/head')).head
  const deliver = policy => request('/api/rer/agent-policy', { body: { policy } })
  let seq = (await head()).seq
  for (const field of ['max', 'max_per_day']) {
    const before = await snapshot(), current = await head()
    for (const literal of invalid) {
      const { policy } = await issue.proposal(documentSource(field, literal), { seq: seq + 1, revision: seq + 1 })
      await refused(await deliver(policy), field)
      assert.deepEqual(await snapshot(), before)
      assert.deepEqual(await head(), current)
    }
    for (const literal of exact) {
      const source = documentSource(field, literal)
      seq++
      const { policy } = await issue.proposal(source, { seq, revision: seq })
      const response = await deliver(policy)
      assert.equal(response.status, 200)
      assert.deepEqual((await response.json()).adopted, { seq, revision: seq })
      assert.equal(response.headers.get(receipt), sha(policy))
      const saved = await head()
      assert.equal(saved.policy_sha256, sha(policy))
      assert.equal(saved.document_sha256, sha(canonical(JSON.parse(source))))
      assert.equal(saved.seq, seq)
    }
  }
  const managed = await request(path, { method: 'PUT', headers, raw: wrap(documentSource('max', '25')) })
  assert.equal(managed.status, 409)
  assert.equal((await managed.json()).code, 'policy_managed_by_business')
  assert.equal((await request('/agents/api/pause', { headers, body: { paused: true } })).status, 200)
  const retained = await snapshot(), last = await head()
  if (process.env.MUSLIN_POLICY_PARENT) {
    await start(process.env.MUSLIN_POLICY_PARENT) // Isolated. No requests on the older build.
    assert.deepEqual(await snapshot(), retained)
  }
  await start()
  assert.deepEqual(await snapshot(), retained)
  assert.deepEqual(await head(), last)
  assert.equal((await owner('/agents/api/state')).paused.local, true)
})

test('built policy editor submits the original textarea bytes to the Worker', async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  const { request, headers, owner } = await populated(t)
  const page = await browser.newPage()
  // Route only the synthetic origin into Miniflare, including the real page script and PUT.
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url())
    if (url.origin !== origin) return route.abort()
    const response = await request(url.pathname, { headers, method: req.method(), raw: req.postDataBuffer() })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers),
      body: Buffer.from(await response.arrayBuffer()) })
  })
  await page.goto(origin + '/agents')
  await page.locator('[data-policy-editor] summary').click()
  const before = await owner(path)
  for (const literal of [...invalid, '250e-1']) {
    const source = documentSource('max_per_day', literal)
    await page.locator('#policy-document').fill(source)
    const pending = page.waitForResponse(origin + path)
    const reload = literal === '250e-1' && page.waitForEvent('load')
    await page.getByRole('button', { name: 'Save policy document' }).click()
    const response = await pending
    assert.deepEqual(response.request().postDataBuffer(), Buffer.from(wrap(source)))
    if (literal === '250e-1') {
      assert.equal(response.status(), 200)
      await reload
      assert.deepEqual(JSON.parse(await page.locator('#policy-document').inputValue()), JSON.parse(source))
      assert.deepEqual((await owner(path)).document, JSON.parse(source))
    } else {
      assert.equal(response.status(), 400)
      await page.locator('#action-status').getByText(/max_per_day\.amount/).waitFor()
      assert.deepEqual(await owner(path), before)
    }
  }
})
