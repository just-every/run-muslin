import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'

const cli = fileURLToPath(new URL('./cli.ts', import.meta.url))
const box = (x, y, width, height) => ({ x, y, width, height })
const source = revision => ({ file: revision + '.png', kind: 'image', revision, origin: 'company' })

test('inspect a family, check the actual caption and button, and find a crop to fix after replacement', t => {
  const root = mkdtempSync(join(tmpdir(), 'muslin-layouts-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const [id, width, height] of [['blue', 320, 180], ['green', 224, 144]]) {
    const image = new PNG({ width, height })
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const mark = x >= 40 && x < 60 && y >= 70 && y < 90
      image.data.set(mark ? [255, 32, 16, 255] : id === 'blue' ? [0, 0, 180, 255] : [0, 180, 0, 255], (y * width + x) * 4)
    }
    writeFileSync(join(root, id + '.png'), PNG.sync.write(image))
  }
  const sizes = [{ width: 320, height: 180 }, { width: 180, height: 180 }, { width: 180, height: 320 }]
  const edit = {
    version: 1, project: 'paper', revision: 'one', sources: { fold: source('blue'), end: source('green') },
    scenes: [
      { id: 'open', durationMs: 200, shot: { source: 'fold', important: [box(40, 70, 20, 20)] } },
      { id: 'close', durationMs: 200, shot: { source: 'end', fit: 'contain' } },
    ],
    captions: [{ text: 'One fold', range: { startMs: 0, endMs: 200 } }],
    destinations: { panel: { channel: 'Panel', sizes, formats: ['png'] } },
    variants: ['wide', 'square', 'tall'].map((id, i) => ({
      id, ...sizes[i], destination: 'panel', outputs: ['png'], previewMs: 200, stillMs: 160,
      cta: { text: 'Open', url: 'https://example.invalid', box: box(0.1, 0.77, 0.8, 0.18), background: '#880033' },
      framing: i === 2 ? { open: { crop: box(0, 0, 100, 180) } } : { open: { fit: 'contain' } },
    })),
  }
  function run(expected, operation, ...args) {
    writeFileSync(join(root, 'edit.json'), JSON.stringify(edit))
    const result = spawnSync(process.execPath, ['--experimental-strip-types', cli, operation, 'edit.json', ...args],
      { cwd: root, encoding: 'utf8', timeout: 30_000 })
    assert.ifError(result.error)
    assert.equal(result.status, expected, result.stderr)
    return JSON.parse(result.stdout)
  }

  const family = run(0, 'inspect').variants
  assert.deepEqual(family.map(v => v.variant), ['wide', 'square', 'tall'])
  const tall = family[2]
  assert.deepEqual(tall.selections.map(s => [s.file, s.atMs, s.sources]),
    [['preview.png', 200, { end: 'green' }], ['still.png', 160, { fold: 'blue' }]])
  const receipt = run(0, 'render', 'tall', 'first')
  assert.deepEqual(receipt.artifacts.map(a => a.uses), tall.selections.map(s => s.uses))
  assert.deepEqual(receipt.placement, tall.placement)
  assert.equal(receipt.placement.overlaps, undefined)
  const region = name => receipt.placement.regions.find(r => r.element === name).box
  const caption = region('captions[0]'), button = region('cta')
  assert.ok(caption.y + caption.height <= button.y || button.y + button.height <= caption.y)
  const original = readFileSync(join(root, 'first/still.png'))
  const image = PNG.sync.read(original)
  const pixel = (x, y) => [...image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 3)]
  assert.ok(pixel(90, 140)[0] > 220, 'the red mark survived portrait framing')
  assert.ok(pixel(button.x + 4, button.y + 4)[0] > 100, 'the caption did not hide the button')
  assert.ok(pixel(caption.x + 2, caption.y + 2).every(value => value < 30), 'caption background is in its reported band')

  // The same button can hide the mark in the opening shot but leave the next one clear.
  const portrait = edit.variants[2]
  edit.variants[2] = { ...portrait, previewMs: 160, cta: { ...portrait.cta, box: box(0.1, 0.35, 0.8, 0.18) } }
  const review = run(0, 'preview', 'tall', 'covered')
  assert.deepEqual(review.placement.overlaps, [
    { elements: ['cta', 'scene.open.shot.important[0]'], range: { startMs: 0, endMs: 200 } },
  ])
  const warning = PNG.sync.read(readFileSync(join(root, 'covered/preview.png')))
  const covered = review.placement.regions.find(r => r.element === 'cta').box
  const edge = ((covered.y + 1) * warning.width + covered.x + 4) * 4
  assert.ok(warning.data[edge] > 220 && warning.data[edge + 1] < 100, 'the overlapping button is outlined in red')
  edit.variants[2] = portrait

  edit.revision = 'two'
  edit.sources.fold = source('green')
  const revised = run(1, 'inspect').variants
  assert.deepEqual(revised.slice(0, 2).map(v => v.selections[1].sources.fold), ['green', 'green'])
  assert.match(revised[2].error.message, /tall.*fold.*green.*224 × 144.*framing.open/)
  edit.variants[2].framing.open.crop.height = 144
  const fixed = run(0, 'render', 'tall', 'second')
  assert.equal(fixed.sources.fold.revision, 'green')
  assert.notDeepEqual(readFileSync(join(root, 'second/still.png')), original)
  assert.deepEqual(readFileSync(join(root, 'first/still.png')), original)
})
