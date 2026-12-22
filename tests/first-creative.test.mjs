import assert from 'node:assert/strict'
import test from 'node:test'
import { PNG } from 'pngjs'
import { fixture, origin, sha } from './studio-worker.mjs'

// Run after pnpm run build. A new agent follows the README's first creative.
test('an agent takes one product capture to two live versions and compares their loads', async t => {
  const { request, rpc, tool, token, authorize, upgradeSchema } = await fixture(t, ['studio:resource:placement'])
  await upgradeSchema()
  const { tools } = (await rpc(token, 'tools/list')).result
  const fields = name => tools.find(entry => entry.name === 'muslin.' + name).inputSchema.properties.payload.properties
  assert.ok(fields('variant.make').publisher.description.includes(origin))

  const png = new PNG({ width: 40, height: 30 })
  for (let i = 0; i < png.data.length; i += 4) png.data.set([i % 200, 90, 40, 255], i)
  const capture = { name: 'planner.png', mime: 'image/png', source: 'Synthetic planner', rightsRef: 'Memo',
    bytesBase64: PNG.sync.write(png).toString('base64') }
  // The refused label must leave the same bytes usable.
  await tool('asset.ingest', { ...capture, origin: 'product' }, token, 'studio_refused')
  const { id: assetId } = await tool('asset.ingest', { ...capture, origin: 'company' })
  const words = { brand: 'Tidewater', product: 'Planner', colour: '#14342b', hook: 'Every crew covered',
    cta: 'See the planner', audience: 'Public', channel: 'website', purpose: 'Launch', claimEvidence: 'Planner page' }
  // A field beside payload is named, nothing is saved and the same key still works.
  const stray = await rpc(token, 'tools/call', { name: 'muslin.brief.save', arguments: { payload: words, destination: 'Hero', idempotency_key: 'brief' } })
  assert.deepEqual(stray.result._meta['com.runeditrun/error'].arguments, ['destination'])
  assert.deepEqual((await tool('brand.get', {})).items, [])
  const brief = await tool('brief.save', words, token, undefined, 'brief')
  const use = { channel: 'website', publisher: origin, purpose: 'Launch', territory: 'Worldwide' }
  const grant = await tool('rights.record_evidence', { assetId, holder: 'Tidewater', terms: 'Website', evidence: 'Memo',
    channels: ['website'], publishers: [origin, 'Tidewater'], purposes: ['Launch'], audiences: ['Public'],
    territories: ['Worldwide'], edits: ['crop', 'text'], endsAt: null })
  const check = publisher => tool('rights.check', { assetId, ...use, publisher, audience: 'Public' })
  const named = await check('Tidewater')
  assert.equal(named.allowed, true)
  assert.ok(named.managedIssue.includes(origin))
  assert.equal((await check(origin)).managedIssue, null)

  const version = { assetId, briefId: brief.id, ...use, format: 'landscape', alt: 'Planner' }
  const wide = await tool('variant.make', { ...version, hook: 'WWWWWWWWWWWW '.repeat(8).trim() }, token, 'text_overflow')
  assert.equal(wide.field, 'hook')
  const cuts = [await tool('variant.make', { ...version, hook: null, crop: null }), await tool('variant.make', { ...version, hook: 'Swap a shift' })]
  const links = []
  for (const cut of cuts) links.push(await tool('placement.publish', { cutId: cut.id, destination: 'Hero', controller: 'Desk' }))
  for (const [index, loads] of [2, 5].entries()) for (let i = 0; i < loads; i++) {
    const response = await request(links[index].url)
    assert.equal(sha(Buffer.from(await response.arrayBuffer())), cuts[index].digest)
  }

  const find = { assetId, serves: true }
  const { items } = await tool('placement.find', find)
  assert.deepEqual(links.map(link => items.find(item => item.id === link.id).originDelivery.revisions[0].days[0].get200), [2, 5])
  assert.deepEqual((await tool('placement.find', { placementId: links[1].id })).items.map(item => item.id), [links[1].id])
  const library = await authorize('library-agent', 'studio:read')
  assert.equal((await tool('placement.find', find, library, 'insufficient_scope')).scope, 'studio:resource:placement')
  const uncounted = await tool('placement.find', { ...find, placementId: null, serves: false }, library)
  assert.deepEqual(uncounted.items.map(item => item.originDelivery), [undefined, undefined])

  await tool('placement.remove', { placementId: links[0].id })
  assert.equal((await request(links[0].url)).status, 410)
  assert.equal((await request(links[1].url)).status, 200)
  await tool('rights.record_withdrawal', { grantId: grant.id, channel: 'website', reason: 'Ended' })
  assert.equal((await request(links[1].url)).status, 410)
})

test('an agent asks a customer for a story, places it and sees when the customer withdrew', async t => {
  const mail = []
  let lost = false
  const { request, tool, storage, upgradeSchema } = await fixture(t, ['studio:proof', 'studio:contact', 'studio:evidence:status',
    'studio:evidence:response', 'studio:evidence:rights'], undefined, {
    bindings: { MAIL_PROVIDER: 'resend', MAIL_FROM: 'stories@example.test', MAIL_API_KEY: 'synthetic' },
    async fetch(call) {
      assert.equal(call.url, 'https://api.resend.com/emails')
      const id = 'message-' + mail.push(await call.json())
      return lost ? new Response(null, { status: 502 }) : Response.json({ id })
    },
  })
  await upgradeSchema()
  const name = 'Synthetic customer', disclosure = 'No payment.'
  const use = { purpose: 'Launch', channel: 'website', territory: 'Worldwide', audience: 'Public' }
  const ask = (key, publisher, contact = 'customer@example.test') => tool('proof.request.prepare', { key, participant: { name, contact }, prompts: ['What changed?'],
    recordingTerms: 'Private until you choose a use.', choices: [{ id: 'site', language: 'You may use this on the website.',
      scope: { ...use, publisher, edits: ['verbatim', 'technical'], attribution: name, disclosure } }] })
  // The company's own name is refused at publication unless the studio carries it, so the draft says so.
  const { managedIssues } = await ask('named', 'Tidewater')
  assert.deepEqual(managedIssues.map(({ id, issue }) => [id, issue.includes(origin)]), [['site', true]])
  // A contact the sender refuses is not a lost answer: nothing left, and the agent reads that.
  const phone = await ask('phone', origin, '+44 7700 900123')
  const refused = await tool('proof.request.send', { requestId: phone.requestId, linkId: phone.linkId, key: 'first', intent: 'initial' })
  assert.deepEqual([refused.state, mail.length], ['not_sent', 0])
  const asked = await ask('story', origin)
  assert.deepEqual(asked.managedIssues, [])

  const { requestId, linkId } = asked
  const sent = await tool('proof.request.send', { requestId, linkId, key: 'first', intent: 'initial' })
  assert.deepEqual([sent.state, sent.receipts[0].reference, mail.length], ['sent', 'message-1', 1])
  const owner = await storage().prepare("SELECT id,display_name AS name FROM oa_operators WHERE role='owner'").first()
  assert.ok(mail[0].subject.endsWith(' from ' + owner.name))
  assert.ok(!JSON.stringify(mail).includes(owner.id))

  // A lost answer reads uncertain, leaves once and closes only on what the provider shows.
  lost = true
  const unsure = await ask('unsure', origin)
  const again = { requestId: unsure.requestId, linkId: unsure.linkId, intent: 'initial' }
  const { attemptId, state } = await tool('proof.request.send', { ...again, key: 'first' })
  assert.equal((await tool('proof.request.send', { ...again, key: 'second' })).attemptId, attemptId)
  const sends = async () => (await tool('proof.request.status', { requestId: unsure.requestId })).sends.map(s => [s.attemptId, s.state])
  assert.deepEqual([state, mail.length, await sends()], ['uncertain', 2, [[attemptId, 'uncertain']]])
  // The same holds when the receipt itself was never saved. A send that may still be running is left alone.
  await storage().prepare("UPDATE proof_transport SET state='pending' WHERE id=?").bind(attemptId).run()
  const seen = { requestId: unsure.requestId, attemptId, observation: 'sent', key: 'log', reference: 'message-2', evidence: 'Provider log', actualSender: 'stories@example.test' }
  assert.equal((await tool('proof.request.reconcile', seen)).state, 'pending')
  await storage().prepare('UPDATE proof_transport SET created_at=created_at-600000 WHERE id=?').bind(attemptId).run()
  assert.equal((await tool('proof.request.reconcile', seen)).state, 'sent')
  assert.deepEqual([mail.length, await sends()], [2, [[attemptId, 'sent']]])

  const link = new URL(mail[0].text.match(/https:\S+\/contribute\/\S+/)[0])
  const customer = async (path, body) => {
    const response = await request(link.pathname + '/' + path, { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, body: { name, ...body } })
    assert.ok(response.ok, path + ' ' + response.status)
  }
  await customer('answer', { outcome: 'returned', recordingAccepted: true, choices: ['site'], text: 'The launch went out on time.' })
  const { response: { receiptId } } = await tool('proof.response.read', { requestId })
  const { sourceId } = await tool('proof.source.attach', { requestId, key: 'story', receiptId })
  const { id: assetId } = await tool('asset.ingest', { requestId, sourceId, receiptId })
  const brief = await tool('brief.save', { brand: 'Tidewater', product: 'Planner', colour: '#14342b', hook: 'Every crew covered',
    cta: 'See the planner', audience: 'Public', channel: 'website', purpose: 'Launch', claimEvidence: 'Planner page' })
  const cut = await tool('variant.make', { assetId, briefId: brief.id, ...use, publisher: origin, format: 'contribution', cardFormat: 'square', alt: 'Quote' })
  const placed = await tool('placement.publish', { cutId: cut.id, destination: 'Quote', controller: 'Desk' })
  assert.equal((await request(placed.url)).status, 200)

  // The time to answer is over and the use still runs, so the same link still takes the withdrawal.
  await storage().prepare('UPDATE proof_links SET expires_at=(SELECT created_at+1 FROM proof_answers a WHERE a.request_id=proof_links.request_id) WHERE id=?').bind(linkId).run()
  assert.equal((await request(placed.url)).status, 200)
  await customer('withdraw', { key: 'stop', type: 'withdraw', choice: 'site' })
  assert.equal((await request(placed.url)).status, 410)
  const { withdrawals: [withdrawal] } = await tool('proof.request.status', { requestId })
  const { items: [item] } = await tool('placement.find', { requestId })
  const { from, until, endedBy } = item.history[0].authorization
  assert.deepEqual([item.status, from, until, endedBy],
    ['blocked', placed.createdAt, new Date(withdrawal.created_at).toISOString(), 'rights'])
})

test('a sign-in link says it was asked for, reaches the owner once and a request to a customer says no kind', async t => {
  const relayUrl = 'https://relay.example.test/send', owner = 'owner@example.test'
  const posts = [], delivered = []
  let relay
  const { request, tool, upgradeSchema } = await fixture(t, ['studio:proof', 'studio:contact'], undefined, {
    bindings: { MAIL_PROVIDER: 'rer', MAIL_RELAY_URL: relayUrl, MAIL_FROM: 'stories@example.test', MAIL_API_KEY: 'synthetic' },
    async fetch(call) {
      assert.equal(call.url, relayUrl)
      const mail = await call.json()
      posts.push(mail)
      if (relay === 'closed') return new Response(null, { status: 403 })
      if (relay === 'older' && Object.keys(mail).some(field => !['to', 'subject', 'text', 'html', 'messageKey'].includes(field)))
        return new Response(null, { status: 400 })
      delivered.push(mail)
      return relay === 'lost' ? new Response(null, { status: 502 })
        : Response.json({ messageId: `<message-${delivered.length}@example.test>` }, { status: 202 })
    },
  })
  await upgradeSchema()
  const signIn = async (kind, status = 202) => {
    relay = kind
    posts.length = delivered.length = 0
    assert.equal((await request('/auth/magic-link', { body: { email: owner } })).status, status)
    return [posts.map(mail => mail.kind), delivered.length]
  }
  const enter = async () => {
    const link = new URL(delivered[0].text.match(/https:\S+\/auth\/confirm\S+/)[0])
    const entered = await request(link.pathname, { body: { token: link.searchParams.get('token') }, redirect: 'manual' })
    return entered.headers.get('set-cookie')?.startsWith('__Host-operator_session=')
  }
  assert.deepEqual(await signIn('current'), [['auth'], 1])
  // A relay that does not know the field refuses it, and the link still arrives and works.
  assert.deepEqual(await signIn('older'), [['auth', undefined], 1])
  assert.equal(await enter(), true)
  // The mail may have left, so it is not sent again. Any other refusal is final.
  assert.deepEqual(await signIn('lost'), [['auth'], 1])
  assert.deepEqual(await signIn('closed', 503), [['auth'], 0])

  relay = 'current'
  posts.length = 0
  const { requestId, linkId } = await tool('proof.request.prepare', { key: 'story', participant: { name: 'Synthetic customer', contact: 'customer@example.test' },
    prompts: ['What changed?'], recordingTerms: 'Private until you choose a use.', choices: [] })
  const { state } = await tool('proof.request.send', { requestId, linkId, key: 'first', intent: 'initial' })
  assert.deepEqual([state, posts.map(mail => 'kind' in mail)], ['sent', [false]])
})
