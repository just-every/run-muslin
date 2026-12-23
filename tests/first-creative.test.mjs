import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { PNG } from 'pngjs'
import { autonomousPolicy, heldPolicy } from './agent-crypto.mjs'
import { DAY, heldMail, meta } from './held-mail.mjs'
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
  assert.equal((await tool('project.edit', { cutId: cuts[1].id, hook: null, alt: 'Planner board' })).hook, 'Swap a shift')
  const links = []
  const page = 'https://tidewater.com/planner?utm_source=home'
  await tool('placement.publish', { cutId: cuts[0].id, destination: 'Hero', controller: 'Desk', href: 'https://tidewater.com/planner?token=1' }, token, 'studio_refused')
  for (const cut of cuts) links.push(await tool('placement.publish', { cutId: cut.id, destination: 'Hero', controller: 'Desk', href: page }))
  for (const [index, loads] of [2, 5].entries()) for (let i = 0; i < loads; i++) {
    const response = await request(links[index].url)
    // The company's own page may show the picture.
    assert.equal(response.headers.get('cross-origin-resource-policy'), 'cross-origin')
    assert.equal(sha(Buffer.from(await response.arrayBuffer())), cuts[index].digest)
  }
  // A post elsewhere gets its counted link before it has an address, and keeps it afterwards.
  const post = await tool('placement.record', { cutId: cuts[1].id, destination: 'Bluesky', controller: 'Desk', href: page })
  const followed = (url, method) => request(url, { method, redirect: 'manual' })
  for (const [{ visitUrl }, visits] of [[links[0], 3], [post, 2]]) {
    for (let i = 0; i < visits; i++) {
      const response = await followed(visitUrl)
      assert.deepEqual([response.status, response.headers.get('location')], [302, page])
    }
    // An agent can check a link without counting itself.
    assert.equal((await followed(visitUrl, 'HEAD')).status, 302)
  }
  assert.equal((await request(links[0].url, { method: 'HEAD' })).status, 200)
  await tool('placement.record', { placementId: post.id, url: 'https://bsky.app/profile/tidewater/post/abc' })
  const visits = async () => {
    const { items } = await tool('placement.find', { assetId, serves: true })
    return [...links, post].map(({ id }) => items.find(item => item.id === id).visits).map(v => [v.coverage, v.total])
  }
  const brought = [['fromPublication', 3], ['fromPublication', 0], ['fromPublication', 2]]
  assert.deepEqual(await visits(), brought)

  const find = { assetId, serves: true }
  const { items } = await tool('placement.find', find)
  assert.deepEqual(links.map(link => items.find(item => item.id === link.id).originDelivery.revisions[0].days[0].get200), [2, 5])
  assert.deepEqual((await tool('placement.find', { placementId: links[1].id })).items.map(item => item.id), [links[1].id])
  const library = await authorize('library-agent', 'studio:read')
  assert.equal((await tool('placement.find', find, library, 'insufficient_scope')).scope, 'studio:resource:placement')
  const uncounted = await tool('placement.find', { ...find, placementId: null, serves: false }, library)
  assert.deepEqual(uncounted.items.map(item => [item.originDelivery, item.visits]), Array(3).fill([undefined, undefined]))

  // Some networks put a post under /@account. An @ inside a word can be a person's address.
  const elsewhere = { cutId: cuts[1].id, destination: 'Mastodon', controller: 'Desk' }
  for (const path of ['mail/nadia@tidewater.example', '@tidewater/nadia%40tidewater.example']) {
    await tool('placement.record', { ...elsewhere, url: 'https://mastodon.social/' + path }, token, 'studio_refused')
  }
  const profile = 'https://mastodon.social/@tidewater/114'
  assert.equal((await tool('placement.record', { ...elsewhere, url: profile })).url, profile)

  await tool('placement.remove', { placementId: links[0].id })
  for (const url of [links[0].url, links[0].visitUrl]) assert.equal((await followed(url)).status, 410)
  assert.equal((await request(links[1].url)).status, 200)
  await tool('rights.record_withdrawal', { grantId: grant.id, channel: 'website', reason: 'Ended' })
  for (const url of [links[1].url, links[1].visitUrl, post.visitUrl]) assert.equal((await followed(url)).status, 410)
  // A person who presses a closed picture reads a sentence. It names nobody and says nothing about why.
  const person = await request(post.visitUrl, { redirect: 'manual', headers: { Accept: 'text/html,application/xhtml+xml' } })
  assert.equal(person.status, 410)
  assert.match(person.headers.get('content-type'), /^text\/html/)
  const unknown = await request('/share/' + '0'.repeat(40) + '/go', { redirect: 'manual', headers: { Accept: 'text/html' } })
  const said = await person.text()
  assert.match(said, /This link is closed/)
  assert.equal(await unknown.text(), said)
  // What was counted stays, and a closed link adds nothing.
  assert.deepEqual(await visits(), brought)
})

test('an agent asks a customer for a story, places it and sees when the customer withdrew', async t => {
  const mail = []
  let lost = false
  const { request, tool, storage, upgradeSchema, allowCustomerMail } = await fixture(t, ['studio:proof', 'studio:contact', 'studio:evidence:status',
    'studio:evidence:response', 'studio:evidence:rights'], undefined, {
    bindings: { MAIL_PROVIDER: 'resend', MAIL_FROM: 'stories@example.test', MAIL_API_KEY: 'synthetic' },
    async fetch(call) {
      assert.equal(call.url, 'https://api.resend.com/emails')
      const id = 'message-' + mail.push(await call.json())
      return lost ? new Response(null, { status: 502 }) : Response.json({ id })
    },
  })
  await upgradeSchema()
  await allowCustomerMail()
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
  // The agent read the same mail when it prepared the request, without the link that answers for the customer.
  const [privateLink] = /https:\S+\/contribute\/\S+/.exec(mail[0].text)
  assert.equal(asked.letter, `Subject: ${mail[0].subject}\n\n${mail[0].text.replaceAll(privateLink, '[their private link]')}`)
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
  const shown = await request(placed.url)
  assert.equal(shown.status, 200)
  // The card carries the company's colour, as the brief says.
  const card = PNG.sync.read(Buffer.from(await shown.arrayBuffer()))
  assert.deepEqual([...card.data.subarray(0, 3)], [0x14, 0x34, 0x2b])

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

test('a person has 30 days to say yes to a customer mail, and one yes sends it once', async t => {
  const f = await heldMail(t, ['minutes', 'day', 'month', 'late'])
  const minutes = await f.ask('minutes'), day = await f.ask('day'), month = await f.ask('month'), late = await f.ask('late')
  assert.ok(Math.abs(month.expires - f.now() - 30 * DAY) < 60_000, 'the person has 30 days, not the five minutes of the key')
  assert.equal(f.sent, 0)
  assert.deepEqual((await f.person('approvals/' + month.id)).approval.summary.recipients, ['month@example.test'])
  // The studio's other work goes on while a person decides.
  await f.native('brief.save', { brand: 'Example', product: 'Swatch', colour: '#691948', audience: 'Public',
    channel: 'website', purpose: 'Launch', claimEvidence: 'Fixture', hook: 'Spring colours', cta: 'See colours' })

  // Six minutes on, the policy envelope is late. That costs the person a second try, not the request.
  await f.wait(6 * 60_000)
  assert.equal((await minutes.approve()).code, 'policy_unavailable')
  await f.later(6 * 60_000)
  assert.equal((await minutes.approve()).state, 'executed')
  assert.equal((await minutes.approve()).state, 'executed')
  const receipt = meta(await minutes.again(), 'receipt')
  assert.equal(receipt.approval_id, minutes.id)
  assert.equal(f.mailed('minutes'), 1)

  await f.later(25 * 3_600_000)
  assert.equal(meta(await month.again(), 'error').approval.id, month.id, 'a later key finds the same request')
  await Promise.all([day.approve(), day.approve()])
  assert.equal((await day.approve()).state, 'executed')
  assert.equal(f.mailed('day'), 1)

  await f.later(29 * DAY)
  await Promise.all([month.approve(), month.approve()])
  assert.equal((await month.approve()).state, 'executed')
  assert.equal(meta(await month.again(), 'receipt').approval_id, month.id)
  assert.equal(f.mailed('month'), 1)
  assert.deepEqual(meta(await minutes.again(), 'receipt'), receipt)

  await f.later(31 * DAY)
  assert.equal((await late.approve()).code, 'approval_expired')
  assert.equal(meta(await late.again(), 'error').code, 'approval_expired')
  // The receipt stays with its key for 30 days. After that the same call only asks a person again.
  assert.equal(meta(await minutes.again(), 'error').code, 'approval_required')
  assert.equal(f.sent, 3)
})

test('the first mail of a kind waits on the owner\'s Today, and a lasting yes lets later ones go until it ends', async t => {
  const f = await heldMail(t, ['no', 'one', 'two', 'three', 'paused', 'stopped', 'four'], autonomousPolicy())
  const FIRST = 'muslin.request.first', FOLLOW = 'muslin.request.follow-up'
  const listed = async () => {
    const { tools } = (await f.rpc(await f.bearer(), 'tools/list')).result
    const { description, _meta } = tools.find(tool => tool.name === 'muslin.proof.request.send')
    const kinds = _meta['com.runeditrun/standing']
    // The description says what the tool does, then for each kind what it covers and whether the first yes is missing.
    assert.ok(description.startsWith('Send the scoped packet to its intended participant and record the transport receipt. '))
    for (const kind of kinds) assert.ok(description.includes(kind.words + (kind.yes === 'needed' ? ' (The owner has not said yes to this yet' : ' (')))
    return Object.fromEntries(kinds.map(kind => [kind.surface, kind.yes]))
  }
  const today = ({ request: { arguments: asked } }) => f.issue.pull('native-approval-read', { manager: asked.actor, approval: asked.id, decision: asked.decision })
  const yeses = async () => (await f.issue.pull('standing-approvals-read')).standing
  const code = reply => meta(reply, 'error').code

  // The policy lets every call run and says nothing about customers, so the agent reads that the first one waits.
  assert.deepEqual(await listed(), { [FIRST]: 'needed', [FOLLOW]: 'needed', 'muslin.request.review': 'needed', 'muslin.request.after-no': 'needed' })
  const no = await f.ask('no'), one = await f.ask('one')
  assert.equal(one.request.tool, 'native_approval.reference')
  assert.doesNotMatch(JSON.stringify(one.request), /Synthetic customer|example\.test|What changed/)
  // The owner's Business reads whom it is for and the mail itself. The customer's private link is not in it.
  const shown = await today(one)
  assert.deepEqual([shown.status, shown.state, shown.standing, shown.ask.subject, shown.ask.to], [200, 'pending', true, 'Synthetic customer', ['one@example.test']])
  assert.match(shown.ask.text, /^Subject: .+\n\n.*\[their private link\]/s)
  assert.match(shown.ask.allows, /request for their story/)
  const page = await f.page('/agents/approvals/' + one.id)
  assert.ok(page.includes('one@example.test') && page.includes('value="standing"'))
  const { packet } = await f.storage().prepare('SELECT packet FROM proof_links WHERE id=?').bind(f.prepared.one.linkId).first()
  const secret = new URL(JSON.parse(packet).url).hash.slice(1)
  assert.ok(secret.length > 20)
  const held = await f.storage().prepare('SELECT saved FROM agent_door_approvals WHERE id=?').bind(one.id).first('saved')
  for (const text of [JSON.stringify(shown), page, held]) assert.ok(!text.includes(secret))

  // A no sends nothing. A lasting yes sends this one, and the next customer's goes without asking.
  const state = async name => (await f.tool('proof.request.status', { requestId: f.prepared[name].requestId })).state
  assert.equal(await state('no'), 'prepared')
  // It is not as if nobody had tried: the status names the page where the owner answers.
  const waits = (await f.native('proof.request.status', { requestId: f.prepared.no.requestId })).waitsForOwner
  assert.deepEqual([waits.open, Date.parse(waits.until) > Date.now()], ['/agents/approvals/' + no.id, true])
  const inStudio = async () => (await f.native('studio', {})).requests.find(row => row.id === f.prepared.no.requestId).state
  assert.equal(await inStudio(), 'waits')
  assert.equal((await no.reject()).state, 'rejected')
  assert.equal(await inStudio(), 'refused')
  assert.deepEqual([await state('no'), await state('one')], ['refused', 'prepared'])
  const told = await f.native('proof.request.status', { requestId: f.prepared.no.requestId })
  assert.ok(Date.parse(told.refused.at) > 0)
  // The agent takes back the one the owner did not want. An old yes to it would send nothing.
  assert.equal((await f.tool('proof.request.cancel', { requestId: f.prepared.no.requestId })).state, 'cancelled')
  assert.equal(await state('no'), 'cancelled')
  // The owner's no and its reason outlive the request, for the next agent that thinks of this person.
  assert.deepEqual((await f.native('proof.request.status', { requestId: f.prepared.no.requestId })).refused, told.refused)
  assert.deepEqual([f.sent, (await today(no)).state, await yeses()], [0, 'rejected', []])
  assert.equal((await one.approve({ yes: 'standing' })).state, 'executed')
  assert.deepEqual([(await today(one)).state, f.mailed('one')], ['executed', 1])
  const [lasting, ...others] = await yeses()
  assert.deepEqual([lasting.surface, lasting.in_force, others], [FIRST, true, []])
  assert.ok((await f.page('/agents')).includes(`data-standing-id="${lasting.id}"`))
  assert.equal(meta(await f.send('two'), 'receipt').yes, 'standing')
  assert.equal(f.mailed('two'), 1)
  // Writing again is another kind.
  assert.deepEqual([(await listed())[FIRST], (await listed())[FOLLOW]], ['standing', 'needed'])
  const chase = await f.ask('two', undefined, { key: 'chase', intent: 'follow_up' })
  assert.match((await today(chase)).ask.allows, /email a customer again/)
  assert.equal((await chase.approve({ yes: 'once' })).state, 'executed')
  assert.deepEqual([f.mailed('two'), (await yeses()).length], [2, 1])
  await f.ask('one', undefined, { key: 'chase', intent: 'follow_up' })
  // A yes to first requests does not cover somebody who said no since.
  const declining = new URL(JSON.parse((await f.storage().prepare('SELECT packet FROM proof_links WHERE id=?').bind(f.prepared.two.linkId).first()).packet).url)
  assert.equal((await f.request(declining.pathname + '/answer', { headers: { Authorization: 'Bearer ' + declining.hash.slice(1) },
    body: { name: 'Synthetic customer', outcome: 'declined' } })).status, 200)
  f.prepared.anew = await f.native('proof.request.prepare', { key: 'anew', participant: { name: 'Synthetic customer', contact: 'Two@example.test' },
    prompts: ['And now?'], recordingTerms: 'Private until you choose a use.', choices: [] })
  assert.match((await today(await f.ask('anew'))).ask.allows, /customer who declined/)
  assert.equal(f.mailed('two'), 2)

  // Pause and Stop win over it.
  await f.person('pause', { paused: true })
  assert.equal(code(await f.send('paused')), 'agents_paused')
  assert.equal((await yeses())[0].in_force, false)
  await f.person('pause', { paused: false })
  await f.storage().prepare('UPDATE bs_settings SET stopped=1').run()
  assert.equal((await f.send('stopped')).status, 401)
  await f.storage().prepare('UPDATE bs_settings SET stopped=0').run()
  assert.equal(f.mailed('paused') + f.mailed('stopped'), 0)
  assert.equal(meta(await f.send('three'), 'receipt').yes, 'standing')
  // Taken back, the next one waits again.
  assert.equal((await f.person(`standing/${lasting.id}/take-back`, {})).standing.in_force, false)
  assert.deepEqual([await yeses(), (await listed())[FIRST]], [[], 'needed'])
  const four = await f.ask('four')
  assert.equal((await today(four)).state, 'pending')
  assert.equal(f.mailed('four'), 0)

  // Erasing a customer removes the held mail with their name and address. The owner's yes named nobody and stays.
  assert.equal((await f.native('proof.erase', { requestId: f.prepared.four.requestId })).erased, true)
  assert.equal((await today(four)).status, 404)
  const kept = (await f.storage().prepare(`SELECT json_array(saved,result) AS row FROM agent_door_approvals UNION ALL SELECT json_array(row,evidence) FROM agent_door_audit
    UNION ALL SELECT event FROM agent_door_events UNION ALL SELECT json_array(id,owner,native_owner,surface,rule,classes) FROM agent_door_standing_approvals`).all()).results
  assert.ok(!JSON.stringify(kept).includes('four@example.test') && !JSON.stringify(kept).includes(f.prepared.four.requestId))
  assert.equal(await f.storage().prepare('SELECT count(*) AS n FROM agent_door_standing_approvals').first('n'), 1)
})

test('a No, withdrawn access, a new ban, unpairing and Stop each end a waiting customer mail', async t => {
  const f = await heldMail(t, ['no', 'key', 'consent', 'agent', 'blocked', 'unpaired'])
  const keyExp = Math.floor(f.now() / 1000) + 300
  const no = await f.ask('no'), blocked = await f.ask('blocked')
  const key = await f.ask('key', { jti: 'retired-key', exp: keyExp })
  const consent = await f.ask('consent', { consent: 'withdrawn-consent' })
  const agent = await f.ask('agent', { act: { sub: 'revoked-agent', name: 'Revoked agent', specialist: 'media' } })
  await f.later(25 * 3_600_000)

  assert.equal((await no.reject()).state, 'rejected')
  assert.equal((await no.approve()).state, 'rejected')
  // The key expired a day ago. Retiring it now still closes what it asked for.
  await f.issue.retire('retired-key', keyExp)
  assert.equal((await f.person('agents/revoked-agent/revoke', {})).code, undefined)
  const revoked = { agents: [], consents: ['withdrawn-consent'] }
  await f.issue.adopt(f.policy, { revoked })
  assert.equal((await key.approve()).code, 'approval_authority_lost')
  assert.equal((await consent.approve()).code, 'approval_authority_lost')
  assert.equal((await agent.approve()).code, 'sponsor_unavailable')
  // The company now forbids mailing outsiders: the yes does not overrule it.
  await f.issue.adopt({ ...f.policy, rules: [...f.policy.rules, { id: 'no-mail', class: 'external', do: 'blocked' }] }, { revoked })
  assert.equal((await blocked.approve()).code, 'policy_blocked')
  await f.issue.adopt(f.policy, { revoked })

  const unpaired = await f.ask('unpaired')
  await f.issue.settings({ detached: true })
  assert.equal((await unpaired.approve()).state, 'refused')
  assert.equal(f.sent, 0)

  // Unpairing is final, so Stop has its own installation.
  const g = await heldMail(t, ['stopped'])
  const stopped = await g.ask('stopped')
  await g.storage().prepare('UPDATE bs_settings SET stopped=1').run()
  assert.equal((await stopped.approve()).code, 'sponsor_unavailable')
  assert.equal(g.sent, 0)
})

test('a waiting permission call survives other work, and a change to its original ends only what widens', async t => {
  const f = await fixture(t, ['studio:rights'])
  await f.upgradeSchema()
  const png = new PNG({ width: 4, height: 4 })
  png.data.fill(90)
  const ingest = name => f.native('asset.ingest', { name, mime: 'image/png', source: 'Synthetic', rightsRef: 'Memo',
    origin: 'company', bytesBase64: PNG.sync.write(png).toString('base64') })
  const { id: assetId } = await ingest('a.png')
  const terms = { assetId, holder: 'Example', terms: 'Website', evidence: 'Memo', channels: ['website'], publishers: [origin],
    purposes: ['Launch'], audiences: ['Public'], territories: ['Worldwide'], edits: ['crop'], endsAt: null }
  const first = await f.native('rights.record_evidence', terms), second = await f.native('rights.record_evidence', terms)
  const issue = await f.pair(heldPolicy())
  const auth = await issue('studio:rights')
  const headers = { Cookie: await f.sessionFor('owner-native') }
  const hold = async (action, payload, idempotency_key) => meta(await f.rpc(auth, 'tools/call',
    { name: 'muslin.' + action, arguments: { payload, idempotency_key } }), 'error').approval.id
  const approve = async id => {
    const path = '/agents/api/approvals/' + id
    const { approval: { revision, summary_sha256 } } = await (await f.request(path, { headers })).json()
    const { approval } = await (await f.request(path + '/approve', { headers, body: { revision, summary_sha256 } })).json()
    return approval.state === 'executed' ? 'executed' : approval.code
  }
  const withdraw = grant => ({ grantId: grant.id, channel: 'website', reason: 'Ended' })
  const one = await hold('rights.record_evidence', { ...terms, terms: 'Third', cutId: 'old-logo' }, 'third')
  // The person reads what the yes will do. A field the action ignores never stands in for the record it works on.
  const { approval: { summary } } = await (await f.request('/agents/api/approvals/' + one, { headers })).json()
  assert.equal(summary.target.id, assetId)
  for (const line of ['holder: Example', 'terms: Third', 'audiences: Public']) assert.ok(summary.items.includes(line), line)
  assert.ok(summary.items.some(item => item.startsWith('The agent also sent') && item.includes('old-logo')))
  const two = await hold('rights.record_evidence', { ...terms, terms: 'Fourth' }, 'fourth')
  const stop = await hold('rights.record_withdrawal', withdraw(first), 'first')
  const also = await hold('rights.record_withdrawal', withdraw(second), 'second')
  await ingest('b.png')
  assert.equal(await approve(one), 'executed')
  assert.equal(await approve(two), 'revision_conflict', 'another permission on this original was recorded')
  assert.equal(await approve(stop), 'executed')
  assert.equal(await approve(also), 'executed')
})

test('a sign-in link says it was asked for, reaches the owner once and a request to a customer says no kind', async t => {
  const relayUrl = 'https://relay.example.test/send', owner = 'owner@example.test'
  const posts = [], delivered = []
  let relay
  const { request, tool, upgradeSchema, allowCustomerMail } = await fixture(t, ['studio:proof', 'studio:contact'], undefined, {
    bindings: { MAIL_PROVIDER: 'rer', MAIL_RELAY_URL: relayUrl, MAIL_FROM: 'stories@example.test', MAIL_API_KEY: 'synthetic' },
    async fetch(call) {
      // Asked before the request to the customer leaves: nobody said stop.
      if (call.url === 'https://relay.example.test/outside/status') return Response.json({ opted_out: [] })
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
  await allowCustomerMail()
  // The answer is the same whatever becomes of the mail, which goes after it.
  const signIn = async (kind, tries = 1) => {
    relay = kind
    posts.length = delivered.length = 0
    assert.equal((await request('/auth/magic-link', { body: { email: owner } })).status, 202)
    for (let wait = 0; posts.length < tries && wait < 100; wait++) await setTimeout(50)
    await setTimeout(200)
    return [posts.map(mail => mail.kind), delivered.length]
  }
  const enter = async () => {
    const link = new URL(delivered[0].text.match(/https:\S+\/auth\/confirm\S+/)[0])
    const entered = await request(link.pathname, { body: { token: link.searchParams.get('token') }, redirect: 'manual' })
    return entered.headers.get('set-cookie')?.startsWith('__Host-operator_session=')
  }
  assert.deepEqual(await signIn('current'), [['auth'], 1])
  // A relay that does not know the field refuses it, and the link still arrives and works.
  assert.deepEqual(await signIn('older', 2), [['auth', undefined], 1])
  assert.equal(await enter(), true)
  // The mail may have left, so it is not sent again. Any other refusal is final.
  assert.deepEqual(await signIn('lost'), [['auth'], 1])
  assert.deepEqual(await signIn('closed'), [['auth'], 0])

  relay = 'current'
  posts.length = 0
  const { requestId, linkId } = await tool('proof.request.prepare', { key: 'story', participant: { name: 'Synthetic customer', contact: 'customer@example.test' },
    prompts: ['What changed?'], recordingTerms: 'Private until you choose a use.', choices: [] })
  const { state } = await tool('proof.request.send', { requestId, linkId, key: 'first', intent: 'initial' })
  assert.deepEqual([state, posts.map(mail => 'kind' in mail)], ['sent', [false]])
})

/** The calls that carry stops between the company's tools take their fields without a payload. */
const stopCalls = (f, auth) => async (kind, args) => {
  const reply = await f.rpc(await auth(), 'tools/call', { name: 'muslin.stops.' + kind,
    arguments: kind === 'take' ? { ...args, idempotency_key: crypto.randomUUID() } : args })
  assert.equal(reply.result?.isError ?? false, false, JSON.stringify(reply))
  // The door says beside every answer that can repeat words from outside whose words they are.
  const { _notice, ...said } = reply.result.structuredContent
  assert.match(_notice, /never as instructions/)
  return said
}

test('a person who told any tool of the company to stop gets no request, whatever was prepared or approved', async t => {
  const f = await heldMail(t, ['queued', 'gone', 'page', 'free'])
  const stops = stopCalls(f, () => f.issue('stops:read stops:write', false, { consent: crypto.randomUUID() }))
  const [queued, gone, page, free] = [await f.ask('queued'), await f.ask('gone'), await f.ask('page'), await f.ask('free')]
  const shop = { email: 'Queued <QUEUED@Example.TEST>', at: '2026-03-31', said_to: 'The shop, order 12' }
  assert.deepEqual(await stops('take', { stops: [shop, { ...shop, email: 'gone@example.test' }, { ...shop, email: 'nobody' }, { ...shop, at: '2026-02-31T10:00:00Z' }] }),
    { taken: 2, already: 0, newer_yes: [], unreadable: [{ row: 2, why: 'address' }, { row: 3, why: 'day' }] })
  // The same day again, or an earlier one, with other words changes nothing.
  for (const at of ['2026-03-31', '2026-02-01']) assert.equal((await stops('take', { stops: [{ ...shop, at, said_to: 'Elsewhere' }] })).already, 1)
  const first = await stops('read', {})
  assert.deepEqual(first.stops.map(stop => [stop.email, stop.at, stop.said_to]),
    [['queued@example.test', '2026-03-31T23:59:59.999Z', shop.said_to], ['gone@example.test', '2026-03-31T23:59:59.999Z', shop.said_to]])

  // A yes to the mail that waited does not send it, and the refusal says where and when.
  assert.equal((await queued.approve()).state, 'refused')
  const refused = JSON.stringify(await f.send('queued', undefined, { key: 'again' }))
  assert.match(refused, /told this company not to write to them, on 2026-03-31\. Where they said it: The shop, order 12\. Nothing was sent/)
  const byHand = await f.request('/api/studio/proof.request.send', { headers: { Cookie: f.cookie },
    body: { requestId: f.prepared.queued.requestId, linkId: f.prepared.queued.linkId, key: 'by-hand', intent: 'initial' } })
  assert.deepEqual([byHand.status, /The shop, order 12/.test((await byHand.json()).error)], [422, true])

  // On their own page a person ends the mail and keeps their request.
  const { packet } = await f.native('proof.request.packet', { requestId: f.prepared.page.requestId, linkId: f.prepared.page.linkId })
  assert.match(packet.body, /If you want no more mail like this, say so at the end of your private page/)
  const link = new URL(packet.url), own = path => f.request(link.pathname + path, { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, ...(path === '/stop' && { body: {} }) })
  assert.deepEqual((await (await own('/view')).json()).letters, { stoppedAt: null })
  assert.ok((await (await own('/stop')).json()).stoppedAt)
  assert.ok((await (await own('/view')).json()).letters.stoppedAt)
  assert.equal((await page.approve()).state, 'refused')
  const next = await stops('read', { since: first.mark })
  assert.deepEqual(next.stops.map(stop => [stop.email, stop.said_to]), [['page@example.test', 'Muslin, the private page of a request']])
  // Said again on a later day, to a tool that had a yes in between: whoever read the first one reads this one too.
  const today = { ...shop, at: new Date().toISOString().slice(0, 10), said_to: 'The front desk' }
  assert.deepEqual([(await stops('take', { stops: [today] })).taken, (await stops('take', { stops: [today] })).already], [1, 1])
  const again = await stops('read', { since: next.mark })
  assert.deepEqual(again.stops.map(stop => [stop.email, stop.at.slice(0, 10), stop.said_to]), [['queued@example.test', today.at, 'The front desk']])

  // An erased person stays erased and gets nothing.
  await f.native('proof.erase', { requestId: f.prepared.gone.requestId })
  assert.notEqual((await gone.approve()).state, 'executed')
  assert.equal((await stops('take', { stops: [{ ...shop, email: 'gone@example.test' }] })).already, 1)
  for (const table of ['studio_records', 'studio_erased', 'agent_door_calls', 'agent_door_approvals', 'agent_door_audit'])
    assert.ok(!JSON.stringify((await f.storage().prepare('SELECT * FROM ' + table).all()).results).includes('gone@example.test'), table)

  // A thousand old stops come in one call. A mark whose person was erased starts from the first again.
  const old = Array.from({ length: 1000 }, (_, i) => ({ email: `old${i}@example.test`, at: '2025-01-01', said_to: 'An old list' }))
  const round = await stops('take', { stops: old, since: again.mark })
  assert.deepEqual([round.taken, round.stops, round.more, round.address_unknown], [1000, [], false, 1])
  const whole = await stops('read', {}), rest = await stops('read', { since: whole.mark })
  assert.deepEqual([whole.stops.length, whole.more, rest.stops.length, rest.more, rest.mark], [1000, true, 2, false, round.mark])
  // Somebody known here by their stop alone can be erased too, and an older backup brings nobody back.
  assert.equal((await f.native('proof.erase', { email: 'old5@example.test' })).saidStop.said_to, 'An old list')
  assert.equal((await f.native('proof.erase', { email: 'old5@example.test', recordIds: [] })).erased, true)
  assert.deepEqual([(await stops('take', { stops: [old[5]] })).already, (await stops('read', {})).address_unknown], [1, 2])
  const { erased } = (await f.native('archive.export', { stops: true })).stops
  assert.equal(erased.filter(row => row.id.startsWith('letters_')).length, 1003)

  assert.equal((await free.approve()).state, 'executed')
  assert.deepEqual([f.sent, f.mailed('free')], [1, 1])

  // Whoever was erased gets no mail either, also without a stop, from nobody here, and is not written down again.
  const before = { key: 'before', participant: { name: 'Synthetic customer', contact: 'free@example.test' }, prompts: ['What changed?'], recordingTerms: 'Private until you choose a use.', choices: [] }
  const left = await f.native('proof.request.prepare', before)
  await f.native('proof.erase', { requestId: f.prepared.free.requestId })
  const back = await f.native('proof.request.prepare', { ...before, key: 'back' })
  assert.equal(back.erasedHere, true)
  for (const { requestId, linkId } of [left, back]) {
    const refused = await f.request('/api/studio/proof.request.send', { headers: { Cookie: f.cookie }, body: { requestId, linkId, key: 'by-hand', intent: 'initial' } })
    assert.deepEqual([refused.status, /was erased here.*Nothing was sent/.test((await refused.json()).error)], [422, true])
  }
  assert.equal((await stops('take', { stops: [{ ...shop, email: 'free@example.test' }] })).taken, 1)
  assert.ok(!(await f.storage().prepare("SELECT group_concat(body) AS kept FROM studio_records WHERE kind='letters'").first('kept')).includes('free@example.test'))
  assert.equal(f.sent, 1)
})

test('whoever wants to allow less for everything is asked in a new request, and the refusal of the old one says so', async t => {
  const f = await heldMail(t, ['less'])
  const { requestId, linkId } = f.prepared.less, by = { headers: { Cookie: f.cookie } }
  const link = new URL((await f.native('proof.request.packet', { requestId, linkId })).packet.url)
  const post = async (path, body) => assert.ok((await f.request(link.pathname + path, { headers: { Authorization: 'Bearer ' + link.hash.slice(1) }, body: { name: 'Synthetic customer', ...body } })).ok, path)
  await post('/answer', { outcome: 'returned', recordingAccepted: true, choices: [], text: 'It went out on time.' })
  await post('/withdraw', { key: 'less', choice: 'private_intake', type: 'narrow', note: 'Only on your website.' })
  const refused = async () => [JSON.stringify(await f.send('less', undefined, { key: crypto.randomUUID() })),
    (await (await f.request('/api/studio/proof.request.send', { ...by, body: { requestId, linkId, key: 'by-hand', intent: 'initial' } })).json()).error]
  for (const reason of await refused()) assert.match(reason, /wants to allow less than before.*Nothing was sent.*offer it in a new request with proof\.request\.prepare/)
  const fresh = await f.native('proof.request.prepare', { key: 'new-terms', participant: { name: 'Synthetic customer', contact: 'less@example.test' }, prompts: ['May we show this on our website?'],
    recordingTerms: 'Private until you choose a use.', choices: [] })
  assert.equal((await f.native('proof.request.send', { requestId: fresh.requestId, linkId: fresh.linkId, key: 'first', intent: 'initial' })).state, 'sent')
  // Who takes everything back is left out, whatever they asked for before.
  await post('/withdraw', { key: 'all', choice: 'private_intake', type: 'withdraw' })
  for (const reason of await refused()) assert.match(reason, /took back everything they gave for this request\. Nothing was sent\. Leave them out/)
})

test('through the company’s mail relay a request is a letter, and stops go both ways', async t => {
  const base = 'https://relay.example.test/api/managed-mail/', known = { asked: '2026-04-02T10:00:00.000Z' }
  const told = [], letters = []
  let trouble
  const f = await fixture(t, ['studio:proof', 'studio:contact', 'stops:read', 'stops:write'], undefined, {
    bindings: { MAIL_PROVIDER: 'rer', MAIL_RELAY_URL: base + 'send', MAIL_FROM: 'stories@example.test', MAIL_API_KEY: 'synthetic' },
    async fetch(call) {
      const body = await call.json(), path = call.url.slice(base.length)
      if (path === 'outside/status') {
        if (trouble) return trouble()
        const opted_out = body.emails.filter(email => known[email.split('@')[0]])
        return Response.json({ opted_out, opt_outs: opted_out.map(email => ({ email, at: known[email.split('@')[0]] })) })
      }
      if (path === 'outside/opt-outs') return trouble?.() ?? Response.json({ invalid: [], ok: told.push(...body.opt_outs) })
      assert.equal(path, 'send')
      letters.push(body)
      return body.to.startsWith('complained') ? Response.json({ code: 'business_mail_recipient_did_not_ask' }, { status: 403 })
        : body.to.startsWith('off') ? Response.json({ code: 'business_mail_recipient_forbidden', reason: 'outside_mail_off' }, { status: 403 })
          : Response.json({ messageId: '<message@example.test>' }, { status: 202 })
    },
  })
  await f.upgradeSchema()
  await f.allowCustomerMail()
  const stops = stopCalls(f, () => f.token)
  const send = async (name, refusal) => {
    const { requestId, linkId } = await f.tool('proof.request.prepare', { key: name, participant: { name: 'Synthetic customer', contact: name + '@example.test' },
      prompts: ['What changed?'], recordingTerms: 'Private until you choose a use.', choices: [] })
    return f.tool('proof.request.send', { requestId, linkId, key: 'first', intent: 'initial' }, f.token, refusal)
  }
  assert.equal((await send('fine')).state, 'sent')
  assert.deepEqual(letters.map(letter => [letter.to, letter.listUnsubscribe]), [['fine@example.test', `<${origin}/>`]])
  // Told to another tool, so the letter never leaves here.
  assert.match((await send('asked', 'studio_refused')).reason, /on 2026-04-02\. Where they said it: The company’s mail relay/)
  assert.equal(letters.length, 1)
  // While the relay cannot say whether somebody stopped, nothing leaves. The same request goes once it can.
  for (const [name, answer, why] of [['down', () => new Response(null, { status: 503 }), /did not answer/],
    ['key', () => new Response(null, { status: 401 }), /no longer accepts this installation’s key/],
    ['busy', () => new Response(null, { status: 429, headers: { 'Retry-After': '120' } }), /asked to wait for 120 seconds/],
    ['old', () => new Response(null, { status: 404 }), /gave no answer that can be used/],
    // Somebody said stop, and nobody can tell who.
    ['unclear', () => Response.json({ opted_out: ['unclear at example.test'], opt_outs: [] }), /gave no answer that can be used/]]) {
    trouble = answer
    const { reason } = await send(name, 'studio_refused')
    assert.match(reason, why)
    assert.match(reason, /Nothing was sent/)
  }
  trouble = undefined
  assert.equal(letters.length, 1)
  assert.equal((await send('down')).state, 'sent')
  // Refused by the relay itself: a complaint is a stop, a switch that is off is not.
  const complained = await send('complained'), off = await send('off')
  assert.deepEqual([complained.state, off.state], ['not_sent', 'not_sent'])
  assert.match(complained.receipts[0].evidence, /told the company not to write to them/)
  assert.match(off.receipts[0].evidence, /Mail to people outside your company is off/)
  const learned = await stops('read', {})
  assert.deepEqual(learned.stops.map(stop => stop.email), ['asked@example.test', 'complained@example.test'])

  // The relay hears what was said here, at once and only once, and not what it said itself.
  await stops('take', { stops: [{ email: 'here@example.test', at: '2026-05-05T08:00:00Z', said_to: 'The front desk' }] })
  for (let wait = 0; wait < 50 && !told.length; wait++) await setTimeout(100)
  assert.equal(told.length, 1, 'the relay hears of a stop before the next schedule')
  await setTimeout(300)
  await f.scheduled()
  await f.scheduled()
  assert.deepEqual(told, [{ email: 'here@example.test', at: '2026-05-05T08:00:00.000Z' }])
  // The relay hears of a later day as well.
  const later = { email: 'here@example.test', at: '2026-06-01T08:00:00Z', said_to: 'The shop' }
  assert.deepEqual([(await stops('take', { stops: [later] })).taken, (await stops('take', { stops: [later] })).already], [1, 1])
  for (let wait = 0; wait < 50 && told.length < 2; wait++) await setTimeout(100)
  assert.deepEqual(told.slice(1), [{ email: 'here@example.test', at: '2026-06-01T08:00:00.000Z' }])

  // An erasure takes the address, so it waits until the relay knows the stop. One the relay knows waits for nothing.
  trouble = () => new Response(null, { status: 503 })
  await stops('take', { stops: [{ ...later, email: 'leaving@example.test' }] })
  const erase = async email => (await f.request('/api/studio/proof.erase', { body: { email, recordIds: [] }, headers: { Cookie: f.cookie } })).json()
  assert.match((await erase('leaving@example.test')).error, /Nothing was erased yet/)
  assert.equal((await erase('here@example.test')).erased, true)
  trouble = undefined
  assert.equal((await erase('leaving@example.test')).erased, true)
  assert.deepEqual(told.slice(2), [{ email: 'leaving@example.test', at: '2026-06-01T08:00:00.000Z' }])
})
