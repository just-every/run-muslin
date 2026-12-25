import assert from 'node:assert/strict'
import test from 'node:test'
import { DAY, NAME, shot, said, stops, studio } from './ending-studio.mjs'
import { origin, swatch } from './studio-worker.mjs'

// Run after pnpm run build. Uses pass their last day in the emitted Worker, on a clock the journey moves. Only the mail provider is faked.

test('uses given for different times each close on their own day, and the owner hears of it once before', async t => {
  const f = await studio(t), first = stops(20), second = stops(60)
  const dana = await f.customer('dana', { organic: first, website: second, paid: null }, ['organic', 'website'])
  const card = await dana.make('organic'), post = await f.post(card)
  const link = await f.share(card, { destination: 'Link in the post', href: 'https://tidewater.com/planner' })
  const page = await f.share(await dana.make('website'))
  await dana.make('paid', 'studio_refused')
  await f.scheduled()
  await f.settled(0)
  assert.equal(await f.daily(), undefined)

  await f.on(8)
  await f.scheduled()
  const told = await f.settled(1)
  assert.deepEqual([told.to, told.subject], [['owner@example.test'], `${NAME}: permission for posts you do not pay for ends on ${said(first)} (UTC)`])
  assert.match(told.text, /Still up\. Somebody has to take these down when that day is over\n.+\n {2}Bluesky\. https:\/\/bsky\.app\/profile\/tidewater\/post\/abc\n {2}Looked after by Social desk\./)
  assert.match(told.text, new RegExp('Muslin closes these by itself[\\s\\S]+Link in the post[\\s\\S]+What else they allow\\n- your website: last day ' + said(second)))
  assert.doesNotMatch(told.text, /customer\.example|Customer page/)
  await f.scheduled()
  await f.settled(1)
  assert.deepEqual(await f.notices(), [{ state: 'sent', attempts: 1, reason: null }])
  const [soon] = await f.daily()
  assert.deepEqual([soon.requestId, soon.channel, soon.state, soon.endsAt, soon.ownerMail.state, soon.left.map(copy => copy.placementId).sort(), soon.stillAllowed],
    [dana.requestId, 'organic', 'ends_soon', first, 'sent', [post.id, link.id].sort(), [{ channel: 'website', lastDay: said(second) + ' (UTC)' }]])
  // An agent that may not read who allowed what is told of the copies and of no request.
  const [narrow] = (await f.tool('placement.find', {}, await f.authorize('library', 'studio:read'))).endingUses
  assert.deepEqual([narrow.requestId, narrow.left.length], [undefined, 2])

  // On the last day it still runs.
  await f.on((Date.parse(first) - Date.now()) / DAY - .01)
  assert.deepEqual([await f.status(link.url), await f.status(link.visitUrl)], [200, 302])
  assert.equal((await dana.page('view')).allowed.length, 2)

  // When that day is over it closes everywhere, and the other use goes on.
  await f.on(21.5)
  assert.deepEqual([await f.status(link.url), await f.status(link.visitUrl), await f.status(page.url)], [410, 410, 200])
  assert.equal((await f.tool('rights.check', { cutId: card.id })).allowed, false)
  await f.tool('placement.publish', { cutId: card.id, destination: 'Another page', controller: 'Web desk' }, undefined, 'studio_refused')
  await dana.make('organic', 'studio_refused')
  await dana.make('website')
  const view = await dana.page('view')
  assert.deepEqual([view.allowed, view.past.map(({ scope }) => scope.channel)], [['website'], ['organic']])
  assert.deepEqual(Object.fromEntries(view.places.map(({ where, state }) => [where, state])), { 'Customer page': 'shown', Bluesky: 'to_remove', 'Link in the post': 'closed' })
  const [over] = await f.daily()
  assert.deepEqual([over.state, over.left.find(copy => copy.placementId === post.id).status], ['ended', 'removal required'])
  assert.match(over.left.find(copy => copy.placementId === post.id).next, /Take it down with the tool that posted it, or ask Social desk/)
  await f.scheduled()
  await f.settled(1)
  // Once the outside copy is gone nobody is reminded any more.
  await f.tool('placement.reconcile', { placementId: post.id, custodianReceipt: 'Deleted' })
  assert.equal(await f.daily(), undefined)
})

test('a refused mail is tried again, an unclear one never, and a use given for a few days is told of at once', async t => {
  const f = await studio(t)
  f.provider.status = 429
  await f.customer('dana', { website: stops(3), organic: null })
  await new Promise(done => setTimeout(done, 300))
  const [{ state, attempts }] = await f.notices()
  assert.deepEqual([state, attempts], ['due', 1])
  await f.scheduled()
  assert.equal((await f.notices())[0].attempts, 1)
  f.provider.status = 503
  await f.on(.1)
  await f.scheduled()
  await f.settled(1)
  assert.match(f.mail[0].text, /Nothing recorded in Muslin shows it[\s\S]+What else they allow\n- posts you do not pay for: no end date/)
  assert.equal((await f.notices())[0].state, 'uncertain')
  f.provider.status = 200
  await f.on(1)
  await f.scheduled()
  await f.settled(1)
  const [use] = await f.daily()
  assert.deepEqual([use.ownerMail.state, use.left, use.stillAllowed], ['unknown', [], [{ channel: 'organic', lastDay: 'no end date' }]])
  // Without a copy outside there is nothing left to do once it is over.
  await f.on(5)
  assert.equal(await f.daily(), undefined)
})

test('a use taken back, allowed for longer or erased is told of no more', async t => {
  const f = await studio(t), end = stops(20)
  const dana = await f.customer('dana', { website: end, organic: end }), longer = await f.customer('longer', { website: end }), gone = await f.customer('gone', { website: end })
  await f.share(await dana.make('website'))
  await dana.withdraw('website')
  await f.settled(1)
  // They say yes for longer in a letter, and a person stands behind it.
  await longer.letter('website', stops(300))
  await f.on(10)
  await f.scheduled()
  // What is left of the first one, and the last one.
  await f.settled(3)
  assert.ok(f.mail.slice(1).every(({ subject }) => subject.includes('ends on ' + said(end))), JSON.stringify(f.mail.map(({ subject }) => subject)))
  assert.deepEqual((await f.daily()).map(({ requestId, channel }) => [requestId, channel]).sort(), [[dana.requestId, 'organic'], [gone.requestId, 'website']].sort())
  await dana.withdraw('private_intake')
  await f.settled(4)
  assert.deepEqual((await f.daily()).map(({ requestId }) => requestId), [gone.requestId])
  assert.equal((await f.notices()).length, 2)
  assert.equal((await f.native('proof.erase', { requestId: gone.requestId })).erased, true)
  assert.equal((await f.notices()).length, 1)
  assert.equal(await f.daily(), undefined)
  await f.scheduled()
  await f.settled(4)
})

test('a permission of the company\'s own with an end date is told of while something is up under it', async t => {
  const f = await studio(t), end = stops(10)
  const { grant, original, assetId } = await swatch(f.tool, { endsAt: end.slice(0, 10), handoffs: ['partner-desk/kim'] })
  const download = async () => (await f.request('/api/studio/download', { body: { cutId: original.id, destination: 'partner-desk', controller: 'kim' }, headers: { Cookie: f.session() } })).status
  await f.scheduled()
  await f.settled(0)
  await f.share(original)
  await f.scheduled()
  const { subject, text } = await f.settled(1)
  assert.equal(subject, `Example: permission for your website ends on ${said(end)} (UTC)`)
  assert.match(text, /Muslin closes these by itself[\s\S]+Customer page[\s\S]+write down the new permission/)
  const [use] = await f.daily()
  assert.deepEqual([use.requestId, use.grantId, use.assetId, use.left.length], [undefined, grant.id, assetId, 1])
  await f.scheduled()
  await f.settled(1)

  // A walkthrough and a downloaded copy end with it as a link does.
  const { id: sequenceId } = await f.tool('walkthrough.edit', { title: 'Demo', cta: 'More', href: '/more', cuts: [original.id] })
  const tour = await f.tool('placement.publish', { sequenceId, destination: 'Demo page', controller: 'Web desk' })
  assert.deepEqual([await f.status(tour.url), await download()], [200, 200])
  await f.on(12)
  assert.deepEqual([await f.status(tour.url), await f.status(tour.url + '/media/0'), await download()], [410, 410, 410])
  const [{ state, left }] = await f.daily()
  assert.deepEqual([state, left.find(({ kind }) => kind === 'download').status], ['ended', 'removal required'])
})

test('one read tells an agent what may be shown, what is new and what must come down', async t => {
  const f = await studio(t, { MAIL_PROVIDER: 'none' }), soon = stops(31), later = stops(90), over = stops(5)
  const dana = await f.customer('dana', { website: null, organic: soon, paid: null }, ['website', 'organic'])
  const back = await f.customer('back', { organic: null }), past = await f.customer('past', { website: over }), idle = await f.customer('idle', { website: soon, organic: later })
  await f.share(await dana.make('website'), { destination: 'Home page' })
  const post = await f.post(await dana.make('organic')), gone = await f.post(await back.make('organic'))
  await f.share(await past.make('website'), { destination: 'Old page' })
  const { grant } = await swatch(f.tool, {})
  const until = endsAt => said(endsAt) + ' (UTC)', place = (id, destination, observedState) => ({ uses: [{ id, destination, observedState }] })
  const mail = (decision, terms) => ({ permissions: [{ sourceId: 'mail', version: 1, action: 'publication', decision, terms }] })
  await f.native('import.apply', { product: 'senja', sourceSet: 'wall', asOf: new Date().toISOString(), items: [
    { sourceId: 'ada', text: 'It paid for itself.', contributor: { name: 'Ada' }, ...place('a', 'Shop window', 'live'), ...mail('allowed', 'On your website') },
    { sourceId: 'bo', text: 'Never cold again.', contributor: { name: 'Bo' }, ...place('b', 'Brochure', 'live'), ...mail('declined', 'Please do not') },
    { sourceId: 'cy', text: 'So quiet.', contributor: { name: 'Cy' }, ...place('c', 'Old landing page', 'unknown') },
    { sourceId: 'di', text: 'Lovely.', contributor: { name: 'Di' }, ...place('d', 'Taken down before', 'removed') }] })

  await f.on(10)
  await back.withdraw('organic')
  const all = await f.authorize('friday', 'studio:read studio:evidence:response studio:evidence:source studio:evidence:grant'), read = (more, key = all, refusal) => f.tool('placement.find', { overview: true, ...more }, key, refusal)
  const told = await read()
  assert.deepEqual(told.mustComeDown.map(row => [row.place, row.why]).sort(), [['Bluesky', 'taken back'], ['Brochure', 'they said no'], ['Old page', 'its last day is over']])
  const down = told.mustComeDown.find(({ placementId }) => placementId === gone.id)
  assert.deepEqual([down.who, down.requestId, down.use, down.looksAfter], [NAME, back.requestId, 'organic', 'Social desk'])
  assert.match(down.next, /Take it down/)
  // A page of this Muslin is given with its whole address, so the owner can open it from the answer.
  assert.match(told.shown.find(({ place }) => place === 'Home page').url, new RegExp(`^${origin}/share/[0-9a-f]{40}$`))
  assert.deepEqual(told.shown.map(row => [row.place, row.use, row.who, row.lastDay]), [['Bluesky', 'organic', NAME, until(soon)], ['Home page', 'website', NAME, 'no end date']])
  // Within 30 days, wherever it is shown or not shown at all.
  assert.deepEqual(told.endsSoon.map(row => [row.requestId, row.place, row.use, row.lastDay]).sort(),
    [[dana.requestId, 'Bluesky', 'organic', until(soon)], [idle.requestId, 'nowhere yet', 'website', until(soon)]].sort())
  assert.deepEqual((await read({ days: 5 })).endsSoon, [])
  // An old yes is told in its own words and never as a permission for that place.
  assert.deepEqual(told.unclear.map(({ place, who, oldPermission }) => [place, who, oldPermission?.[0].terms]), [['Shop window', 'Ada', 'On your website'], ['Old landing page', 'Cy', undefined]])
  // A use nobody allowed is not there, one that nothing shows has no place.
  const uses = id => told.mayShow.find(({ requestId }) => requestId === id)?.uses.map(({ use, shownAt }) => [use, ...shownAt]).sort()
  assert.deepEqual([uses(dana.requestId), uses(idle.requestId), uses(back.requestId), uses(past.requestId)], [[['organic', 'Bluesky'], ['website', 'Home page']], [['organic'], ['website']], undefined, undefined])
  assert.deepEqual(told.allowNothing.map(({ requestId }) => requestId).sort(), [back.requestId, past.requestId].sort())
  assert.deepEqual(told.new.ended.map(({ requestId, use, lastDay }) => [requestId, use, lastDay]), [[past.requestId, 'website', until(over)]])
  assert.equal(told.mayShow.find(({ grantId }) => grantId === grant.id).who, grant.holder)
  assert.deepEqual([told.new.answers, told.new.places, told.new.takenBack.map(({ requestId, use, stillUp }) => [requestId, use, stillUp])], [[], [], [[back.requestId, 'organic', 1]]])
  assert.equal((await read({ since: new Date().toISOString().slice(0, 10) })).new.answers.length, 4)
  await read({ since: 'last week' }, all, 'studio_refused')

  // Without the scopes that open names it still tells every place Muslin made, and says what it leaves out.
  const narrow = await read({}, await f.authorize('library', 'studio:read'))
  assert.deepEqual([narrow.mustComeDown.length, narrow.shown.length, narrow.withheld], [2, 2, 3])
  assert.equal(narrow.mayShow.at(-1).who, 'a rights holder')
  assert.doesNotMatch(JSON.stringify(narrow), new RegExp(`${NAME}|Ada|${dana.requestId}|customer\\.example`))
  // A colleague in the studio sees every place and what the company wrote down, and not whose customer it is.
  await f.storage().prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('bram','bram@example.test','Bram','admin','active',2)").run()
  const theirs = await (await f.request('/api/studio/placement.find', { headers: { Cookie: await f.sessionFor('bram') }, body: { overview: true } })).json()
  assert.deepEqual([theirs.shown.length, theirs.mayShow.map(({ who }) => who), theirs.askedByColleagues[0].requests], [2, [grant.holder], 4])
  assert.ok(theirs.shown.some(({ placementId }) => placementId === post.id))
  assert.doesNotMatch(JSON.stringify({ ...theirs, unclear: [] }), new RegExp(`${NAME}|${dana.requestId}|customer\\.example`))
})

test('the customer reads which use has ended and takes back only what still runs, and the studio names what is left', async t => {
  const f = await studio(t, { MAIL_PROVIDER: 'none' }), end = stops(5)
  const dana = await f.customer('dana', { organic: end, website: null }), other = await f.customer('omar', { organic: end })
  await f.post(await dana.make('organic'))
  await f.share(await dana.make('website'))
  await f.share(await other.make('organic'))
  const wide = { width: 1280, height: 900 }, phone = { width: 390, height: 844 }
  const ending = async (viewport, name) => {
    const tab = await f.open(viewport, origin + '/app?view=all'), section = tab.locator('#ending')
    await section.locator('.card').first().waitFor()
    await shot(tab, name)
    return section.innerText()
  }
  const before = await ending(wide, 'studio-soon')
  assert.match(before, /^No mail is set up in this Muslin[\s\S]+Dana Okafor: permission for posts you do not pay for ends on.+ \(UTC\)[\s\S]+Bluesky[\s\S]+Looked after by Social desk, who has to take it down when the last day is over[\s\S]+Also allowed: Your website \(no end date\)/)

  await f.on(8)
  const after = await ending(phone, 'studio-over')
  assert.match(after, /ended on[\s\S]+What stands outside Muslin has to be taken down[\s\S]+Still up until Social desk takes it down/)
  // What Muslin closed by itself needs nobody.
  assert.equal(after.match(/ended on/g).length, 1)

  const read = async (viewport, link, name) => {
    const tab = await f.open(viewport, link)
    await tab.getByRole('button', { name: 'Open private request' }).click()
    await tab.getByText('Past its last day').waitFor()
    await shot(tab, name)
    return tab
  }
  const page = await read(phone, dana.link, 'customer-phone'), text = await page.locator('#content').innerText()
  assert.match(text, /Past its last day[\s\S]+By itself\. Its last day was .+ \(UTC\)[\s\S]+You need not take this back/)
  assert.match(text, /Bluesky .+ still has to be taken down/)
  assert.match(text, /You take it back\. It has no end date/)
  // Only the use that runs, and everything they sent.
  assert.equal(await page.locator('select').first().locator('option').count(), 2)
  const none = await read(wide, other.link, 'customer-wide')
  assert.match(await none.locator('#content').innerText(), /Take back everything you sent/)
  assert.deepEqual(await none.locator('select').first().locator('option').allInnerTexts(), ['Everything I sent'])
})
