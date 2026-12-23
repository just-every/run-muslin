import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPortability } from '@runeditrun/rer/modules/portability'
import { exportArchive } from '@runeditrun/rer/modules/portability/files'
import { wholeRestores } from '../scripts/installer/backups.mjs'
import { commandAdapter } from '../scripts/installer/local.mjs'
import policy from '../src/studio/portability.json' with { type: 'json' }
import { fixture, swatch } from './studio-worker.mjs'

test('an older backup is not put together with a later one once somebody was erased between them', async t => {
  const f = await fixture(t), other = await fixture(t)
  for (const studio of [f, other]) await studio.upgradeSchema()
  const root = await mkdtemp(join(tmpdir(), 'muslin-restore-'))
  t.after(() => rm(root, { recursive: true }))
  const save = async (studio, name) => {
    await exportArchive(await createPortability({ db: studio.storage(), policy }), join(root, name), [])
    return join(root, name)
  }
  const gone = await swatch(f.tool, {}, 50), kept = await swatch(f.tool, {}, 80)
  const first = await save(f, 'first.rer')
  await kept.withdraw(kept.grant.id)
  const stopped = await save(f, 'stopped.rer')
  await f.native('proof.erase', { assetId: gone.assetId })
  const erased = await save(f, 'erased.rer'), again = await save(f, 'again.rer')
  const elsewhere = await save(other, 'elsewhere.rer')
  const before = (await readdir(root)).sort()

  // The command a person runs refuses before it opens or makes a database, and says what to do.
  for (const path of [first, stopped]) await assert.rejects(commandAdapter.portability.import({ root, target: 'local', path, journal: erased }), error => {
    assert.deepEqual([error.code, error.exitCode], ['restore_refused', 4])
    assert.match(error.message, /erasure_epoch.*Nothing was changed.*Import the later backup alone.*stop list/s)
    return true
  })
  assert.deepEqual((await readdir(root)).sort(), before)

  // Every other restore goes on to the shared command as it was asked for.
  const seen = [], restores = wholeRestores({ legacyRecovery: true, import: async context => (seen.push(context), 'restored') })
  assert.equal(restores.legacyRecovery, true)
  const damaged = join(root, 'damaged.rer')
  await writeFile(damaged, '{"kind":')
  const asked = [{ path: first }, { path: erased }, { path: first, journal: stopped }, { path: erased, journal: again },
    { path: erased, journal: first }, { path: first, journal: elsewhere }, { path: first, journal: damaged }]
  for (const context of asked) assert.equal(await restores.import(context), 'restored')
  assert.deepEqual(seen, asked)
})
