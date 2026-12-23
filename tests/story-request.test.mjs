import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { extname, join } from 'node:path'
import test from 'node:test'
import { chromium } from '@playwright/test'
import { fixture, origin } from './studio-worker.mjs'

// Run after pnpm run build. The owner asks a customer for several uses in one request, in the emitted studio.
const day = 86_400_000, on = (days, at = Date.now()) => new Date(at + days * day).toISOString().slice(0, 10)
const shot = async (tab, name) => process.env.USES_SHOTS && tab.screenshot({ path: join(process.env.USES_SHOTS, name + '.png'), fullPage: true })

async function studio(t, viewport = { width: 1280, height: 900 }) {
  const f = await fixture(t, ['studio:proof', 'studio:evidence:status'])
  await f.upgradeSchema()
  await f.native('company.name', { name: 'Tidewater' })
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  const tab = await browser.newPage({ viewport }), prepared = []
  // The built files and the Worker both answer at the synthetic origin.
  await tab.route('**/*', async route => {
    const asked = route.request(), url = new URL(asked.url()), path = join('dist/client', url.pathname)
    if (url.origin !== origin) return route.abort()
    if (extname(path) && existsSync(path)) return route.fulfill({ path })
    if (url.pathname.endsWith('/proof.request.prepare')) prepared.push(asked.postDataJSON())
    const response = await f.request(url.pathname + url.search, { method: asked.method(), raw: asked.postDataBuffer() ?? undefined, headers: { Cookie: f.cookie, Authorization: asked.headers().authorization ?? '' } })
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
  })
  await tab.goto(origin + '/app')
  const field = (label, at = 0) => tab.locator('dialog').getByLabel(label).nth(at)
  const press = name => tab.locator('dialog').getByRole('button', { name, exact: true }).click()
  const begin = async () => {
    await tab.getByText('+', { exact: true }).click()
    await tab.getByRole('button', { name: 'Collect a story' }).click()
    await field('Participant name').fill('Dana Okafor')
    await field('Participant email').fill('dana@customer.example')
    await field('Name to show beside their words').fill('Dana Okafor, Brightline HVAC')
    await press('Continue')
    await field('Terms for recording').fill('Private until you choose a use.')
    await press('Continue')
  }
  return { tab, field, press, begin, prepared }
}

test('one request asks for several uses, each with its own terms and last day', async t => {
  const { tab, field, press, begin, prepared } = await studio(t)
  await begin()
  // The company shows them itself, unless the owner writes somebody else. Links work for everybody everywhere, so that stands there too.
  assert.deepEqual([await field('Shown by').inputValue(), await field('To whom').inputValue(), await field('In which countries').inputValue()], ['Tidewater', 'Public', 'Worldwide'])
  assert.equal(await field('What they read').inputValue(), 'You may show my words on your website.')
  await field('What for').fill('Launch')
  assert.match(await tab.locator('dialog').innerText(), /Without a last day it runs until they take it back/)
  assert.equal(await tab.getByRole('button', { name: /Remove use/ }).count(), 0)
  await shot(tab, 'form-wide')
  await press('Add another use')
  // What two uses usually share is there already. The last day is not.
  assert.deepEqual([await field('Shown by', 1).inputValue(), await field('What for', 1).inputValue(), await field('Last day', 1).inputValue()], ['Tidewater', 'Launch', ''])
  // What they read follows the place until the owner writes it in their own way.
  await field('Where', 1).selectOption('paid')
  assert.equal(await field('What they read', 1).inputValue(), 'You may show my words in ads you pay for.')
  await field('What they read', 1).fill('You may show my words in ads.')
  await field('Where', 1).selectOption('organic')
  assert.equal(await field('What they read', 1).inputValue(), 'You may show my words in ads.')
  await field('Where', 1).selectOption('paid')
  await field('You may fit', 1).uncheck()
  await field('You may show short parts', 1).check()
  const last = on(40)
  await field('Last day', 1).fill(last)
  assert.match(await tab.locator('dialog').innerText(), /when that day ends in UTC, the same moment for everybody\. Where you are, that is/)
  await shot(tab, 'form-two')
  await press('Add another use')
  await tab.getByRole('button', { name: 'Remove use 3' }).click()
  await press('Review')
  const review = await tab.locator('dialog .review').innerText()
  for (const line of [/Use 1: Last day \(optional\)[\s\S]*?No end date/, /Use 2: Where[\s\S]*?Paid ads/, new RegExp('Use 2: Last day[\\s\\S]*?' + last), /Use 1: You may fit[\s\S]*?Yes/, /Use 2: You may fit[\s\S]*?No/]) assert.match(review, line)
  await shot(tab, 'form-review')
  await press('Prepare private packet')
  await tab.getByText('For dana@customer.example alone').waitFor()
  const scope = { publisher: 'Tidewater', purpose: 'Launch', audience: 'Public', territory: 'Worldwide', attribution: 'Dana Okafor, Brightline HVAC', disclosure: '' }
  assert.deepEqual(prepared[0].choices, [
    { id: 'website', language: 'You may show my words on your website.', scope: { ...scope, channel: 'website', edits: ['verbatim', 'technical'] } },
    // The day after the last day, so that all of the last day counts.
    { id: 'paid', language: 'You may show my words in ads.', scope: { ...scope, channel: 'paid', edits: ['verbatim', 'excerpt'], endsAt: on(1, Date.parse(last)) + 'T00:00:00.000Z' } },
  ])

  // The customer says yes to one of them and leaves the other.
  const link = await tab.getByRole('link', { name: 'Open the page as they see it' }).getAttribute('href')
  await tab.setViewportSize({ width: 390, height: 844 })
  await tab.goto(link)
  await tab.getByRole('button', { name: 'Open private request' }).click()
  await tab.getByLabel('Type your full name').fill('Dana Okafor')
  await tab.getByLabel('Write in your own words').fill('The vans leave on time now.')
  await tab.getByLabel('I agree to this').check()
  const offer = tab.getByRole('group', { name: 'Optional permission to publish' })
  assert.match(await offer.innerText(), /You take it back\. It has no end date[\s\S]+Last day\s+.+ \(UTC\), or until you take it back/)
  // The customer reads plain words for a channel, never the ID. "paid" sounds as if they were.
  assert.deepEqual(await offer.locator('label:has([type=checkbox])').allInnerTexts(), ['website', 'paid ads'])
  assert.match(await offer.innerText(), /Where\s+website, Worldwide[\s\S]+Where\s+paid ads, Worldwide/)
  await offer.getByRole('checkbox').nth(1).check()
  await shot(tab, 'offer-phone')
  await tab.getByRole('button', { name: 'Send my contribution' }).click()
  await tab.getByRole('heading', { name: 'Your receipt' }).waitFor()
  const receipt = await tab.locator('#content').innerText()
  assert.match(receipt, /You may show my words in ads\./)
  assert.doesNotMatch(receipt, /on your website/)
})

test('the first of two uses can go, a day that has passed is refused, and eight uses are the most', async t => {
  const { tab, field, press, begin, prepared } = await studio(t, { width: 390, height: 844 })
  await begin()
  await shot(tab, 'form-phone')
  await field('What they read').fill('First.')
  await press('Add another use')
  await tab.getByRole('button', { name: 'Remove use 1' }).click()
  assert.equal(await field('What they read').inputValue(), 'You may show my words on your website.')
  await press('Back')
  await press('Continue')
  for (const [label, value] of [['What they read', 'You may show this.'], ['Shown by', 'Tidewater'], ['What for', 'Launch'], ['In which countries', 'Germany'], ['Last day', on(-2)]]) await field(label).fill(value)
  // Said while it is written, before anything is prepared.
  await tab.getByText('No link can be made for “Germany”.').waitFor()
  await press('Review')
  assert.equal(await tab.getByRole('button', { name: 'Prepare private packet' }).isDisabled(), true)
  await tab.getByRole('button', { name: /^Edit Use 1: Last day/ }).click()
  await field('Last day').fill(on(0))
  for (let i = 2; i <= 8; i++) {
    await press('Add another use')
    await field('What they read', i - 1).fill('You may show this too.')
  }
  assert.equal(await tab.getByRole('button', { name: 'Add another use' }).isVisible(), false)
  await press('Review')
  await press('Prepare private packet')
  await tab.getByText('For dana@customer.example alone').waitFor()
  // The owner hears of a country that no link can check while the request can still be cancelled, once for all uses.
  assert.equal(await tab.getByText(/Even after a yes, no link of Muslin could show “website”, “website-2”.+two-letter country code/).count(), 1)
  assert.deepEqual(prepared[0].choices.map(choice => choice.id), ['website', ...[2, 3, 4, 5, 6, 7, 8].map(n => 'website-' + n)])
})
