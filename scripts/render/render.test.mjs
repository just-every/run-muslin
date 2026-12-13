import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('./cli.ts', import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'muslin-render-test-'))
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const box = (x, y, width, height) => ({ x, y, width, height })
const range = (startMs, endMs) => ({ startMs, endMs })
const formats = ['mp4', 'png', 'vtt']
const safeArea = { left: 0.05, top: 0.05, right: 0.05, bottom: 0.05 }

function ffmpeg(...args) {
  return execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-filter_threads', '1', ...args], {
    cwd: root, timeout: 15_000, maxBuffer: 12 * 1024 ** 2,
  })
}

function probe(path) {
  return JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', path],
    { cwd: root, timeout: 10_000, encoding: 'utf8' })).streams
}

const source = (file, kind, extras = {}) => ({ file, kind, revision: 'r1', origin: 'company', ...extras })
const title = (text, bounds, background = '#101010') => ({ text, box: bounds, size: 12, background })
const variant = (id, width, height, extra = {}) => ({
  id, destination: id, width, height, outputs: formats, stillMs: 400, previewMs: 400,
  hook: title(`${id} hook`, box(0.12, 0.06, 0.76, 0.14)),
  cta: { ...title('Try the demo', box(0.18, 0.78, 0.64, 0.15)), url: 'https://example.invalid/demo' },
  disclosures: [title('Edited for length', box(0.12, 0.21, 0.76, 0.16))], ...extra,
})

function timeline() {
  return {
    version: 1, project: 'fake-demo', revision: 'r1',
    sources: {
      first: source('first step.mp4', 'video', {
        sha256: hash(readFileSync(join(root, 'first step.mp4'))),
        origin: 'product-capture',
        use: { rightsRefs: ['test-grant-v1'], destinations: ['web', 'feed', 'story'], restrictions: ['demo only'],
          disclosures: ['Edited for length'] },
      }),
      next: source('next.mp4', 'video', { origin: 'product-capture' }),
      mark: source('mark.png', 'image'),
      tone: source('tone.wav', 'audio'),
      transcript: source('original.vtt', 'transcript'),
    },
    scenes: [
      { id: 'intro', durationMs: 800, shot: { source: 'first', startMs: 400, zoom: 1.15, fit: 'cover', volume: 0.5,
        important: [box(185, 84, 20, 20)], redactions: [{ rect: box(128, 60, 50, 62), range: range(160, 600) }] },
      graphics: [{ source: 'mark', box: box(0.78, 0.4, 0.1, 0.16), range: range(200, 560) }] },
      { id: 'step-two', durationMs: 400, shot: { source: 'next', fit: 'contain' },
        text: [title('Step two', box(0.12, 0.4, 0.76, 0.14))] },
    ],
    audio: [{ source: 'tone', startMs: 93, range: range(820, 1035), volume: 0.3 }],
    captions: [{ range: range(333, 591), text: "Edited <words> & % ' :\nSecond line",
      original: { source: 'first', range: range(420, 770), text: 'Private original wording', transcript: 'transcript' } }],
    destinations: {
      web: { channel: 'Website demo', sizes: [{ width: 320, height: 180 }], formats, safeArea },
      feed: { channel: 'Square feed', sizes: [{ width: 240, height: 240 }], formats, safeArea },
      story: { channel: 'Portrait story', sizes: [{ width: 180, height: 320 }], formats, safeArea },
    },
    variants: [
      variant('web', 320, 180, { altText: 'A synthetic product card' }),
      variant('feed', 240, 240),
      variant('story', 180, 320, {
        hook: title('Story edit', box(0.12, 0.06, 0.76, 0.14)),
        framing: { intro: { crop: box(70, 0, 220, 180), zoom: 1, fit: 'cover' } },
      }),
    ].map(item => ({ ...item, captionStyle: { box: box(0.06, 0.61, 0.88, 0.16), size: 10, background: '#111111' } })),
  }
}

function run(document, operation, id, output) {
  const path = join(root, 'timeline.json')
  writeFileSync(path, JSON.stringify(document))
  const result = spawnSync(process.execPath, ['--experimental-strip-types', cli, operation, path, id,
    ...(output ? [join(root, output)] : []), '--source-root', root], { encoding: 'utf8', timeout: 30_000 })
  assert.ifError(result.error)
  if (result.status !== 0) return { error: JSON.parse(result.stderr), status: result.status }
  return { manifest: JSON.parse(result.stdout) }
}

function render(document, id, output, operation = 'render') {
  const result = run(document, operation, id, output)
  assert.equal(result.error, undefined, JSON.stringify(result.error))
  return result.manifest
}

function image(path, width, time) {
  const rgb = ffmpeg(...(time === undefined ? [] : ['-ss', String(time)]),
    '-i', path, '-frames:v', '1', '-c:v', 'rawvideo', '-threads', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-')
  return (x, y) => [...rgb.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)]
}

function color(pixel, expected, threshold = 33) {
  assert.equal(pixel.length, 3)
  assert.ok(pixel.every((channel, i) => Math.abs(channel - expected[i]) <= threshold), `${pixel} vs ${expected}`)
}

before(() => {
  ffmpeg('-f', 'lavfi', '-i', "color=red:s=320x180:r=25:d=1.60,drawbox=c=lime:t=fill:enable='lt(t,0.4)'",
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1.60',
    '-c:v', 'libx264', '-threads', '1', '-c:a', 'aac', '-shortest', 'first step.mp4')
  for (const [file, fill] of [['next.mp4', 'blue'], ['replacement.mp4', 'yellow']]) {
    ffmpeg('-f', 'lavfi', '-i', `color=${fill}:s=320x180:r=25:d=0.80`, '-c:v', 'libx264', '-threads', '1', file)
  }
  ffmpeg('-f', 'lavfi', '-i', 'color=black@0:s=32x32,format=rgba,drawbox=x=8:y=8:w=16:h=16:c=yellow:t=fill:replace=1',
    '-frames:v', '1', '-threads', '1', '-update', '1', 'mark.png')
  ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=0.60', 'tone.wav')
  writeFileSync(join(root, 'original.vtt'), 'WEBVTT\n\n00:00:00.420 --> 00:00:00.770\nPrivate original wording\n')
})
after(() => rmSync(root, { recursive: true, force: true }))

test('renders a timed edit, revises the second shot, and keeps originals and the first bundle', { timeout: 80_000 }, () => {
  const edit = timeline()
  const manifest = render(edit, 'web', 'initial')
  const [video, audio] = probe('initial/video.mp4')
  assert.deepEqual([video.codec_name, video.width, video.height, video.nb_frames, video.duration], ['h264', 320, 180, '30', '1.200000'])
  assert.deepEqual([audio.codec_name, audio.sample_rate, audio.duration], ['aac', '48000', '1.200000'])
  const still = image('initial/still.png', 320)
  color(still(152, 80), [0, 0, 0])
  color(still(224, 82), [255, 0, 0])
  color(still(263, 86), [255, 255, 0])
  color(still(253, 78), [255, 0, 0])
  color(still(22, 119), [17, 17, 17])
  color(image('initial/video.mp4', 320, 0.12)(152, 80), [255, 0, 0])
  color(image('initial/video.mp4', 320, 0.16)(152, 80), [0, 0, 0])
  color(image('initial/video.mp4', 320, 0.2)(263, 86), [255, 255, 0])
  color(image('initial/video.mp4', 320, 0.32)(22, 119), [255, 0, 0])
  color(image('initial/video.mp4', 320, 0.36)(22, 119), [17, 17, 17])
  color(image('initial/video.mp4', 320, 0.56)(263, 86), [255, 0, 0])
  color(image('initial/video.mp4', 320, 0.6)(152, 80), [255, 0, 0])
  color(image('initial/video.mp4', 320, 0.8)(35, 100), [0, 0, 255])
  const pcm = ffmpeg('-i', 'initial/video.mp4', '-map', '0:a', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 's16le', '-')
  const mean = (start, end) => {
    let magnitude = 0
    for (let i = start * 48; i < end * 48; i++) magnitude += Math.abs(pcm.readInt16LE(i * 2))
    return magnitude / ((end - start) * 48)
  }
  assert.ok(mean(150, 300) > 300)
  assert.ok(mean(900, 1000) > 300)
  assert.ok(mean(1120, 1180) < 10)
  assert.equal(readFileSync(join(root, 'initial/captions.vtt'), 'utf8'),
    "WEBVTT\n\n1\n00:00:00.333 --> 00:00:00.591\nEdited &lt;words&gt; &amp; % ' :\nSecond line\n\n")
  assert.deepEqual(manifest.uses.find(use => use.role === 'shot').original, range(400, 1200))
  assert.deepEqual(manifest.uses.find(use => use.role === 'audio').original, range(93, 308))
  assert.deepEqual(manifest.uses.find(use => use.role === 'caption-evidence').original, range(420, 770))
  assert.equal(manifest.timelineSha256, hash(readFileSync(join(root, 'timeline.json'))))
  assert.equal(manifest.sources.first.sha256, edit.sources.first.sha256)
  assert.equal(manifest.sources.first.origin, 'product-capture')
  assert.equal(manifest.altText, 'A synthetic product card')
  assert.deepEqual(manifest.disclosures, ['Edited for length'])
  assert.ok(!JSON.stringify(manifest).includes('Private original wording'))
  for (const artifact of manifest.artifacts) {
    const bytes = readFileSync(join(root, 'initial', artifact.file))
    assert.deepEqual([artifact.bytes, artifact.sha256], [bytes.length, hash(bytes)])
  }
  const delivered = readFileSync(join(root, 'initial/video.mp4'))
  const revised = timeline()
  revised.revision = 'r2'
  revised.sources.next = source('replacement.mp4', 'video', { revision: 'r2', origin: 'product-capture' })
  const replacement = render(revised, 'web', 'revised')
  assert.equal(replacement.sources.next.revision, 'r2')
  color(image('revised/video.mp4', 320, 0.8)(35, 100), [255, 255, 0])
  assert.equal(run(revised, 'render', 'web', 'initial').error?.code, 'OUTPUT_EXISTS')
  assert.deepEqual(readFileSync(join(root, 'initial/video.mp4')), delivered)
})

test('renders independent variants and previews placement conflicts without deliverable files', { timeout: 80_000 }, () => {
  const edit = timeline()
  const feed = render(edit, 'feed', 'square')
  const story = render(edit, 'story', 'portrait')
  const square = probe('square/still.png')[0]
  const portrait = probe('portrait/still.png')[0]
  assert.deepEqual([square.width, square.height, portrait.width, portrait.height], [240, 240, 180, 320])
  assert.equal(feed.destination.channel, 'Square feed')
  assert.equal(story.destination.channel, 'Portrait story')
  assert.equal(story.hook.text, 'Story edit')
  assert.equal(story.cta.url, 'https://example.invalid/demo')
  assert.notDeepEqual(feed.placement.regions.find(region => region.element.endsWith('important[0]')).box,
    story.placement.regions.find(region => region.element.endsWith('important[0]')).box)
  const saved = hash(readFileSync(join(root, 'square/still.png')))
  const portraitEdit = timeline()
  portraitEdit.revision = 'r3'
  portraitEdit.variants[2].hook.text = 'Portrait v2'
  portraitEdit.variants[2].framing.intro.crop.x += 5
  const newStory = render(portraitEdit, 'story', 'portrait-r3')
  assert.equal(newStory.hook.text, 'Portrait v2')
  assert.notEqual(story.artifacts.find(item => item.role === 'still').sha256, newStory.artifacts.find(item => item.role === 'still').sha256)
  assert.equal(saved, hash(readFileSync(join(root, 'square/still.png'))))
  const reopened = render(portraitEdit, 'feed', 'square-r3')
  assert.deepEqual(reopened.artifacts.map(item => item.sha256), feed.artifacts.map(item => item.sha256))

  edit.variants[2].hook = title('Oversize text in a narrow box', box(0, 0.07, 0.08, 0.1))
  edit.variants[2].framing.intro.crop = box(0, 0, 100, 180)
  edit.destinations.story.formats = ['png']
  edit.destinations.story.sizes = [{ width: 200, height: 320 }]
  const inspected = run(edit, 'inspect', 'story').manifest
  assert.deepEqual(new Set(inspected.placement.issues.map(issue => issue.code)),
    new Set(['DESTINATION_SIZE', 'DESTINATION_FORMAT', 'SAFE_AREA', 'CONTENT_CROPPED', 'TEXT_OVERFLOW']))
  assert.equal(run(edit, 'render', 'story', 'blocked').error?.code, 'PLACEMENT_CONFLICT')
  const preview = render(edit, 'story', 'private-preview', 'preview')
  assert.deepEqual(readdirSync(join(root, 'private-preview')).sort(), ['manifest.json', 'preview.png'])
  assert.equal(preview.artifacts[0].role, 'placement-preview')
  assert.equal(probe('private-preview/preview.png')[0].codec_name, 'png')
  edit.sources.first.use.destinations = ['web']
  assert.equal(run(edit, 'preview', 'story', 'blocked').error?.code, 'SOURCE_USE_BLOCKED')
  edit.sources.first.use.destinations = ['story']
  edit.variants[2].disclosures = []
  assert.equal(run(edit, 'preview', 'story', 'blocked').error?.code, 'DISCLOSURE_REQUIRED')
  edit.variants[2].disclosures = timeline().variants[2].disclosures
  edit.sources.first.sha256 = '0'.repeat(64)
  assert.equal(run(edit, 'preview', 'story', 'blocked').error?.code, 'SOURCE_DIGEST')
  symlinkSync(cli, join(root, 'outside.mp4'))
  edit.sources.first.file = 'outside.mp4'
  assert.equal(run(edit, 'preview', 'story', 'blocked').error?.code, 'INVALID_SOURCE')
  edit.sources.first.file = 'broken.mp4'
  delete edit.sources.first.sha256
  writeFileSync(join(root, 'broken.mp4'), 'corrupt synthetic original')
  assert.equal(run(edit, 'preview', 'story', 'blocked').error?.code, 'MEDIA_PROCESS_FAILED')
  assert.ok(!readdirSync(root).some(path => path === 'blocked' || path.includes('render-lock') || path.startsWith('.muslin-render-')))
})

test('renders a still-only card with a local image and writes no video or timed text', { timeout: 30_000 }, () => {
  const edit = {
    version: 1, project: 'static-demo', revision: 'r1', fps: 30,
    sources: { mark: source('mark.png', 'image') },
    scenes: [
      { id: 'first', durationMs: 100, background: '#ff0000', shot: { source: 'mark' } },
      { id: 'second', durationMs: 100, background: '#0000ff', shot: { source: 'mark', fit: 'contain' } },
    ],
    destinations: { web: { channel: 'Static web', sizes: [{ width: 160, height: 100 }], formats: ['png'] } },
    variants: [{ id: 'card', destination: 'web', width: 160, height: 100, outputs: ['png'], stillMs: 100 }],
  }
  const receipt = render(edit, 'card', 'still-bundle')
  assert.deepEqual(readdirSync(join(root, 'still-bundle')).sort(), ['manifest.json', 'preview.png', 'still.png'])
  assert.equal(receipt.frames, 6)
  const still = image('still-bundle/still.png', 160)
  color(still(80, 50), [255, 255, 0])
  color(still(12, 12), [0, 0, 255])
  const stillInfo = receipt.artifacts.find(item => item.role === 'still')
  assert.equal(stillInfo.atMs, 100)
  assert.deepEqual(stillInfo.uses.map(index => receipt.uses[index].element), ['scene.second.shot'])
})
