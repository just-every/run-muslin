import assert from 'node:assert/strict'
import test from 'node:test'
import { whatItDid } from '../src/studio/agent/did.ts'
import { NAME, stops, studio, use } from './ending-studio.mjs'
import { fixture, swatch } from './studio-worker.mjs'

// Run after pnpm run build. What the one read of “What may we show, what is new, and what must come down?” may never leave out.
const none = { MAIL_PROVIDER: 'none' }, scope = channel => ({ ...use, channel, edits: ['verbatim', 'technical'], attribution: NAME })
const authority = (holder = NAME) => ({ holder, capacity: 'Wrote it', evidence: 'Mail 9' })
const allowed = (sourceId, channel, endsAt = null) => ({ sourceId, version: 1, action: 'publication', decision: 'allowed', authority: 'Mail 4', terms: 'Use it on ' + channel, recordedAt: '2026-01-02T00:00:00.000Z',
  reference: 'Mail 4', subject: 'text', scope: { publisher: 'Tidewater', channel, purpose: 'Launch', audience: 'Public', territory: 'Worldwide', edits: ['verbatim'], attribution: 'Dana', disclosure: '', startsAt: null, endsAt } })
const live = destination => ({ uses: [{ id: 'u' + destination.length, destination, observedState: 'live' }] })
const person = (sourceId, destination, permissions = [allowed('m1', 'website')]) =>
  ({ sourceId, text: 'It paid for itself.', contributor: { name: sourceId, email: sourceId + '@customer.example' }, ...live(destination), permissions })
const moveIn = (f, items, product = 'senja') => f.native('import.apply', { product, sourceSet: 'wall', asOf: new Date().toISOString(), items })
/** Words that somebody wrote down from a mail, and what is recorded about them. */
async function letter(f, requestId, key) {
  const { sourceId } = await f.native('proof.source.attach', { requestId, key, kind: 'business_evidence', text: 'Works well for us.', speaker: NAME, sourceRef: 'Mail 9', custodian: 'Owner', capturedAt: new Date().toISOString(), identityEvidence: 'Known address' })
  let version = 0
  return (outcome, holder, channel = 'website') => f.native('rights.record_evidence', { requestId, subject: { kind: 'source', id: sourceId }, key: key + version, expectedVersion: version++, outcome, authority: authority(holder), language: 'As I wrote.', scope: scope(channel) })
}
const asked = (f, key) => f.tool('proof.request.prepare', { key, participant: { name: NAME, contact: key + '@customer.example' }, prompts: ['How was it?'], recordingTerms: 'Private until you choose a use.', choices: [] })
const overview = f => f.native('placement.find', { overview: true })

test('a place from before the move comes down when that person says no here, and is unclear when a yes for it is over', async t => {
  const f = await studio(t, none)
  await moveIn(f, [person('dana', 'Old shop wall'), person('less', 'Old leaflet'), person('mail', 'Old poster'), person('stays', 'Old home page'),
    person('two', 'Old ad', [allowed('m1', 'website'), allowed('m2', 'paid', '2026-03-01T00:00:00.000Z')])])
  const shown = async () => (await overview(f)).shown.map(({ place }) => place).sort()
  assert.deepEqual(await shown(), ['Old home page', 'Old leaflet', 'Old poster', 'Old shop wall'])
  const dana = await f.customer('dana', { website: null }), less = await f.customer('less', { website: null }), { requestId } = await asked(f, 'mail')
  await dana.withdraw('private_intake')
  await less.page('withdraw', { key: 'less', choice: 'private_intake', type: 'narrow', note: 'Only my first name.' })
  await (await letter(f, requestId, 'mail'))('declined')

  const told = await overview(f)
  assert.deepEqual(await shown(), ['Old home page'])
  assert.deepEqual(told.mustComeDown.map(({ place, why, since }) => [place, why, since]).sort(), [['Old poster', 'they said no', told.asOf.slice(0, 10)], ['Old shop wall', 'they said no', told.asOf.slice(0, 10)]])
  assert.deepEqual(told.unclear.map(({ place, why }) => [place, why]).sort(), [['Old ad', 'one of their old yeses is over, and it can be the one for this place'], ['Old leaflet', 'they asked here to allow less']])
  assert.deepEqual(told.unclear.find(({ place }) => place === 'Old ad').oldPermission.map(({ use, overSince }) => [use, overSince]).sort(), [['paid', '28 February 2026 (UTC)'], ['website', undefined]])
  assert.deepEqual(told.endsSoon, [])
  // What the customer took back names the old place as well, and does not say that nothing shows it.
  const { openWithdrawals } = await f.tool('placement.find', {})
  assert.deepEqual(openWithdrawals.map(({ requestId, movedIn }) => [requestId, movedIn.places]).sort(), [[dana.requestId, ['Old shop wall']], [less.requestId, ['Old leaflet']]].sort())
})

test('a mail about what a customer took back names the places from before the move', async t => {
  const f = await studio(t)
  await moveIn(f, [person('dana', 'Old shop wall')])
  await (await f.customer('dana', { website: null })).withdraw('private_intake')
  const { text } = await f.settled(1)
  assert.match(text, /From before you moved to Muslin[^\n]+\n- Old shop wall/)
  assert.doesNotMatch(text, /Nothing recorded in Muslin shows it/)
})

test('each use is told with everything that limits it, and a longer yes for other words is not one for these', async t => {
  const f = await studio(t, none), { assetId } = await swatch(f.tool)
  const wide = await f.tool('rights.record_evidence', { assetId, holder: 'Example Investors', terms: 'All channels', evidence: 'Fixture terms', channels: ['*'], publishers: ['Tidewater'],
    purposes: ['Round'], audiences: ['Investors under NDA'], territories: ['Worldwide'], edits: ['crop'] })
  await f.tool('rights.record_withdrawal', { grantId: wide.id, channel: 'website', reason: 'They ended the website' })
  await f.answered('sales', [{ id: 'internal', language: 'Show it to your sales team, after I saw it.', scope: { ...use, channel: 'website', audience: 'Our sales team', edits: ['verbatim', 'exact_confirmation'], attribution: NAME } }])
  const dana = await f.customer('dana', { website: stops(5) })
  await dana.mailed('website')
  const { mayShow } = await overview(f), uses = whose => mayShow.find(whose).uses
  assert.deepEqual(uses(row => row.grantId === wide.id).map(({ use, except, audience }) => [use, except, audience]), [['*', ['website'], 'Investors under NDA']])
  assert.deepEqual(uses(row => row.uses[0].audience === 'Our sales team').map(({ use, onlyAfterTheySawIt }) => [use, onlyAfterTheySawIt]), [['website', true]])
  assert.deepEqual(uses(row => row.requestId === dana.requestId).map(({ allowedForLonger }) => allowedForLonger), [undefined, undefined])
})

test('the read stays open while an erasure waits for a copy outside, and names every no since the day', async t => {
  const f = await studio(t, none), gone = await f.customer('gone', { organic: null }), omar = await f.customer('omar', { website: null, organic: null }), { requestId: third } = await asked(f, 'third')
  await f.post(await gone.make('organic'))
  assert.equal((await f.native('proof.erase', { requestId: gone.requestId })).erased, false)
  await f.share(await omar.make('organic'))
  await omar.page('withdraw', { key: 'less', choice: 'organic', type: 'narrow', note: 'Only this month.' })
  await (await letter(f, omar.requestId, 'omar-mail'))('declined')
  await (await letter(f, third, 'third'))('declined')
  const all = await f.authorize('friday', 'studio:read studio:evidence:status studio:evidence:response studio:evidence:source'), told = await f.tool('placement.find', { overview: true }, all)
  assert.deepEqual(told.mustComeDown.map(({ place, what, now }) => [place, what, now]).sort(), [['Bluesky', 'A version made from it', 'still up as far as Muslin knows'],
    ['Customer page', 'Page “Customer contribution”', 'Muslin closed it. Its code is still on the page']])
  // A link that Muslin closed is not up any more, though its code still has to go.
  assert.equal(told.new.takenBack.find(({ use }) => use === 'organic').stillUp, 0)
  assert.deepEqual(told.new.takenBack.map(row => [row.requestId, row.use, row.asked ? 'less' : row.how]).sort(),
    [[omar.requestId, 'organic', 'less'], [omar.requestId, 'website', 'by mail or in a call'], [third, 'website', 'by mail or in a call']].sort())
  assert.deepEqual(told.allowNothing.map(row => [row.requestId, row.said]).sort(), [[omar.requestId, 'words, and allows no use today'], [third, 'no, by mail or in a call']].sort())
  // Whether the owner has been told stands in this answer as in every other.
  assert.equal(told.openWithdrawals[0].ownerMail.state, 'not_sent')
})

test('an agent that may not read evidence gets no terms of an old permission', async t => {
  const f = await studio(t, none)
  await moveIn(f, [{ sourceId: 'banner', title: 'Spring banner', ...live('Shop window'), permissions: [{ sourceId: 'mail', version: 1, action: 'publication', decision: 'allowed', authority: 'Jo Example', terms: 'Jo Example, 12 Mill Lane: 400 euro' }] }], 'canva')
  const { unclear: [place] } = await f.tool('placement.find', { overview: true }, await f.authorize('library', 'studio:read'))
  assert.deepEqual([place.place, place.oldPermission, place.oldPermissionNeeds], ['Shop window', undefined, 'studio:evidence:source'])
  assert.match((await overview(f)).unclear[0].oldPermission[0].terms, /400 euro/)
})

test('what the customer takes back reaches their yes to a picture, and what a photographer says is nobody else’s answer', async t => {
  const f = await studio(t, none), ends = []
  for (const [key, holder, choice] of [['use', NAME, 'website'], ['all', NAME, 'private_intake'], ['spelled', 'dana okafor, Example Bakery', 'private_intake'], ['other', 'Bo Painter', 'private_intake']]) {
    const dana = await f.customer(key, { website: null, organic: null }), subject = { kind: 'supporting', id: 'portrait' }
    await f.native('rights.record_evidence', { requestId: dana.requestId, subject, key: 'portrait', expectedVersion: 0, outcome: 'granted', authority: authority(holder), language: 'Use the portrait too.', scope: scope('website') })
    const eligible = async () => (await f.native('rights.check', { requestId: dana.requestId, use: { ...use, channel: 'website' }, subjects: [subject] })).eligible
    const before = await eligible()
    await dana.withdraw(choice)
    ends.push([key, before, await eligible()])
  }
  assert.deepEqual(ends, [['use', true, false], ['all', true, false], ['spelled', true, false], ['other', true, true]])

  const answer = async requestId => (await f.tool('proof.request.status', { requestId })).writtenAnswer, { requestId } = await asked(f, 'words'), record = await letter(f, requestId, 'words')
  const theirs = await record('granted', 'Bo Painter')
  assert.match(theirs.next, /This opens nothing\. Only Dana Okafor can say yes to their own words[\s\S]+subject kind supporting/)
  assert.equal(whatItDid('rights.record_evidence', theirs), 'This is written down and opens nothing. Only the customer can say yes to their own words.')
  assert.equal(await answer(requestId), undefined)
  await record('declined')
  assert.equal(await answer(requestId), 'no')
})

test('a yes that a colleague wrote down and nobody read is named after they left', async t => {
  const f = await fixture(t, ['studio:proof', 'studio:evidence:status', 'studio:evidence:response'])
  await f.upgradeSchema()
  await f.storage().prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('bram','bram@example.test','Bram','admin','active',2)").run()
  const cookie = await f.sessionFor('bram'), bram = { native: async (action, body) => (await f.request('/api/studio/' + action, { headers: { Cookie: cookie }, body })).json() }
  const { requestId } = await asked({ tool: bram.native }, 'mail')
  await (await letter(bram, requestId, 'mail'))('granted')
  // As an agent writes it down: no person has read it.
  await f.storage().prepare('DELETE FROM proof_grant_confirmations').run()
  await f.request('/auth/operator/status', { headers: { Cookie: f.cookie }, body: { operatorId: 'bram', status: 'inactive' } })
  const { waitsForOwner, mayShow } = await f.tool('placement.find', { overview: true })
  assert.deepEqual([waitsForOwner.map(row => row.requestId), mayShow], [[requestId], []])
  assert.match(waitsForOwner[0].next, /nobody can confirm it[\s\S]+Ask this person again/)
})

test('the page after a yes says when a link already on a page shows another version', () => {
  assert.match(whatItDid('placement.publish', { kind: 'managed', previousCutId: 'a' }), /shows the new version from now on/)
  assert.match(whatItDid('placement.publish', { kind: 'managed' }), /once somebody puts it on a page/)
  assert.match(whatItDid('rights.record_evidence', { evidence: { outcome: 'declined' } }), /This no is written down and counts/)
})
