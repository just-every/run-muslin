import assert from 'node:assert/strict'
import test from 'node:test'
import { said, stops, studio } from './ending-studio.mjs'
import { origin, swatch } from './studio-worker.mjs'

// Run after pnpm run build. Which ends the owner and their agent hear of, when many come together or something changes in between.
const own = { purposes: ['Launch'], audiences: ['Public'], territories: ['Worldwide'], publishers: [origin], edits: ['crop', 'text'], holder: 'Example', terms: 'Website', evidence: 'Fixture terms' }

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
