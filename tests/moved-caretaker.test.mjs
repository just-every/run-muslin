import assert from 'node:assert/strict'
import test from 'node:test'
import { NAME, studio } from './ending-studio.mjs'
import { answered } from './studio-worker.mjs'

// Run after pnpm run build. Who looks after a place that came along from another tool, as an agent reads it after a customer took back a yes.
const csv = rows => [['id', 'name', 'email', 'testimonial', 'Looks after', 'Owner', 'Rating'], ...rows].map(row => row.map(cell => `"${cell}"`).join(',')).join('\n')
const use = destination => ({ id: destination, destination, observedState: 'live' })
const yes = { sourceId: 'mail', version: 1, action: 'publication', decision: 'allowed', authority: NAME, terms: 'Use it on your website' }

test('an agent reads who looks after a moved-in place only where the old record names them, and that it is not known elsewhere', async t => {
  const f = await studio(t, { MAIL_PROVIDER: 'none' })
  const mover = await f.authorize('mover', 'studio:read studio:edit studio:transfer studio:evidence:source'), narrow = await f.authorize('narrow', 'studio:read')
  const move = async (key, asOf, rows, items) => answered((await f.invoke('import.apply', { product: 'senja', sourceSet: 'wall', asOf, csv: csv(rows), items }, mover, key)).result)
  const overview = (key = mover) => f.tool('placement.find', { overview: true }, key)
  const row = (id, looksAfter, owner = '') => [id, NAME, id + '@customer.example', 'It paid for itself, says ' + id, looksAfter, owner, '5']
  const rows = [row('named', 'Kim Vale, web desk'), row('silent', '', 'Rights Example Ltd'), row('blank', 'n/a'), row('several', 'Bo Lind'), row('asked', '')]
  const { receipts } = await move('first', '2026-05-01T00:00:00Z', rows, [
    ...['named', 'silent', 'blank'].map(sourceId => ({ sourceId, uses: [use('Page ' + sourceId)], permissions: [yes] })),
    { sourceId: 'several', uses: [use('Page one'), use('Page two')], permissions: [yes] }, { sourceId: 'asked', uses: [use('Page asked')] }])
  assert.deepEqual(receipts.map(({ status }) => status), Array(5).fill('applied'))

  // The control: a copy that was recorded here has its own custodian, whatever moved in.
  const native = await f.customer('native', { organic: null })
  await f.post(await native.make('organic'))
  await native.withdraw('private_intake')
  for (const key of ['named', 'silent', 'blank', 'several']) await (await f.customer(key, { website: null })).withdraw('private_intake')

  const places = async () => {
    const { mustComeDown, unclear } = await overview()
    return Object.fromEntries([...mustComeDown, ...unclear].map(item => [item.place, item]))
  }
  const told = await places()
  assert.deepEqual([told.Bluesky.looksAfter, told.Bluesky.looksAfterFrom], ['Social desk', undefined])
  // Named by the old record, with the column, the tool and the day of the export it was read from.
  assert.equal(told['Page named'].looksAfter, 'Kim Vale, web desk')
  for (const part of ['Looks after', 'senja', '2026-05-01']) assert.ok(told['Page named'].looksAfterFrom.includes(part), part)
  // One name for a record with two places does not say which of them it is for.
  assert.deepEqual([told['Page one'].looksAfter, told['Page two'].looksAfter], ['Bo Lind', 'Bo Lind'])
  assert.notEqual(told['Page one'].looksAfterFrom, told['Page named'].looksAfterFrom)
  // Neither the customer, an owner of rights nor the old tool stands in for somebody nobody named.
  const unknown = ['Page silent', 'Page blank', 'Page asked'].map(place => told[place])
  assert.equal(new Set(unknown.map(({ looksAfter }) => looksAfter)).size, 1)
  for (const { looksAfter, looksAfterFrom, next } of unknown) {
    assert.ok(looksAfter)
    assert.doesNotMatch(looksAfter, new RegExp(`${NAME}|Rights Example|senja|n/a`, 'i'))
    assert.equal(looksAfterFrom, undefined)
    assert.doesNotMatch(next, /Rights Example/)
    assert.notEqual(next, told['Page named'].next)
  }
  // What else the old record holds is found by its ID, for a person to read.
  const { items } = await f.tool('asset.search', { imported: true, query: told['Page silent'].recordId }, mover)
  assert.deepEqual(items.map(({ imported }) => imported.otherColumns.map(({ column }) => column)), [['Owner', 'Rating']])

  // Without the scope for it neither the place nor the name is told, and it reads the same after a restart.
  const less = await overview(narrow)
  assert.equal(less.withheld, 6)
  assert.doesNotMatch(JSON.stringify(less), /Kim Vale|Bo Lind|Page named/)
  await f.start()
  assert.deepEqual(await places(), told)

  // A later export that names somebody else counts, and an earlier one does not bring the first name back.
  await move('later', '2026-06-01T00:00:00Z', [row('named', 'Ada Stone')])
  await move('earlier', '2026-04-01T00:00:00Z', [row('named', 'Kim Vale, web desk')])
  assert.equal((await places())['Page named'].looksAfter, 'Ada Stone')
  // The name goes with the record when that is erased.
  assert.equal((await f.native('proof.erase', { recordId: told['Page named'].recordId })).erased, true)
  assert.doesNotMatch(JSON.stringify(await overview()), /Ada Stone|Kim Vale|Page named/)
})
