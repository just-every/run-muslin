import assert from 'node:assert/strict'
import test from 'node:test'
import { screen } from './studio-screen.mjs'
import { fixture, origin, swatch } from './studio-worker.mjs'

// Run after pnpm run build. One headline and one review make a picture in every shape.
test('one review makes all three shapes, and a headline too long for one keeps the finished ones', async t => {
  const f = await fixture(t, ['studio:evidence:cut'])
  await f.upgradeSchema()
  const { assetId } = await swatch(f.tool)
  const versions = async () => (await f.tool('cut.find', { assetId })).items
  assert.equal((await versions()).length, 1)
  const tab = await screen(t, f)
  await tab.goto(`${origin}/app?view=variants&source=${assetId}`)
  const create = async (hook, squareCrop) => {
    await tab.getByRole('button', { name: 'Create version' }).click()
    await tab.getByLabel('Headline').fill(hook)
    await tab.getByRole('button', { name: 'Continue' }).click()
    await tab.getByLabel('Accessible description').fill('A colour gradient')
    for (const shape of ['Landscape', 'Square', 'Portrait']) assert.equal(await tab.getByLabel(shape).isChecked(), true)
    if (squareCrop) await tab.getByLabel('1080 × 1080 crop').fill(squareCrop)
    if (process.env.SHAPES_SHOT) await tab.screenshot({ path: process.env.SHAPES_SHOT + '-pick.png' })
    await tab.getByRole('button', { name: 'Continue' }).click()
    await tab.getByRole('button', { name: 'Review' }).click()
    await tab.getByRole('button', { name: 'Make pictures' }).click()
  }
  await create('Every colour on one page')
  await tab.locator('dialog').waitFor({ state: 'hidden' })
  assert.deepEqual((await versions()).map(cut => cut.format), ['portrait', 'square', 'landscape', 'landscape'])
  if (process.env.SHAPES_SHOT) { await tab.waitForTimeout(500); await tab.screenshot({ path: process.env.SHAPES_SHOT + '-made.png', fullPage: true }) }

  // Two lines hold less than three or four.
  const rightHalf = '18, 0, 18, 32'
  await create('Extraordinarily comprehensive colour documentation for professional photographers and printers', rightHalf)
  const alert = tab.locator('dialog [role=alert]')
  await alert.filter({ hasText: 'square' }).waitFor()
  const said = await alert.innerText()
  assert.match(said, /The square shape has no room for all of the headline\. Shorten it to about \d\d characters\./)
  assert.match(said, /Landscape and portrait are finished and stay as made\. Try again for the rest\./)
  assert.equal((await versions()).length, 6)
  if (process.env.SHAPES_SHOT) await tab.screenshot({ path: process.env.SHAPES_SHOT + '-short.png' })
  await tab.getByRole('button', { name: 'Edit Headline' }).click()
  await tab.getByRole('textbox', { name: 'Headline' }).fill('Colour documentation for printers')
  await tab.getByRole('button', { name: 'Continue' }).click()
  assert.equal(await tab.getByRole('checkbox', { name: 'Landscape' }).isDisabled(), true)
  assert.equal(await tab.getByLabel('1080 × 1080 crop').inputValue(), rightHalf)
  await tab.getByRole('button', { name: 'Continue' }).click()
  await tab.getByRole('button', { name: 'Review' }).click()
  await tab.getByRole('button', { name: 'Make pictures' }).click()
  await tab.locator('dialog').waitFor({ state: 'hidden' })
  // Only the missing one was made.
  assert.deepEqual((await versions()).slice(0, 3).map(cut => cut.format), ['square', 'portrait', 'landscape'])
  assert.equal((await versions()).length, 7)

  // An edit starts with the shape it changes, and one press ticks them all.
  await tab.getByRole('button', { name: 'Edit as new version' }).first().click()
  await tab.getByRole('button', { name: 'Continue' }).click()
  assert.equal(await tab.getByLabel('Portrait').isChecked(), false)
  await tab.getByRole('button', { name: 'All three shapes' }).click()
  assert.equal(await tab.getByLabel('Portrait').isChecked(), true)
  await tab.locator('[name=shape-crop-square]:enabled').waitFor()
  assert.equal(await tab.getByLabel('1080 × 1080 crop').inputValue(), rightHalf)
  assert.equal(await tab.getByLabel('1080 × 1920 crop').inputValue(), '')
})

test('a square retry keeps every word and leaves the finished multiline cuts intact', async t => {
  const f = await fixture(t)
  await f.upgradeSchema()
  const { assetId, original } = await swatch(f.native)
  const made = async () => (await f.native('studio', {})).cuts.filter(c => c.id !== original.id)
  const tab = await screen(t, f)
  await tab.goto(origin + '/app?view=variants&source=' + assetId)
  await tab.getByRole('button', { name: 'Create version' }).click()
  const headline = tab.getByLabel('Headline'), words = ['One', 'small', 'step']
  await headline.fill(words.join('\n'))
  assert.equal(await headline.inputValue(), words.join('\n'))
  await tab.getByRole('button', { name: 'Continue' }).click()
  await tab.getByLabel('Accessible description').fill('A colour gradient')
  async function finish() {
    for (const name of ['Continue', 'Review', 'Make pictures'])
      await tab.getByRole('button', { name, exact: true }).click()
  }
  await finish()
  await tab.locator('dialog [role=alert]').filter({ hasText: /square/i }).waitFor()
  const finished = await made()
  assert.deepEqual(finished.map(c => c.format).sort(), ['landscape', 'portrait'])
  for (const cut of finished) assert.equal(cut.hook, words.join('\n'))
  await tab.getByRole('button', { name: 'Edit Headline' }).click()
  assert.equal(await headline.inputValue(), words.join('\n'))
  await headline.fill(words.join(' '))
  await tab.getByRole('button', { name: 'Continue' }).click()
  await finish()
  await tab.locator('dialog').waitFor({ state: 'hidden' })
  const [square, ...kept] = await made()
  assert.equal(square.format, 'square')
  assert.equal(square.hook, words.join(' '))
  assert.deepEqual(kept, finished)
})

test('an agent is told the shape, the text and how much has room', async t => {
  const { tool, token, upgradeSchema } = await fixture(t)
  await upgradeSchema()
  const { assetId } = await swatch(tool)
  const [{ id: briefId }] = (await tool('brand.get', {})).items
  const refused = await tool('variant.make', { assetId, briefId, channel: 'website', publisher: origin, purpose: 'Launch', territory: 'Worldwide',
    format: 'square', alt: 'Swatch', hook: 'Extraordinarily comprehensive colour documentation for professional photographers and printers' }, token, 'text_overflow')
  assert.equal(refused.field, 'hook')
  assert.match(refused.reason, /The square shape has no room for all of the headline\. Shorten it to about \d\d characters\./)
})
