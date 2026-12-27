import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { pages } from './studio-page.mjs'
import { stops, studio } from './ending-studio.mjs'
import { fixture, origin, sha, swatch } from './studio-worker.mjs'

// Run after the build. MUSLIN_WALKTHROUGH_BASE can point to a saved .37 dist/server.
const previous = process.env.MUSLIN_WALKTHROUGH_BASE
const target = { destination: 'Shop guide', controller: 'Shop desk' }
const words = { title: 'Order a mug', cta: 'Visit the shop', href: 'https://fir.example.test/mugs' }
const use = { channel: 'website', audience: 'Public', publisher: origin, purpose: 'Orders', territory: 'Worldwide' }
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const card = (tab, page) => tab.locator('article.walkthrough', { hasText: page.url })
const field = (dialog, name) => dialog.locator('[name=' + name + ']')

async function picture(f, path, digest) {
  const response = await f.request(path)
  assert.match(response.headers.get('cache-control'), /no-store/)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (digest) {
    assert.equal(response.status, 200)
    assert.equal(sha(bytes), digest)
  } else {
    assert.equal(response.status, 410)
    assert.doesNotMatch(response.headers.get('content-type'), /image/)
  }
}

// Walkthrough media depends on the entire sequence. Each direct link has its own decision.
async function checkPage(f, page, cuts, states = cuts.map(() => 'available')) {
  const { tours, items } = await f.tool('placement.find', { sequenceId: page.sequenceId })
  assert.deepEqual(tours.find(t => t.url === page.url).parts, page.parts)
  assert.equal(new Set(page.parts).size, cuts.length)
  const open = states.every(status => status === 'available')
  const response = await f.request(page.url, { headers: { Accept: 'text/html' } })
  assert.equal(response.status, open ? 200 : 410)
  assert.match(response.headers.get('cache-control'), /no-store/)
  const html = await response.text()
  if (open) assert.ok(html.includes('Start walkthrough'))
  else {
    assert.match(html, /This link is closed/)
    for (const text of [words.title, words.cta, '/media/', ...cuts.map(cut => cut.hook)]) assert.ok(!html.includes(text))
  }
  assert.doesNotMatch(html, /Shop desk|Print desk|Fixture terms/)
  for (const [i, cut] of cuts.entries()) {
    const place = items.find(p => p.id === page.parts[i])
    assert.equal(place.cutId, cut.id)
    assert.equal(place.digest, cut.digest)
    assert.deepEqual(place.grantIds, cut.grantIds)
    assert.equal(place.status, states[i])
    assert.equal(place.url, '/share/' + place.id)
    assert.ok(!html.includes(place.id) && !html.includes(cut.id))
    await picture(f, page.url + '/media/' + i, open && cut.digest)
    await picture(f, place.url, place.status === 'available' && cut.digest)
  }
}

async function play(open, page, cuts) {
  const tab = await open(page.url, { viewport: { width: 390, height: 844 } })
  assert.equal(await tab.getByRole('heading').innerText(), words.title)
  assert.equal(await tab.getByRole('link', { name: words.cta }).getAttribute('href'), words.href)
  for (const [i, cut] of cuts.entries()) {
    await button(tab, i ? 'Next' : 'Start walkthrough').press('Enter')
    const image = tab.getByRole('img', { name: cut.alt })
    await image.evaluate(img => img.decode())
    assert.equal(await image.getAttribute('src'), page.url + '/media/' + i)
    assert.equal(await tab.locator('#position').innerText(), 'Step ' + (i + 1) + ' of ' + cuts.length)
    assert.equal(await tab.locator('#caption').innerText(), cut.hook + ' · Sample shop · Fir')
  }
  await button(tab, 'Previous').press('Space')
  await tab.getByRole('img', { name: cuts[1].alt }).waitFor()
  await tab.close()
}

// A visitor can have the old page open while somebody closes it in the studio.
async function startBeforeClosure(open, page, first, cookie) {
  const tab = await open(page.url, { cookie })
  await button(tab, 'Start walkthrough').press('Enter')
  await tab.getByRole('img', { name: first.alt }).evaluate(img => img.decode())
  assert.ok((await tab.locator('#caption').innerText()).includes(first.hook))
  // A failed fetch shows no caption, but the visitor can still go back.
  const media = origin + page.url + '/media/1'
  await tab.route(media, route => route.abort(), { times: 1 })
  await button(tab, 'Next').press('Enter')
  await tab.getByText('This step’s media is unavailable.').waitFor()
  assert.equal(await tab.locator('#caption').innerText(), '')
  await button(tab, 'Previous').press('Enter')
  await tab.getByRole('img', { name: first.alt }).evaluate(img => img.decode())
  return async beforeImage => {
    // A successful probe can be followed by a denied image request.
    if (beforeImage) await tab.route(media, async route => {
      if (route.request().resourceType() === 'image') await beforeImage()
      await route.fallback()
    })
    const next = tab.waitForResponse(r => r.url() === media && (!beforeImage || r.request().resourceType() === 'image'))
    await button(tab, 'Next').press('Enter')
    assert.equal((await next).status(), 410)
    await tab.getByRole('heading', { name: 'This link is closed' }).waitFor()
    assert.equal(await tab.locator('body').innerText(), 'This link is closed')
    assert.equal(await tab.locator('img, a, button, #caption:not(:empty)').count(), 0)
    await tab.close()
  }
}

test('two operators publish, recover and correct a walkthrough across originals, then one picture loses website use', async t => {
  const f = await fixture(t)
  await f.upgradeSchema()
  await f.pair()
  const open = await pages(t, f)
  const owner = await open('/app', { cookie: f.cookie })
  const shop = await owner.context().newPage()
  const brief = await f.native('brief.save', { ...use, brand: 'Fir', product: 'Mug', colour: '#124838',
    claimEvidence: 'Fictional shop', hook: words.title, cta: words.cta })
  const make = (assetId, hook, alt, scope = {}) => f.native('variant.make', {
    ...use, ...scope, assetId, briefId: brief.id, format: 'landscape', hook, alt,
  })
  // Different shots of the same checkout screen can have identical headlines.
  async function capture(name, hook, alt) {
    await shop.setContent(`<main style="width:480px;padding:20px;background:#eef6f0;font:22px system-ui">
      Fir Shop<h1>${hook}</h1><button style="font:inherit">${alt}</button></main>`)
    const bytes = await shop.locator('main').screenshot()
    const { id: assetId } = await f.native('asset.ingest', { name, source: 'Shop demo ' + name,
      origin: 'company', mime: 'image/png', bytesBase64: bytes.toString('base64'), rightsRef: 'Fixture terms' })
    const grant = await f.native('rights.record_evidence', { assetId, holder: 'Fir', terms: 'Shop demo', evidence: 'Fixture terms',
      channels: ['website', 'organic'], purposes: ['Orders', 'Support'], publishers: [origin], audiences: ['Public'],
      territories: ['Worldwide'], edits: ['crop', 'text'], disclosure: 'Sample shop', attribution: 'Fir' })
    return { assetId, grant, cut: await make(assetId, hook, alt) }
  }
  const first = await capture('start.png', 'Choose a mug', 'Add clay mug')
  const old = await capture('old.png', 'Pick a store', 'Old store')
  const last = await capture('end.png', 'Confirm pickup', 'Collect at the desk')
  const before = [first.cut, old.cut, last.cut]
  const other = await make(old.assetId, 'Organic', 'Other use', { channel: 'organic' })
  await make(first.assetId, 'Support only', 'Other purpose', { purpose: 'Support' })
  const organic = await f.native('placement.publish', { cutId: other.id, ...target })
  const leaflet = { cutId: old.cut.id, destination: 'Store leaflet', controller: 'Print desk' }
  const outside = await f.native('placement.record', leaflet)
  const otherCopy = await f.native('placement.record', { ...leaflet, campaignId: 'winter' })

  await owner.goto(origin + '/app?view=variants&source=' + first.assetId)
  const dialog = owner.locator('dialog[open]')
  await button(owner, 'Walkthrough').last().click()
  const choices = dialog.locator('ol li')
  assert.equal(await choices.count(), 3)
  assert.match((await choices.allTextContents()).join(' '), /end\.png.*old\.png.*start\.png/)
  assert.equal(await field(dialog, 'steps').inputValue(), '3')
  for (const [key, value] of Object.entries({ ...target, ...words, steps: '3, 2, 1' })) await field(dialog, key).fill(value)

  // Commit the real publication, lose its HTTP reply and restart the Worker before the studio reads it back.
  let original
  await owner.route('**/api/studio/placement.publish', async route => {
    original = await f.native('placement.publish', route.request().postDataJSON())
    await f.start()
    await route.abort()
  }, { times: 1 })
  await button(dialog, 'Create link').click()
  const receipt = await dialog.locator('pre').innerText()
  assert.ok(receipt.includes(original.url) && receipt.includes(original.sequenceId))
  assert.match(receipt, /Found the saved walkthrough/)
  assert.equal((await f.native('studio', {})).tours.length, 1)
  await checkPage(f, original, before)
  await play(open, original, before)

  // Add the correction after sharing. The displayed numbers change, the chosen cut IDs must not.
  const newer = await capture('new.png', 'Pick a store', 'New store')
  const after = [first.cut, newer.cut, last.cut]
  const admin = await open('/app?view=all', { cookie: await f.sessionFor('admin') })
  const prior = card(admin, original)
  await button(prior, 'New walkthrough version').click()
  const edit = admin.locator('dialog[open]')
  for (const [key, value] of Object.entries({ ...target, ...words, steps: '4, 3, 2' })) assert.equal(await field(edit, key).inputValue(), value)
  for (const cut of [old.cut, newer.cut]) assert.ok((await edit.locator('ol').innerText()).includes(cut.id))
  await field(edit, 'steps').fill('4, 1, 2')
  await button(edit, 'Create link').click()
  const second = await edit.locator('pre').innerText()
  const { tours, placements } = await f.native('studio', {})
  assert.equal(tours.length, 2)
  assert.equal(placements.length, 9)
  const [corrected, earlier] = tours
  assert.ok(second.includes(corrected.url))
  assert.notEqual(corrected.url, original.url)
  assert.notEqual(corrected.sequenceId, original.sequenceId)
  assert.deepEqual(earlier.parts, original.parts)
  assert.deepEqual(earlier.cuts, before.map(c => c.id))
  assert.deepEqual(corrected.cuts, after.map(c => c.id))
  assert.equal(new Set([...earlier.parts, ...corrected.parts]).size, 6)
  await checkPage(f, original, before)
  await checkPage(f, corrected, after)

  const next = await startBeforeClosure(open, original, first.cut)
  const stop = await f.native('rights.record_withdrawal', { grantId: old.grant.id, channel: 'website', reason: 'Old store use ended' })
  assert.deepEqual(stop.pending.sort(), [outside.id, otherCopy.id].sort())
  await f.start()
  await next()
  await checkPage(f, original, before, ['available', 'blocked', 'available'])
  await checkPage(f, corrected, after)
  await play(open, corrected, after)
  await picture(f, organic.url, other.digest)

  // Only step one is in this view. Step two still closes the old page.
  await admin.goto(origin + '/app?view=placements&source=' + first.assetId + '&cut=' + first.cut.id)
  await prior.getByText(/Step 2 is blocked/).waitFor()
  assert.equal(await prior.locator('a[href^="/share/"]').count(), 0)
  assert.equal(await button(prior, 'Copy walkthrough link').count(), 0)
  assert.equal(await card(admin, corrected).getByRole('link', { name: 'View walkthrough' }).getAttribute('href'), corrected.url)
  assert.doesNotMatch(await card(admin, corrected).innerText(), /Print desk/)
  assert.equal(await admin.getByRole('link', { name: 'View picture' }).count(), 2)
  await prior.locator('summary').click()
  const steps = await prior.locator('li').allInnerTexts()
  for (const [i, id] of original.parts.entries()) assert.ok(steps[i].includes(id) && steps[i].includes(before[i].id))
  assert.match(steps[1], /Picture link blocked/)
  const part = await prior.getByRole('link', { name: old.cut.hook }).getAttribute('href')
  assert.equal(new URL(part, origin).hash, '#placement-' + original.parts[1])
  const follow = prior.getByRole('link', { name: 'Step 2 picture elsewhere · Store leaflet · Print desk · removal required · Placement ' + outside.id })
  const to = new URL(await follow.getAttribute('href'), origin)
  assert.equal(to.search, new URL(part, origin).search)
  assert.equal(to.hash, '#placement-' + outside.id)
  await follow.click()
  const copy = admin.locator('.placement:focus', { hasText: outside.id })
  await copy.getByText('removal required').waitFor()
  assert.equal(new URL(admin.url()).hash, '#' + await copy.getAttribute('id'))
  assert.match(await copy.innerText(), /Print desk/)
  assert.ok((await copy.boundingBox()).y < admin.viewportSize().height)
  await copy.getByRole('button', { name: 'Record request · Store leaflet · Placement ' + outside.id }).click()
  await field(edit, 'request').fill('Fictional in-person request to stop distributing the first leaflet')
  await button(edit, 'Record request').click()
  await prior.getByRole('link', { name: 'removal requested · Placement ' + outside.id }).waitFor()
  await prior.getByRole('link', { name: 'removal required · Placement ' + otherCopy.id }).waitFor()
  assert.equal((await f.tool('placement.find', { placementId: outside.id })).items[0].status, 'removal requested')
  assert.equal((await f.tool('placement.find', { placementId: otherCopy.id })).items[0].status, 'removal required')
})

test('repeated cuts and two destinations retain their separate links through removal, restart and return', async t => {
  const f = await fixture(t, [], previous)
  await f.upgradeSchema()
  const help = 'Help page'
  const { original: a } = await swatch(f.tool, { placements: [target.destination, help] })
  const { original: b } = await swatch(f.tool, {}, 24)
  // The shop hosts its own HTML. Only the iframe and its pictures come from Muslin.
  let embed
  const shop = createServer((_, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html', Connection: 'close' })
    res.end(`<iframe title="Shop guide" src="${origin + embed}"></iframe>`)
  })
  shop.listen(0, '127.0.0.1')
  await once(shop, 'listening')
  t.after(() => new Promise(resolve => shop.close(resolve)))
  const site = 'http://127.0.0.1:' + shop.address().port
  const cuts = [a, b, a], frameOrigins = ['https://guide.example.test', site]
  const { id: sequenceId } = await f.tool('walkthrough.edit', {
    ...words, href: '/order', cuts: cuts.map(c => c.id), frameOrigins,
  })
  const one = await f.tool('placement.publish', { ...target, sequenceId })
  const tags = { campaignId: 'winter', utm: { utm_content: 'mug' } }
  const two = await f.tool('placement.publish', { ...target, destination: help, sequenceId, ...tags })
  // A label that looks like a step is still an independent link.
  const label = target.destination + ' · ' + one.url.slice(7) + ' · 3'
  const independent = await f.native('placement.publish', { cutId: b.id, controller: 'Another desk', destination: label })
  await f.start()
  const open = await pages(t, f)
  const tab = await open('/app?view=all', { cookie: f.cookie, viewport: { width: 390, height: 844 } })
  await card(tab, one).getByText('Page active').waitFor()
  assert.equal(await tab.getByRole('link', { name: 'View walkthrough' }).count(), 2)
  assert.equal(await tab.getByRole('link', { name: 'View picture' }).count(), 6)
  const plain = tab.locator('.placement', { hasText: 'Another desk' })
  assert.ok((await plain.innerText()).includes(label))
  assert.equal(await plain.getByRole('link', { name: 'View link' }).getAttribute('href'), independent.url)
  const third = tab.locator('.placement', { has: tab.locator('a[href="/share/' + one.parts[2] + '"]') })
  await button(third, 'Trace placement').click()
  const trace = tab.getByRole('dialog', { name: 'Trace placement' })
  for (const value of [one.url, one.parts[2], a.id, a.digest, sequenceId]) assert.ok((await trace.innerText()).includes(value))
  await button(trace, 'Close').click()

  await button(third, 'Remove').click()
  const dialog = tab.locator('dialog[open]')
  const warning = await dialog.innerText()
  assert.ok(warning.includes(one.url) && warning.includes(one.parts[2]))
  assert.match(warning, /whole walkthrough/)
  await checkPage(f, one, cuts)
  // Here the interruption happens before the Worker receives the write.
  await tab.route('**/api/studio/placement.remove', route => route.abort(), { times: 1 })
  await button(dialog, 'Remove picture link').click()
  await dialog.getByRole('alert').filter({ hasText: 'still marked available' }).waitFor()
  assert.equal((await f.request(one.url)).status, 200)
  await button(dialog, 'Remove picture link').click()
  await card(tab, one).getByText(/Step 3 is removed/).waitFor()
  assert.equal(await card(tab, two).getByRole('link', { name: 'View walkthrough' }).count(), 1)
  assert.equal(await tab.getByRole('link', { name: 'View picture' }).count(), 5)

  // A separate call after the studio closed the link must preserve the first receipt.
  const removed = { placementId: one.parts[2] }
  const originalTime = (await f.resource(removed.placementId)).removedAt
  const again = await f.tool('placement.remove', removed, f.token, undefined, 'retire')
  assert.equal(again.createdAt, originalTime)
  assert.deepEqual(await f.tool('placement.remove', removed, f.token, undefined, 'retire'), again)
  const report = await f.tool('placement.find', { overview: true })
  const standalone = report.shown.find(row => row.placementId === independent.id)
  assert.equal(standalone.place, label)
  assert.equal(standalone.walkthrough, undefined)
  for (const page of [one, two]) {
    const first = report.shown.find(row => row.placementId === page.parts[0])
    assert.deepEqual(first.walkthrough, { sequenceId, url: origin + page.url, step: 1, allStepsAvailable: page === two })
  }

  // A correction of an existing embed keeps that page's exact sites, path and campaign.
  await button(card(tab, two), 'New walkthrough version').click()
  assert.match(await dialog.innerText(), /https:\/\/guide\.example\.test.*winter.*utm_content=mug/)
  assert.equal(await field(dialog, 'href').inputValue(), '/order')
  assert.equal(await field(dialog, 'steps').inputValue(), '2, 1, 2')
  await field(dialog, 'steps').fill('2, 0, 1')
  await button(dialog, 'Create link').click()
  await dialog.getByRole('alert').filter({ hasText: 'Use the displayed step numbers' }).waitFor()
  await field(dialog, 'steps').fill('2, 1, 1')
  await field(dialog, 'destination').fill('Another guide')
  await button(dialog, 'Create link').click()
  await dialog.getByRole('alert').filter({ hasText: 'Placement outside the recorded evidence' }).waitFor()
  const refused = await f.native('studio', {})
  assert.equal(refused.tours.length, 2)
  assert.equal(refused.placements.length, 7)
  await field(dialog, 'destination').fill(help)
  await button(dialog, 'Create link').click()
  await dialog.locator('pre').waitFor()
  const [newer] = (await f.native('studio', {})).tours
  assert.notEqual(newer.sequenceId, sequenceId)
  assert.equal(newer.destination, help)
  assert.deepEqual(newer.frameOrigins, frameOrigins)
  const response = await f.request(newer.url)
  assert.ok(response.headers.get('content-security-policy').endsWith('frame-ancestors ' + frameOrigins.join(' ')))
  assert.ok((await response.text()).includes('href="' + origin + '/order"'))
  const host = await open('/')
  embed = newer.url
  await host.route(site + '/**', route => route.continue())
  await host.goto(site)
  const frame = host.frameLocator('iframe')
  for (const i of [0, 1, 2]) {
    await button(frame, i ? 'Next' : 'Start walkthrough').press('Enter')
    const image = frame.getByRole('img', { name: 'Swatch' })
    await image.evaluate(img => img.decode())
    assert.equal(await image.getAttribute('src'), newer.url + '/media/' + i)
  }
  await host.close()
  const published = await f.tool('placement.find', { sequenceId: newer.sequenceId })
  for (const { campaignId, utm } of published.items) assert.deepEqual({ campaignId, utm }, tags)

  const retained = async () => {
    await checkPage(f, one, cuts, ['available', 'available', 'removed'])
    await checkPage(f, two, cuts)
    await checkPage(f, newer, [a, b, b])
    await picture(f, independent.url, b.digest)
    const { tours, items } = await f.tool('placement.find', { sequenceId })
    assert.equal(tours.length, 2)
    assert.equal(items.length, 6)
    return { tours, items }
  }
  const saved = await retained()
  await f.start(previous)
  assert.deepEqual(await retained(), saved)
  await f.start()
  assert.deepEqual(await retained(), saved)
  await tab.reload()
  await card(tab, one).getByText('page closed').waitFor()
  await card(tab, two).getByText('Page active').waitFor()
  assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
})

test('a second interruption is recovered by reading, and expiry closes the page without ending every link', async t => {
  const f = await studio(t, {})
  const first = await swatch(f.tool, {}, 76)
  const last = await swatch(f.tool, { endsAt: stops(2), placements: [target.destination] }, 78)
  const tab = await f.open({ width: 390, height: 844 }, origin + '/app?view=variants&source=' + first.assetId)
  await button(tab, 'Walkthrough').click()
  const dialog = tab.locator('dialog[open]')
  for (const [key, value] of Object.entries({ ...target, ...words, steps: '2, 1' })) await field(dialog, key).fill(value)
  const writes = []
  tab.on('request', req => {
    if (/\/(walkthrough\.edit|placement\.publish)$/.test(req.url())) writes.push(req.url().split('/').at(-1))
  })
  let saved
  await tab.route('**/api/studio/placement.publish', async route => {
    saved = await f.native('placement.publish', route.request().postDataJSON())
    await route.abort()
  }, { times: 1 })
  await tab.route('**/api/studio/placement.find', route => route.abort(), { times: 1 })
  await button(dialog, 'Create link').click()
  await dialog.getByRole('alert').filter({ hasText: 'Check Where it went' }).waitFor()
  assert.ok((await dialog.innerText()).includes(saved.sequenceId))
  await f.start()
  await button(dialog, 'Create link').click()
  assert.ok((await dialog.locator('pre').innerText()).includes(saved.url))
  assert.deepEqual(writes, ['walkthrough.edit', 'placement.publish'])
  await checkPage(f, saved, [first.original, last.original])
  await f.on(4)
  await f.start()
  await tab.reload()
  await card(tab, saved).getByText(/Step 2 is blocked/).waitFor()
  assert.equal(await tab.getByRole('link', { name: 'View walkthrough' }).count(), 0)
  await checkPage(f, saved, [first.original, last.original], ['available', 'blocked'])
})

test('a lost removal reply closes just the chosen editor picture and its page, leaving the correction and outside copy distinct', async t => {
  const f = await fixture(t)
  await f.upgradeSchema()
  await f.pair()
  const { assetId, grant } = await swatch(f.tool, { audiences: ['Public', 'Studio editors'], placements: [target.destination] })
  const scope = { ...use, audience: 'Studio editors', purpose: 'Launch' }
  const brief = await f.native('brief.save', { ...scope, brand: 'Fir', product: 'Mug', colour: '#124838',
    claimEvidence: 'Fictional shop', hook: 'Choose glaze', cta: words.cta })
  const first = await f.native('variant.make', { ...scope, assetId, briefId: brief.id, format: 'landscape', alt: 'Green glaze' })
  const changed = await f.native('project.edit', { cutId: first.id, hook: 'Choose a handle' })
  async function publish(last) {
    const { id: sequenceId } = await f.tool('walkthrough.edit', { ...words, cuts: [first.id, last.id] })
    return f.tool('placement.publish', { ...target, sequenceId })
  }
  const original = await publish(first), corrected = await publish(changed)
  const copy = await f.native('placement.record', { cutId: first.id, destination: 'Insert', controller: 'Print desk' })
  const open = await pages(t, f), cookie = await f.sessionFor('admin')
  const asAdmin = body => f.request('/api/studio/placement.remove', { body, headers: { Cookie: cookie } })
  const next = await startBeforeClosure(open, original, first, cookie)
  const tab = await open('/app?view=all', { cookie })
  const [kept, retired] = original.parts
  const writes = []
  tab.on('request', req => {
    if (req.url().endsWith('/placement.remove')) writes.push(req.postDataJSON().placementId)
  })
  await button(tab.locator('#placement-' + retired), 'Remove').click()
  const dialog = tab.locator('dialog[open]')
  assert.ok((await dialog.innerText()).includes(retired))
  await tab.route('**/api/studio/placement.remove', async route => {
    const response = await asAdmin(route.request().postDataJSON())
    assert.equal(response.status, 200)
    await response.body.cancel()
    await f.start()
    await route.abort()
  }, { times: 1 })
  await tab.route('**/api/studio/placement.find', route => route.abort(), { times: 1 })
  await button(dialog, 'Remove picture link').click()
  const warning = await dialog.getByRole('alert').filter({ hasText: /\S/ }).innerText()
  assert.ok(warning.includes(retired) && warning.includes('Where it went'), warning)
  await button(dialog, 'Remove picture link').click()
  await card(tab, original).getByText(/Step 2 is removed/).waitFor()
  assert.deepEqual(writes, [retired])
  await next()
  const [unchanged] = await f.native('placement.find', { placementId: copy.id })
  assert.deepEqual([unchanged.status, unchanged.removal, unchanged.evidence], ['recorded', undefined, undefined])
  await f.tool('placement.remove', { placementId: copy.id, request: 'Asked about this fictional insert' })
  await f.start()
  await tab.reload()
  await card(tab, original).getByText(/Step 2 is removed/).waitFor()
  await card(tab, corrected).getByText('Page active').waitFor()
  assert.ok((await card(tab, original).innerText()).includes(scope.audience))
  await button(tab.locator('#placement-' + retired), 'Trace placement').click()
  const trace = tab.getByRole('dialog', { name: 'Trace placement' })
  const details = await trace.innerText()
  for (const value of [original.url, retired, first.id, grant.id, 'Link closed', 'Managed access disabled']) assert.ok(details.includes(value))
  await button(trace, 'Close').click()
  const { instructions } = (await f.rpc(f.token, 'initialize', {})).result
  assert.doesNotMatch(instructions, /anyone can open it/)
  assert.match(instructions, /audience and territory/)
  const { tours, items } = await f.tool('placement.find', { sequenceId: original.sequenceId })
  assert.deepEqual(tours[0].parts, original.parts)
  assert.deepEqual(original.parts.map(id => {
    const p = items.find(p => p.id === id)
    return [p.status, p.cutId, p.grantIds, p.use.audience]
  }), ['available', 'removed'].map(status => [status, first.id, [grant.id], scope.audience]))
  const overview = await f.tool('placement.find', { overview: true })
  const link = overview.shown.find(row => row.placementId === kept)
  assert.deepEqual([link.url, link.audience, link.territory], [origin + '/share/' + kept, scope.audience, scope.territory])
  assert.deepEqual(link.walkthrough, { sequenceId: original.sequenceId, url: origin + original.url, step: 1, allStepsAvailable: false })
  assert.deepEqual(corrected.parts.map(id => overview.shown.find(row => row.placementId === id).walkthrough),
    [1, 2].map(step => ({ sequenceId: corrected.sequenceId, url: origin + corrected.url, step, allStepsAvailable: true })))
  assert.equal(overview.shown.some(row => row.placementId === retired), false)
  assert.ok(overview.mustComeDown.some(row => row.placementId === copy.id))
  const outside = await f.tool('placement.find', { copies: 'external', horizon: '2099-01-01T00:00:00Z' })
  assert.equal(outside.retired, 0)
  assert.deepEqual(outside.items.map(p => [p.id, p.cutId, p.removal]), [[copy.id, first.id, 'requested']])
  for (const path of [original.url, original.url + '/media/0', original.url + '/media/1', '/share/' + retired])
    assert.equal((await f.request(path, { headers: { Cookie: cookie } })).status, 410)
  assert.equal((await f.request(corrected.url, { headers: { Cookie: cookie } })).status, 200)
  assert.equal((await f.request(corrected.url)).status, 410)
  for (const [path, cut] of [['/share/' + kept, first], [corrected.url + '/media/0', first], [corrected.url + '/media/1', changed]]) {
    const response = await f.request(path, { headers: { Cookie: cookie } })
    assert.equal(response.status, 200)
    assert.equal(sha(Buffer.from(await response.arrayBuffer())), cut.digest)
    assert.equal((await f.request(path)).status, 410)
  }

  // Two operators retiring the same picture at once produce one receipt and one acknowledgement.
  const placementId = corrected.parts[1]
  const finish = await startBeforeClosure(open, corrected, first, cookie)
  await finish(async () => {
    const [response, right] = await Promise.all([asAdmin({ placementId }), f.native('placement.remove', { placementId })])
    assert.equal(response.status, 200)
    assert.equal((await response.json()).id, right.id)
    const events = await f.storage().prepare(`SELECT event_id FROM rer_specialist_events
      WHERE resource_id=? AND json_extract(body,'$.type')='removal.acknowledged'`).bind(placementId).all()
    assert.deepEqual(events.results, [{ event_id: right.id }])
  })
})
