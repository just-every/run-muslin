import assert from 'node:assert/strict'
import test from 'node:test'
import { autonomousPolicy } from './agent-crypto.mjs'
import { fixture, origin } from './studio-worker.mjs'

const name = 'Synthetic participant'
const use = { publisher: origin, channel: 'website', purpose: 'Demo', territory: 'Worldwide', audience: 'Public' }
const choice = { id: 'site', language: 'I permit this website use only.',
  scope: { ...use, edits: ['verbatim', 'technical'], handoffs: ['files/desk'], attribution: 'By Speaker', disclosure: 'Synthetic demonstration' } }

const previous = process.env.MUSLIN_DISCOVERY_BASE
async function names(f, auth) {
  const { result } = await f.rpc(auth, 'tools/list', {})
  return result.tools.map(tool => tool.name)
}

async function populated(t, root) {
  const f = await fixture(t, ['studio:proof'], root)
  await f.upgradeSchema()
  const { requestId, packet } = await f.native('proof.request.prepare', {
    key: 'sample', participant: { name, contact: 'private-contact@example.test' }, filmingNotes: 'private-filming',
    prompts: ['What did you see?'], recordingTerms: 'Private intake', choices: [choice],
  })
  async function submit(packet, path, body) {
    const url = new URL(packet.url)
    const reply = await f.request(url.pathname + '/' + path, {
      headers: { Authorization: 'Bearer ' + url.hash.slice(1) }, body: { name, ...body },
    })
    assert.equal(reply.status, 200)
    return reply.json()
  }
  const { receiptId } = await submit(packet, 'answer', { outcome: 'returned', recordingAccepted: true,
    choices: ['site'], text: 'A synthetic example.', comment: 'private-comment' })
  const attach = () => f.rpc(f.token, 'tools/call', { name: 'muslin.proof.source.attach',
    arguments: { payload: { requestId, receiptId, key: 'source' }, idempotency_key: 'attach' } })
  const attached = (await attach()).result.structuredContent
  assert.deepEqual((await attach()).result.structuredContent, attached)
  assert.equal(attached.evidence, undefined)
  const sourceId = attached.sourceId
  const quote = await f.tool('proof.story.edit', { requestId, sourceId, kind: 'quote', ranges: [{ start: 2, end: 11 }] })
  assert.equal(quote.material, undefined)
  const revision = { id: quote.id, version: quote.version }
  const withdraw = () => submit(packet, 'withdraw', { key: 'withdraw', type: 'withdraw', choice: 'site', note: 'private-note' })
  return { ...f, requestId, sourceId, receiptId, submit, withdraw, revision, attach }
}

async function resource(f, auth, kind, id, refusal) {
  const reply = await f.rpc(auth, 'resources/read', { uri: 'muslin://' + kind + '/' + id })
  if (refusal) {
    assert.equal(reply.error?.data.code, refusal)
    assert.equal(reply.result, undefined)
    return
  }
  return JSON.parse(reply.result.contents[0].text)
}

test('proof reads require separate delegations and preserve the native participant record', async t => {
  const f = await populated(t)
  const { requestId, receiptId, sourceId, revision, tool, authorize } = f
  const args = { requestId, receiptId }
  const subject = { kind: 'source', id: sourceId }
  const read = await authorize('response', 'studio:evidence:response')
  const rights = await authorize('rights', 'studio:evidence:rights')
  const old = await authorize('old', 'studio:proof studio:read')
  for (const [action, payload] of [['response.read', args], ['source.describe', { requestId, sourceId }],
    ['revision.read', { requestId, ...revision }], ['rights.inspect', { requestId, subject }]]) {
    await tool('proof.' + action, payload, old, 'insufficient_scope')
  }
  await tool('proof.rights.inspect', { requestId, subject }, read, 'insufficient_scope')
  await tool('proof.response.read', args, rights, 'insufficient_scope')
  await resource(f, old, 'proof-request', requestId, 'insufficient_scope')
  const review = await f.native('rights.request', { requestId, key: 'review', revisionId: revision.id, version: 1, choices: [] })
  await f.submit(review.packet, 'answer', { outcome: 'changes_requested', comment: 'private-comment' })
  const decision = await tool('proof.response.read', { requestId, reviewId: review.reviewId }, read)
  assert.equal(decision.response.outcome, 'changes_requested')
  assert.deepEqual(decision.revision, { ...revision, offered: [] })
  await f.withdraw()
  await f.start()
  const result = await tool('proof.response.read', args, read)
  assert.equal(result.response.receiptId, receiptId)
  assert.equal(result.response.comment, undefined)
  assert.equal(result.response.originalText, 'A synthetic example.')
  assert.equal(result.response.choices[0].language, choice.language)
  assert.equal(result.response.actor.name, name)
  assert.deepEqual(result.withdrawals[0].request, { type: 'withdraw' })
  const evidence = await f.native('rights.record_evidence', { requestId, subject, key: 'refusal', expectedVersion: 0,
    authority: { holder: name, capacity: 'Speaker', evidence: 'Synthetic document' }, revision,
    outcome: 'declined', language: 'No release for this edit.', scope: choice.scope })
  const { participant, records } = await tool('proof.rights.inspect', { requestId, subject }, rights)
  assert.equal(records[0].id, evidence.id)
  assert.deepEqual(records[0].evidence, evidence.evidence)
  assert.equal(records[0].actor, 'owner-native')
  assert.equal(participant.receiptId, receiptId)
  assert.deepEqual(participant.withdrawals, result.withdrawals)
  assert.equal(participant.choices[0].scope.attribution, choice.scope.attribution)
  assert.equal(participant.choices[0].scope.disclosure, choice.scope.disclosure)
  assert.deepEqual(await tool('proof.request.status', { requestId }, old), { requestId, state: 'returned', withdrawalCount: 1 })
  const status = await resource(f, await authorize('status', 'studio:evidence:status'), 'proof-request', requestId)
  assert.ok(status.answers.some(answer => answer.id === receiptId))
  assert.deepEqual(status.withdrawals, [{ ...result.withdrawals[0], receiptId, reviewId: null }])
  const native = await f.native('proof.response.read', args)
  assert.equal(native.response.comment, 'private-comment')
  assert.equal(native.withdrawals[0].request.note, 'private-note')
  assert.equal((await f.native('rights.inspect', { requestId, subject })).participant.withdrawals[0].request.note, 'private-note')
})

test('discovery and a retry cannot release a historical private write receipt or repeat its effect', async t => {
  const f = await populated(t, previous)
  // Reproduce the old receipt shape on a real, completed attachment.
  const changed = await f.storage().prepare(`UPDATE agent_door_calls
    SET outcome=json_set(outcome,'$.result.evidence',json_object('originalText','Historical detail'))
    WHERE key='attach' AND state='done'`).run()
  assert.equal(changed.meta.changes, 1)
  const snapshot = () => f.storage().prepare(`SELECT decision_id,outcome,
    (SELECT count(*) FROM proof_sources) AS sources FROM agent_door_calls WHERE key='attach'`).first()
  const saved = await snapshot()
  assert.equal(saved.sources, 1)
  async function check() {
    assert.ok((await names(f, f.token)).includes('muslin.proof.source.attach'))
    const retry = await f.attach()
    assert.equal(retry.result._meta['com.runeditrun/error'].code, 'private_receipt')
    assert.equal(retry.result.structuredContent, undefined)
    assert.doesNotMatch(JSON.stringify(retry), /Historical detail/)
    assert.deepEqual(await snapshot(), saved)
  }
  await check()
  await f.start()
  await check()
})

test('a held read rechecks the grant and current withdrawal across restart, review and Stop', async t => {
  const f = await populated(t, previous)
  const { requestId, receiptId, authorize } = f
  async function owner(path, body, method) {
    const reply = await f.request('/agents/api/' + path, { headers: { Cookie: f.cookie }, body, method })
    assert.equal(reply.status, 200)
    const data = await reply.json()
    assert.doesNotMatch(JSON.stringify(data), /private-note|private-comment/)
    return data
  }
  async function policy(rule) {
    const document = autonomousPolicy()
    if (rule) document.rules.push({ id: 'company', class: 'sensitive', ...rule })
    if (rule?.do === 'review') document.reviewers = ['sponsor']
    await owner('policy', { document }, 'PUT')
  }
  const scope = 'studio:evidence:response'
  const auth = await authorize('reader', scope)
  const call = (auth, requestState) => f.rpc(auth, 'tools/call', { name: 'muslin.proof.response.read',
    arguments: { payload: { requestId, receiptId } }, requestState })
  async function approve({ result }) {
    assert.equal(result.structuredContent, undefined)
    const path = 'approvals/' + result._meta['com.runeditrun/error'].approval.id
    const { approval } = await owner(path)
    return (await owner(path + '/approve', { revision: approval.revision, summary_sha256: approval.summary_sha256 })).approval
  }
  await policy({ do: 'approval', approver: ['sponsor'], wait: 'PT1H' })
  assert.deepEqual(await names(f, auth), ['muslin.proof.response.read'])
  const pending = await call(auth)
  assert.equal((await approve(pending)).state, 'executed')
  const old = await authorize('other', scope)
  const held = await call(old)
  const renewed = await authorize('other', 'studio:read')
  await f.withdraw()
  await f.start()
  assert.equal((await f.rpc(old, 'tools/list', {})).status, 401)
  assert.equal((await call(old)).status, 401)
  assert.ok(!(await names(f, renewed)).includes('muslin.proof.response.read'))
  await f.tool('proof.response.read', { requestId }, renewed, 'insufficient_scope')
  assert.equal((await approve(held)).code, 'insufficient_scope')
  assert.deepEqual(await names(f, auth), ['muslin.proof.response.read'])
  const replay = await call(auth, pending.result.requestState)
  // The approval was for the answer as it stood then. What it leaves out it names, and that uses ended it always says.
  assert.match(replay.result.structuredContent._notice, /leaves out what was added after the approval/)
  assert.equal(replay.result.structuredContent.endedUses, 'all')
  assert.equal(replay.result.structuredContent.withdrawalCount, 1)
  await policy()
  assert.deepEqual((await call(auth)).result.structuredContent.withdrawals[0].request, { type: 'withdraw' })
  await policy({ do: 'review' })
  assert.ok((await call(auth)).result._meta['com.runeditrun/review'])
  await owner('pause', { paused: true })
  assert.deepEqual(await names(f, auth), [])
  await f.tool('proof.response.read', { requestId }, auth, 'agents_paused')
  await owner('pause', { paused: false })
  await policy()
  const anew = (await call(auth)).result.structuredContent
  assert.equal(anew.response.receiptId, receiptId)
  assert.deepEqual(anew.withdrawals[0].request, { type: 'withdraw' })
  const audit = (await owner('audit')).rows.filter(row => row.tool === 'muslin.proof.response.read')
  assert.ok(audit.some(row => row.decision === 'review' && row.sponsor.id === 'owner-native' && row.scopes.includes(scope)))
  assert.ok(audit.some(row => row.decision === 'autonomous' && row.resource.id === requestId))
  await f.checkRetainedResults()
  await owner('agents/installer%3Areader/revoke', {})
  await f.start()
  assert.equal((await f.rpc(auth, 'tools/list', {})).status, 401)
  assert.equal((await call(auth)).status, 401)
})

test('neither wildcard authority nor a different sponsor can recover participant evidence', async t => {
  const f = await populated(t)
  const { requestId, sourceId, receiptId, revision, native, tool, authorize } = f
  const { id: assetId } = await native('asset.ingest', { requestId, sourceId, receiptId })
  const cut = await native('render.start', { assetId, format: 'contribution', ...use })
  const grantId = cut.grantIds[0]
  for (const scope of ['*', 'studio:*', 'studio:evidence:*', 'studio:proof studio:archive'])
    assert.equal(await authorize('rejected', scope, 'muslin-studio', 403), 'scope_not_declared')
  const issue = await f.pair()
  const old = await issue('* studio:* studio:proof studio:read studio:resource:grant studio:resource:source studio:resource:job studio:resource:proof-request')
  const scopes = 'studio:read studio:evidence:grant studio:evidence:cut studio:evidence:response studio:evidence:revision studio:evidence:status studio:evidence:source studio:evidence:rights studio:resource:job'
  const other = await issue(scopes, true)
  const sponsor = await issue(scopes)
  const legacy = await names(f, old)
  assert.ok(legacy.includes('muslin.proof.source.attach') && legacy.includes('muslin.rights.check'))
  const eligible = await names(f, sponsor)
  assert.deepEqual(await names(f, other), eligible)
  for (const action of ['proof.response.read', 'proof.revision.read', 'proof.rights.inspect', 'proof.source.describe', 'grant.find', 'cut.find']) {
    assert.ok(eligible.includes('muslin.' + action) && !legacy.includes('muslin.' + action))
  }
  await tool('proof.response.read', { requestId }, old, 'insufficient_scope')
  await tool('grant.find', { assetId }, old, 'insufficient_scope')
  await tool('cut.find', { assetId }, old, 'insufficient_scope')
  await resource(f, old, 'grant', grantId, 'insufficient_scope')
  await resource(f, old, 'proof-request', requestId, 'insufficient_scope')
  await resource(f, old, 'source', assetId, 'resource_unavailable')
  await resource(f, old, 'job', cut.id, 'resource_unavailable')
  await tool('proof.response.read', { requestId }, other, 'not_found')
  await tool('rights.check', { ...use, assetId }, other, 'not_found')
  await tool('placement.find', { requestId }, other, 'not_found')
  await tool('rights.check', { requestId, use, revision }, old, 'insufficient_scope')
  assert.deepEqual((await tool('rights.check', { assetId, ...use }, old)).bindings, [])
  assert.equal((await tool('rights.check', { assetId, ...use }, sponsor)).bindings[0].receiptId, receiptId)
  await tool('proof.revision.read', { requestId, ...revision }, other, 'not_found')
  await resource(f, other, 'proof-request', requestId, 'resource_unavailable')
  await resource(f, other, 'grant', grantId, 'resource_unavailable')
  for (const token of [old, other]) assert.deepEqual((await tool('asset.search', {}, token)).items, [])
  for (const action of ['grant.find', 'cut.find']) assert.deepEqual((await tool(action, { assetId }, other)).items, [])

  assert.equal((await tool('asset.search', {}, sponsor)).items[0].rightsRef, receiptId)
  const [grant] = (await tool('grant.find', { assetId }, sponsor)).items
  assert.deepEqual(await resource(f, sponsor, 'grant', grantId), grant)
  assert.equal(grant.terms, choice.language)
  assert.equal(grant.custody.receiptId, receiptId)
  assert.equal((await resource(f, sponsor, 'job', cut.id)).custody.sourceId, sourceId)
  assert.equal((await tool('proof.revision.read', { requestId, ...revision }, sponsor)).material.quotation, 'synthetic')
  const link = await native('placement.publish', { cutId: cut.id, destination: 'Preview', controller: 'Desk' })
  assert.equal((await f.request(link.url)).status, 200)
  assert.deepEqual((await tool('placement.find', { assetId }, old)).items[0].custody, [])
  assert.equal((await tool('placement.find', { assetId }, sponsor)).items[0].custody[0].receiptId, receiptId)
  const copy = await native('placement.record', { cutId: cut.id, destination: 'Offsite', controller: 'Desk' })
  const payload = { copies: 'external', horizon: new Date(Date.now() + 86400000).toISOString() }
  const inspect = async auth => {
    const reply = await f.invoke('placement.find', payload, auth)
    for (const evidence of [requestId, sourceId, receiptId, choice.language, 'A synthetic example.', name])
      assert.ok(!JSON.stringify(reply).includes(evidence))
    return reply.result.structuredContent.items.map(i => [i.id, i.status, i.allowedNow])
  }
  assert.deepEqual(await inspect(other), [])
  assert.deepEqual(await inspect(old), [[copy.id, 'unverified', null]])
  assert.deepEqual(await inspect(sponsor), await inspect(old))
  await f.withdraw()
  await f.start()
  assert.deepEqual(await inspect(sponsor), [[copy.id, 'withdrawn', false]])
  assert.equal((await f.request(link.url)).status, 410)
  assert.equal((await tool('rights.check', { cutId: cut.id }, sponsor)).allowed, false)
  assert.equal((await resource(f, sponsor, 'grant', grantId)).withdrawals[0].channel, 'website')
  await resource(f, sponsor, 'job', cut.id, 'resource_unavailable')
})

test('quote cards keep the original words and terms out of job and delivery receipts', async t => {
  const f = await populated(t)
  const { requestId, sourceId, receiptId, native, tool, authorize } = f
  const { id: assetId } = await native('asset.ingest', { requestId, sourceId, receiptId })
  const brief = await native('brief.save', { ...use, brand: 'Paper', colour: '#555555', product: 'Paper',
    hook: 'Example', cta: 'More', claimEvidence: 'Synthetic brief' })
  const cut = await native('render.start', { ...use, assetId, briefId: brief.id, format: 'contribution', cardFormat: 'square' })
  assert.ok(cut.alt.includes('A synthetic example.'))
  const reader = await authorize('card', 'studio:read studio:evidence:cut studio:resource:delivery')
  const job = await tool('job.status', { jobId: cut.id }, reader)
  assert.equal(job.alt, undefined)
  assert.equal(job.disclosure, cut.disclosure)
  // The card shows the participant's words, so looking takes the source delegation too.
  const look = { jobId: cut.id, look: true }
  assert.equal((await tool('job.status', look, reader, 'insufficient_scope')).scope, 'studio:evidence:source')
  const viewer = await authorize('viewer', 'studio:read studio:evidence:cut studio:evidence:source')
  const [, picture] = (await f.invoke('job.status', look, viewer)).result.content
  assert.equal(picture.mimeType, 'image/png')
  const payload = { cutId: cut.id, deliveryId: 'card', destination: 'files', recipientId: 'desk', ctaUrl: origin + '/paper' }
  const original = await native('delivery.prepare', payload)
  assert.equal(original.manifest.files[0].alt, cut.alt)
  assert.deepEqual(original.manifest.grant.terms, [choice.language])
  const receipt = await tool('delivery.prepare', payload)
  const resourceBody = JSON.parse((await resource(f, reader, 'delivery', 'card')).body)
  for (const record of [receipt, resourceBody]) {
    assert.equal(record.manifestSha256, original.manifestSha256)
    assert.equal(record.manifest.files[0].alt, undefined)
    assert.equal(record.manifest.grant.terms, undefined)
    assert.equal(record.manifest.grant.reference, cut.grantIds[0])
    assert.deepEqual(record.manifest.disclosures, [cut.disclosure])
  }
})

test('restored history never matches private comments or notes in agent search', async t => {
  const f = await populated(t)
  await f.withdraw()
  const archive = await f.native('archive.export', {})
  const { historyId } = await f.native('archive.restore', { archive, sha256: archive.sha256 })
  const reader = await f.authorize('history', 'studio:archive', 'muslin-archive')
  for (const query of ['private-note', 'private-comment']) {
    assert.ok((await f.native('archive.search', { historyId, query })).total)
    assert.equal((await f.tool('archive.search', { historyId, query }, reader)).total, 0)
  }
  const found = await f.invoke('archive.search', { historyId, query: f.receiptId }, reader)
  assert.ok(found.result.structuredContent.total)
  // What somebody else wrote reaches an agent marked as such, from an archive too.
  assert.equal(found.result._meta['com.runeditrun/untrusted'], true)
})

test('sequence discovery preserves participant custody boundaries through renewal and withdrawal', async t => {
  const f = await populated(t, previous)
  const { requestId, sourceId, receiptId, native, tool, authorize } = f
  const { id: assetId } = await native('asset.ingest', { requestId, sourceId, receiptId })
  const brief = await native('brief.save', { ...use, brand: 'Paper', colour: '#555555', product: 'Paper',
    hook: 'Example', cta: 'More', claimEvidence: 'Synthetic brief' })
  const cut = await native('render.start', { ...use, assetId, briefId: brief.id, format: 'contribution', cardFormat: 'square' })
  const { id: sequenceId } = await tool('walkthrough.edit', { title: 'Demo', cta: 'More', href: '/more', cuts: [cut.id] })
  const publish = { sequenceId, destination: 'Page', controller: 'Desk' }
  const available = await names(f, f.token)
  assert.ok(available.includes('muslin.placement.publish'))
  const { url, parts } = await tool('placement.publish', publish)
  assert.equal((await f.request(url)).status, 200)
  const consent = 'studio:proof studio:read studio:resource:placement'
  const legacy = await authorize('legacy', consent)
  const renewed = await authorize('legacy', consent)
  assert.equal((await f.rpc(legacy, 'tools/list', {})).status, 401)
  const issue = await f.pair(autonomousPolicy(), previous)
  const rights = consent + ' studio:evidence:rights'
  const sponsor = await issue(rights)
  const restricted = [renewed, await issue(consent + ' * studio:* studio:evidence:*'), await issue(rights, true)]
  for (const auth of restricted) {
    const tools = await names(f, auth)
    assert.ok(tools.includes('muslin.placement.find') && !tools.includes('muslin.placement.publish'))
    await tool('placement.publish', publish, auth, 'insufficient_scope')
    const { tours, items } = await tool('placement.find', { sequenceId }, auth)
    assert.deepEqual(tours[0].parts, parts)
    assert.deepEqual(items[0].custody, [])
    assert.ok(!JSON.stringify(items).includes(receiptId))
    await tool('proof.response.read', { requestId }, auth, 'insufficient_scope')
    assert.ok(!JSON.stringify(await resource(f, auth, 'placement', parts[0])).includes(receiptId))
  }
  const find = async () => (await tool('placement.find', { sequenceId }, sponsor)).items[0]
  assert.equal((await find()).custody[0].receiptId, receiptId)
  assert.deepEqual((await tool('placement.find', { requestId }, sponsor)).items.map(p => p.id), parts)
  assert.equal((await tool('placement.publish', publish)).created, false)
  await f.withdraw()
  assert.deepEqual(await names(f, f.token), available)
  assert.equal((await find()).status, 'blocked')
  await f.start()
  assert.deepEqual(await names(f, f.token), available)
  assert.equal((await find()).status, 'blocked')
  await tool('placement.publish', publish, f.token, 'studio_refused')
  assert.equal((await f.request(url)).status, 410)
  assert.equal((await f.request(url + '/media/0')).status, 410)
  await f.checkRetainedResults()
})
