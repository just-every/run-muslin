import assert from 'node:assert/strict'
import test from 'node:test'
import { NAME, said, shot, stops, studio, use } from './ending-studio.mjs'
import { origin, swatch } from './studio-worker.mjs'

// Run after pnpm run build. Which ends the owner and their agent hear of, when many come together or something changes in between.
const own = { purposes: ['Launch'], audiences: ['Public'], territories: ['Worldwide'], publishers: [origin], edits: ['crop', 'text'], holder: 'Example', terms: 'Website', evidence: 'Fixture terms' }

test('sixty customers whose uses end together cost no more statements than one, and their mails leave a few at a time', async t => {
  const f = await studio(t), end = stops(20), customers = []
  for (let i = 0; i < 60; i++) customers.push(await f.customer('customer-' + i, { website: end }))
  const look = async () => ({
    studio: await f.spent(() => f.native('studio', {})), find: await f.spent(() => f.tool('placement.find', {})),
    status: await f.spent(() => f.tool('proof.request.status', { requestId: customers[0].requestId })), schedule: await f.spent(() => f.scheduled()),
  })
  // What a look costs grows with every original kept. The ends add the same few statements for sixty as for one.
  const calm = await look(), adds = async (some, what) => {
    const now = await look()
    for (const call of Object.keys(calm)) assert.ok(now[call] < calm[call] + some && now[call] < 1000, `${what} ${call}: ${calm[call]} then ${now[call]}`)
  }
  await f.on(10)
  await adds(50, 'soon')
  await f.settled(5)
  // Each of the others has its turn, once.
  for (let i = 0; i < 12; i++) await f.scheduled()
  await f.settled(60)
  assert.ok((await f.notices()).every(({ state, attempts }) => state === 'sent' && attempts === 1))
  assert.equal((await f.daily()).length, 60)
  await f.on(40)
  await adds(20, 'over')
  assert.equal(await f.daily(), undefined)
})

test('a use taken back while other mails leave is not told of as one that ends', async t => {
  const f = await studio(t), end = stops(20)
  await f.customer('first', { website: end })
  const second = await f.customer('second', { website: end })
  await f.on(10)
  f.provider.before = () => {
    f.provider.before = null
    return second.withdraw('website')
  }
  await f.scheduled()
  await f.settled(2)
  await f.scheduled()
  await f.settled(2)
  assert.deepEqual(f.mail.map(({ subject }) => subject.replace(/ends on.+/, 'ends')).sort(), ['Dana Okafor withdrew their permission', 'Dana Okafor: permission for your website ends'])
})

test('a customer erased while a run notes and mails the ends is not told of, and no note of them stays', async t => {
  const f = await studio(t)
  await f.customer('first', { website: stops(18) })
  const second = await f.customer('second', { website: stops(19) }), third = await f.customer('third', { website: stops(20) })
  await f.customer('last', { website: null })
  await f.on(10)
  const erase = (when, { requestId }) => f.provider[when] = async () => {
    f.provider[when] = null
    assert.equal((await f.native('proof.erase', { requestId })).erased, true)
  }
  erase('noting', second)
  erase('before', third)
  await f.scheduled()
  await f.settled(1)
  await f.scheduled()
  await f.settled(1)
  assert.deepEqual((await f.notices()).map(({ state }) => state), ['sent'])
})

test('an imported no that changes while other mails leave holds back the mail about a yes it ends', async t => {
  const f = await studio(t)
  await f.customer('first', { website: stops(19) })
  const second = await f.customer('second', { website: null })
  await second.mailed('organic', stops(20))
  const imported = (version, decision) => f.native('import.apply', { product: 'senja', sourceSet: 'wall', asOf: '2026-12-01T00:00:00Z',
    items: [{ sourceId: 'old', text: 'Older words.', contributor: { name: NAME, email: 'second@customer.example' }, permissions: [{ sourceId: 'mail', version, action: 'publication', decision }] }] })
  await imported(1, 'allowed')
  await f.on(10)
  f.provider.before = async () => {
    f.provider.before = null
    assert.equal((await imported(2, 'declined')).receipts[0].status, 'applied')
  }
  await f.scheduled()
  await f.settled(1)
  await f.scheduled()
  await f.settled(1)
})

test('a use allowed for longer since is told of while a copy still ends on the earlier day', async t => {
  const f = await studio(t), end = stops(20), later = stops(200)
  const dana = await f.customer('dana', { website: end }), link = await f.share(await dana.make('website'))
  await dana.letter('website', later)
  await f.on(10)
  await f.scheduled()
  const { subject, text } = await f.settled(1)
  assert.match(subject, new RegExp('ends on ' + said(end)))
  assert.match(text, new RegExp(`What else they allow\\n- your website: last day ${said(later)}[\\s\\S]+need not ask again[\\s\\S]+new version under the newer one`))
  assert.doesNotMatch(text, /Collect a story/)
  const [use] = await f.daily()
  assert.deepEqual([use.allowedForLonger, use.left.map(copy => copy.placementId)], [true, [link.id]])
  assert.match(use.toGoOn, /do not ask again[\s\S]+a copy anywhere else still has to be taken down/)
  // The new version stands under the newer yes at once, and nothing ends any more.
  await f.tool('placement.publish', { placementId: link.id, expectedRevision: 1, cutId: (await dana.make('website')).id })
  assert.equal(await f.daily(), undefined)
  await f.on(30)
  assert.equal(await f.status(link.url), 200)
})

test('a longer yes to other words of the same person does not stand in for the one that ends', async t => {
  const f = await studio(t), end = stops(20)
  const dana = await f.customer('dana', { website: end }), link = await f.share(await dana.make('website'))
  await dana.mailed('website')
  // Nothing of Omar's is up, and their other words end on the same day.
  const omar = await f.customer('omar', { website: end }), card = await omar.mailed('website', end)
  const other = await f.share(await f.tool('variant.make', { assetId: card.id, ...use, channel: 'website', format: 'contribution' }))
  await f.on(10)
  await f.scheduled()
  await f.settled(3)
  for (const { text } of f.mail) {
    assert.match(text, /What else they allow\n- your website, for other words of theirs: (no end date|last day)[\s\S]+ask them before it ends/)
    assert.doesNotMatch(text, /need not ask again/)
  }
  const uses = await f.daily()
  assert.ok(uses.every(use => !use.allowedForLonger && use.stillAllowed[0].but === 'for other words of theirs'))
  // Each copy stands under the words it shows.
  assert.deepEqual(uses.map(({ requestId, left }) => [requestId, left.map(copy => copy.placementId)]).sort((a, b) => b[1].length - a[1].length).map(String).sort(),
    [[dana.requestId, link.id], [omar.requestId, other.id], [omar.requestId, '']].map(String).sort())
})

test('a longer yes on other terms does not stand in for the one that ends', async t => {
  const f = await studio(t), end = stops(5), terms = { language: 'You may use this in ads.' }
  const scope = { ...use, channel: 'paid', edits: ['verbatim', 'technical'], attribution: NAME }
  const offers = { handoffs: { handoffs: ['Google Ads/Kim'] }, disclosure: { disclosure: 'Gift' }, attribution: { attribution: 'Dana O.' } }
  for (const [key, more] of Object.entries(offers)) await f.answered(key, [{ ...terms, id: 'until', scope: { ...scope, ...more, endsAt: end } }, { ...terms, id: 'always', scope }])
  // On the same terms it does, and nothing is up that ends.
  await f.answered('same', [{ ...terms, id: 'until', scope: { ...scope, ...offers.handoffs, endsAt: end } }, { ...terms, id: 'always', scope: { ...scope, ...offers.handoffs } }])
  await f.scheduled()
  await f.settled(3)
  const uses = await f.daily()
  assert.deepEqual(uses.map(use => [use.allowedForLonger, use.stillAllowed]), Object.keys(offers).map(() => [undefined, [{ channel: 'paid', but: 'on other terms', lastDay: 'no end date' }]]))
  assert.ok(f.mail.every(({ text }) => /- paid ads, on other terms: no end date[\s\S]+ask them before it ends/.test(text)))
})

test('a last day that moves after the mail left is told of once more', async t => {
  const f = await studio(t), end = stops(20), earlier = stops(14)
  const dana = await f.customer('dana', { website: end })
  await f.on(10)
  await f.scheduled()
  assert.match((await f.settled(1)).subject, new RegExp('ends on ' + said(end)))
  await dana.letter('website', earlier)
  const [{ endsAt, ownerMail }] = await f.daily()
  assert.deepEqual([endsAt, ownerMail.state], [earlier, 'not_sent'])
  assert.match(ownerMail.why, /named another one/)
  const tab = await f.open({ width: 1280, height: 900 }, origin + '/app?view=all'), card = tab.locator('#ending .card')
  await card.first().waitFor()
  await shot(tab, 'ending-moved')
  await tab.setViewportSize({ width: 390, height: 844 })
  await shot(tab, 'ending-moved-phone')
  const read = await card.innerText()
  assert.ok(read.includes(ownerMail.why) && !read.includes('has not been written to'), read)
  await f.scheduled()
  assert.match((await f.settled(2)).subject, new RegExp('ends on ' + said(earlier)))
  assert.equal((await f.daily())[0].ownerMail.state, 'sent')
  await f.scheduled()
  await f.settled(2)
})

test('a permission for everything is told of in words, by the name of who gave it', async t => {
  const f = await studio(t), end = stops(5)
  const { original } = await swatch(f.tool, { endsAt: end, holder: 'Tidewater / Media dept.', channels: ['*'], territories: ['*'] })
  await f.share(original)
  await f.scheduled()
  const { subject, text } = await f.settled(1)
  assert.equal(subject, `Tidewater / Media dept.: permission for any use ends on ${said(end)} (UTC)`)
  assert.match(text, /^Tidewater \/ Media dept\. gave you a permission with an end date\.[\s\S]+Where: any use, anywhere\. What for: Launch\./)
  const tab = await f.open({ width: 1280, height: 900 }, origin + '/app?view=all'), section = tab.locator('#ending')
  await section.locator('.card').first().waitFor()
  assert.match(await section.innerText(), /^Tidewater \/ Media dept\.: permission for any use ends on/)
})

test('the studio says once that no mail is set up, above every use that ends', async t => {
  const f = await studio(t, { MAIL_PROVIDER: 'none' }), end = stops(5)
  const dana = await f.customer('dana', { organic: end, website: end })
  await f.customer('omar', { organic: end })
  await f.post(await dana.make('organic'))
  const read = async (viewport, name) => {
    const tab = await f.open(viewport, origin + '/app?view=all'), section = tab.locator('#ending')
    await section.locator('.card').first().waitFor()
    await shot(tab, name)
    return section.innerText()
  }
  const text = await read({ width: 1280, height: 900 }, 'ending-many')
  assert.deepEqual([text.match(/No mail is set up/g).length, text.match(/ends on/g).length], [1, 3])
  assert.ok(text.startsWith('No mail is set up'))
  await f.on(8)
  await read({ width: 390, height: 844 }, 'ending-many-phone')
})

test('a longer permission recorded since hides no copy that still ends, and a link renewed under it is told of on its own day', async t => {
  const f = await studio(t), first = stops(5), second = stops(40)
  const { original, assetId, grant } = await swatch(f.tool, { endsAt: first })
  const link = await f.share(original)
  const longer = await f.tool('rights.record_evidence', { ...own, assetId, channels: ['website'], endsAt: second })
  await f.scheduled()
  assert.match((await f.settled(1)).subject, new RegExp('ends on ' + said(first)))
  assert.deepEqual((await f.daily()).map(({ grantId, left }) => [grantId, left.length]), [[grant.id, 1]])
  // The next version holds until the later day, at the same address.
  const next = await f.tool('project.edit', { cutId: original.id, hook: 'Summer colours' })
  await f.tool('placement.publish', { placementId: link.id, expectedRevision: 1, cutId: next.id })
  assert.equal(await f.daily(), undefined)
  await f.on(30)
  await f.scheduled()
  const { subject, text } = await f.settled(2)
  assert.match(subject, new RegExp('ends on ' + said(second)))
  assert.match(text, /Muslin closes these by itself[\s\S]+Customer page/)
  assert.deepEqual((await f.daily()).map(({ grantId, left }) => [grantId, left[0].placementId]), [[longer.id, link.id]])
})
