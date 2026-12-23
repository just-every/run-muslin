import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { screen } from './studio-screen.mjs'
import { fixture, origin, swatch } from './studio-worker.mjs'

// Run after pnpm run build. A recorded permission never changes, so its form says before it is saved what no link can use.
test('Record permission says which audience and territory a link can use, before it is saved', async t => {
  const f = await fixture(t)
  await f.upgradeSchema()
  const { assetId } = await swatch(f.tool), tab = await screen(t, f), dialog = tab.locator('dialog'), label = text => dialog.getByLabel(text, { exact: true })
  const press = name => dialog.getByRole('button', { name, exact: true }).click()
  const shot = part => process.env.PERMISSION_SHOTS && tab.screenshot({ path: join(process.env.PERMISSION_SHOTS, part + '.png') })
  await tab.goto(`${origin}/app?view=rights&source=${assetId}`)
  await tab.getByRole('button', { name: 'Rights options' }).click()
  await tab.getByRole('button', { name: 'Record permission' }).click()
  for (const [name, value] of [['Rights holder', 'Example'], ['Exact terms', 'Show it to everyone.'], ['Document or evidence reference', 'Fixture letter']]) await label(name).fill(value)
  await press('Continue')
  await dialog.getByText('Public means everybody. Studio editors means people signed in to this studio.').waitFor()
  for (const [name, value] of [['Channels, such as website, organic', 'website'], ['Publisher', origin], ['Audience', 'Public, Everyone'], ['Purpose', 'Launch'], ['Territory', 'DE, Germany'], ['Permitted edits, such as crop, text', 'crop, text']]) await label(name).fill(value)
  await dialog.getByText('No link can be made for “Everyone”. If the terms allow everybody, write Public.').waitFor()
  await dialog.getByText('No link can be made for “Germany”.').waitFor()
  await shot('form')
  await tab.setViewportSize({ width: 390, height: 844 })
  await shot('form-phone')
  await tab.setViewportSize({ width: 1280, height: 900 })
  await press('Continue')
  await press('Review')
  // Other tools may still use it, so it is said once more and can be saved.
  assert.match(await dialog.locator('.review').innerText(), /Public, Everyone\s+Links of Muslin work only for Public[\s\S]+DE, Germany\s+Links of Muslin work only for Worldwide/)
  assert.equal(await dialog.getByRole('button', { name: 'Record evidence' }).isEnabled(), true)
  await dialog.getByRole('button', { name: 'Edit Audience' }).click()
  await label('Audience').fill('Public')
  await label('Territory').fill('Worldwide, DE')
  assert.equal(await dialog.locator('.fields').getByText('No link can be made').count(), 0)
  await press('Continue')
  await press('Review')
  await press('Record evidence')
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual((await f.tool('rights.check', { assetId, channel: 'website', publisher: origin, purpose: 'Launch', audience: 'Public', territory: 'DE' })).managedIssue, null)
})

test('a refused link says what to record or to ask, for an owner and for an agent', async t => {
  const f = await fixture(t)
  await f.upgradeSchema()
  const { assetId } = await swatch(f.tool), use = { channel: 'website', publisher: origin, purpose: 'Launch', territory: 'Worldwide' }
  await f.tool('rights.record_evidence', { assetId, holder: 'Example', terms: 'Show it to everyone.', evidence: 'Fixture letter', channels: ['website'], publishers: [origin], purposes: ['Launch'], audiences: ['Everyone'], territories: ['Worldwide'], edits: ['crop', 'text'] })
  const brief = await f.tool('brief.save', { brand: 'Example', product: 'Swatch', colour: '#691948', audience: 'Everyone', channel: 'website', purpose: 'Launch', claimEvidence: 'Fixture', hook: 'Spring colours', cta: 'See colours' }, undefined, undefined, 'everyone')
  const { id: cutId } = await f.tool('variant.make', { ...use, assetId, briefId: brief.id, format: 'landscape', alt: 'Swatch' }, undefined, undefined, 'everyone-cut')
  const response = await f.request('/api/studio/placement.publish', { body: { cutId, destination: 'Help page', controller: 'Sam' }, headers: { Cookie: f.cookie } }), { error } = await response.json()
  assert.match(error, /not for “Everyone”\. If the holder agrees, record a new permission with the audience Public, or ask the customer for it in a new request\. Then make the version again with that audience\./)
  assert.equal((await f.tool('rights.check', { ...use, assetId, audience: 'Everyone' })).managedIssue, error)
})
