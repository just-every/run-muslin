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
  const brief = await tool('brief.save', { brand: 'Tidewater', product: 'Planner', colour: '#14342b', hook: 'Every crew covered',
    cta: 'See the planner', audience: 'Public', channel: 'website', purpose: 'Launch', claimEvidence: 'Planner page' })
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
