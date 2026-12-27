import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ff } from './local.ts'
import type { Asset } from './local.ts'
import { checkTextOverlaps, placeCaption, type Plan, type Text, type Visual } from './plan.ts'
import { visibleGuide } from './layout.ts'
import type { Range, Rect } from '../../src/studio/media/types.ts'
import { requireValue } from '../../src/studio/media/validate.ts'

const seconds = (ms: number) => (ms / 1000).toFixed(3)
const color = (hex: string) => hex.replace('#', '0x')
const rect = ({ x, y, width, height }: Rect) => `x=${x}:y=${y}:w=${width}:h=${height}`
const active = (range: Range, t: number) => range.startMs <= t && t < range.endMs
const clock = (fps: number) => `settb=1/${fps},setpts=N`

function enabled({ startMs, endMs }: Range, fps: number): string {
  const frame = `round(t*${fps})`
  return `:enable='gte(${frame},${Math.ceil(startMs * fps / 1000)})*lt(${frame},${Math.ceil(endMs * fps / 1000)})'`
}

function box(bounds: Rect, fill: string, border = 'fill'): string {
  return `drawbox=${rect(bounds)}:color=${color(fill)}:t=${border}`
}

const sourceText = (text: Text, index: number) => [
  'drawtext=expansion=none',
  text.font ? `fontfile=${text.font.input}` : 'font=sans-serif',
  `textfile=text-${index}.txt`,
  `fontsize=${text.size}`,
  `fontcolor=${color(text.style.color ?? '#ffffff')}`,
].join(':')

const padding = (text: Text) => Math.ceil(text.size / 5)

export async function measureText(plan: Plan, work: string, signal: AbortSignal): Promise<void> {
  if (!plan.text.length) return
  const measures = plan.text.map((text, index) => {
    const marker = (index * 2 + 1) * 1_000_000
    return `${sourceText(text, index)}:x='0*print(${marker}+text_w)':y='0*print(${marker + 1_000_000}+text_h)'`
  })
  await Promise.all(plan.text.map((text, index) =>
    writeFile(join(work, `text-${index}.txt`), text.style.text, { flag: 'wx', signal })))
  const { stderr } = await ff('ffmpeg', [
    '-hide_banner', '-loglevel', 'repeat+info', '-nostdin', '-nostats', '-xerror', '-filter_threads', '1',
    '-f', 'lavfi', '-i', 'color=s=16x16:r=1:d=1', '-vf', measures.join(','), '-frames:v', '1', '-f', 'null', '-',
  ], work, signal, 'Cannot measure the overlay text')
  requireValue(!/could not load font/i.test(stderr), 'Cannot load a supplied overlay font', 'INVALID_SOURCE')
  const values = new Map<number, number>()
  for (const line of stderr.split('\n')) {
    if (!/^\d+\.\d+$/.test(line)) continue
    const value = Number(line)
    const marker = Math.floor(value / 1_000_000)
    values.set(marker, value - marker * 1_000_000)
  }
  for (const [index, text] of plan.text.entries()) {
    const width = values.get(index * 2 + 1)
    const height = values.get(index * 2 + 2)
    requireValue(width !== undefined && height !== undefined, `Cannot measure ${text.element}`, 'TEXT_MEASUREMENT_FAILED')
    const margin = padding(text) * 2
    if (width + margin > text.box.width || height + margin > text.box.height) {
      plan.placement.issues.push({ code: 'TEXT_OVERFLOW', element: text.element,
        message: `Text needs ${Math.ceil(width + margin)} × ${Math.ceil(height + margin)} pixels in its ${text.box.width} × ${text.box.height} box` })
    } else if (text.element.startsWith('captions[')) {
      placeCaption(plan, text, Math.ceil(height + margin))
    }
  }
  checkTextOverlaps(plan)
}

function drawText(text: Text, index: number, fps: number): string {
  const { x, y, width, height } = text.box
  const { align = 'center', background } = text.style
  const when = enabled(text.range, fps)
  const left = { left: `${x + padding(text)}`, center: `${x}+(${width}-text_w)/2`, right: `${x + width - padding(text)}-text_w` }
  const paint = `${sourceText(text, index)}:x='${left[align]}':y='${y}+(${height}-text_h)/2'${when}`
  return background ? `${box(text.box, background)}${when},${paint}` : paint
}

export async function renderMedia(plan: Plan, work: string, signal: AbortSignal, previewOnly: boolean): Promise<void> {
  const inputs: string[] = []
  const filters: string[] = []
  const { fps, size: { width, height }, durationMs } = plan
  const frames = (ms: number) => ms * fps / 1000
  const includeVideo = !previewOnly && plan.variant.outputs.includes('mp4')
  const includeStill = !previewOnly && plan.variant.outputs.includes('png')
  let inputCount = 0
  let nextLabel = 0
  const label = () => `l${nextLabel++}`
  const input = (asset: Asset, stream: number) => {
    requireValue(asset.format, `Source ${asset.id} has no media format`, 'INVALID_SOURCE')
    inputs.push('-threads', '2', '-protocol_whitelist', 'file', '-f', asset.format, '-i', asset.input)
    return `[${inputCount++}:${stream}]`
  }

  function visual(item: Visual, index: string, animate: boolean): string {
    const { asset, geometry: { crop, target }, trim, redactions } = item
    const graph = []
    if (trim) {
      graph.push(`trim=start=${seconds(trim.startMs)}:end=${seconds(trim.endMs)}`,
        `setpts=PTS-${seconds(trim.startMs)}/TB`, `fps=${fps}:start_time=0:round=up`,
        'tpad=stop=-1:stop_mode=clone')
    } else {
      graph.push('trim=end_frame=1')
      if (animate) graph.push('loop=loop=-1:size=1:start=0')
    }
    graph.push(clock(fps))
    if (animate) graph.push(`trim=end_frame=${frames(item.range.endMs)}`)
    graph.push('format=yuva444p')
    if (asset.size!.width !== asset.encodedSize!.width || asset.size!.height !== asset.encodedSize!.height) {
      graph.push(`scale=${asset.size!.width}:${asset.size!.height}:flags=lanczos`)
    }
    for (const redaction of redactions ?? []) {
      graph.push(`${box(redaction.box, '#000000')}:replace=1${enabled(redaction.range, fps)}`)
    }
    graph.push(`crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}:exact=1`,
      `scale=${target.width}:${target.height}:flags=lanczos`, 'setsar=1')
    filters.push(`${input(asset, asset.video!.index)}${graph.join(',')}[${index}]`)
    return index
  }

  const sceneLabels = plan.scenes.map(scene => {
    let result = label()
    filters.push(`color=c=${color(scene.background)}:s=${width}x${height}:r=${fps}:d=${seconds(scene.durationMs)},format=yuv444p[${result}]`)
    for (const item of [...(scene.shot ? [scene.shot] : []), ...scene.graphics]) {
      const isShot = item === scene.shot
      const source = visual(item, label(), isShot)
      const out = label()
      const target = item.geometry.target
      const timing = isShot ? ':shortest=1' : enabled(item.range, fps)
      filters.push(`[${result}][${source}]overlay=x=${target.x}:y=${target.y}:format=yuv444${timing}[${out}]`)
      result = out
    }
    return `[${result}]`
  })
  const joined = sceneLabels.length > 1 ? `concat=n=${sceneLabels.length}:v=1:a=0,` : ''
  const text = plan.text.map((text, index) => drawText(text, index, fps))
  filters.push(`${sceneLabels.join('')}${joined}${clock(fps)}${text.length ? `,${text.join(',')}` : ''}[movie]`)
  filters.push(`[movie]split=${includeStill ? '3[main][preview][still]' : '2[main][preview]'}`)

  const guide = [box(plan.placement.safeArea, '#00e5ff', '2')]
  const conflicting = new Set(plan.placement.issues.map(issue => issue.element))
  for (const { elements, range } of plan.placement.overlaps ?? []) {
    if (active(range, plan.previewMs)) for (const element of elements) conflicting.add(element)
  }
  for (const region of plan.placement.regions) {
    if (active(region.range, plan.previewMs)) {
      const conflict = conflicting.has(region.element)
      const bounds = region.clipped ? visibleGuide(region.box, plan.size) : region.box
      guide.push(box(bounds, conflict ? '#ff3344' : '#4cff69', conflict ? '3' : '1'))
    }
  }
  filters.push(`[preview]select='eq(n,${frames(plan.previewMs)})',format=rgb24,${guide.join(',')}[preview_png]`)
  if (includeStill) filters.push(`[still]select='eq(n,${frames(plan.stillMs)})'[still_png]`)

  if (includeVideo && plan.audio.length) {
    const tracks = plan.audio.map(({ asset, range, trim, volume }, index) => {
      const track = `audio${index}`
      filters.push(`${input(asset, asset.audio!.index)}aresample=48000:async=1:first_pts=0,`
        + `atrim=start_sample=${trim.startMs * 48}:end_sample=${trim.endMs * 48},asetpts=N/SR/TB,`
        + `aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${volume},adelay=${range.startMs * 48}S:all=1[${track}]`)
      return `[${track}]`
    })
    filters.push(`anullsrc=r=48000:cl=stereo:d=${seconds(durationMs)}[silence]`)
    filters.push(`[silence]${tracks.join('')}amix=inputs=${tracks.length + 1}:duration=first:normalize=0[audio]`)
  }

  await writeFile(join(work, 'graph.txt'), filters.join(';\n'), { flag: 'wx', signal })
  const png = (stream: string, output: string) =>
    ['-map', stream, '-frames:v', '1', '-fps_mode', 'passthrough', '-c:v', 'png', '-pix_fmt', 'rgb24',
      '-threads', '1', '-map_metadata', '-1', '-f', 'image2', '-update', '1', output]
  const audio = plan.audio.length ? ['-map', '[audio]', '-c:a', 'aac', '-b:a', '192k'] : []
  const output = includeVideo
    ? ['-map', '[main]', ...audio, '-r', String(fps), '-fps_mode', 'cfr', '-c:v', 'libx264', '-threads', '2', '-preset', 'fast',
      '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-map_metadata', '-1', '-map_chapters', '-1', 'bundle/video.mp4']
    : ['-map', '[main]', '-fps_mode', 'passthrough', '-f', 'null', '-']
  const { stdout } = await ff('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-nostats', '-n', '-xerror', '-abort_on', 'empty_output_stream',
    '-progress', 'pipe:1', '-filter_complex_threads', '2',
    ...inputs, '-filter_complex_script', 'graph.txt', ...output,
    ...png('[preview_png]', 'bundle/preview.png'),
    ...(includeStill ? png('[still_png]', 'bundle/still.png') : []),
  ], work, signal, 'Cannot compose the selected variant')
  const renderedFrames = Number([...stdout.matchAll(/^frame=(\d+)$/gm)].at(-1)?.[1])
  requireValue(renderedFrames === frames(durationMs),
    `FFmpeg rendered ${renderedFrames} of ${frames(durationMs)} requested frames`, 'FRAME_COUNT_MISMATCH')
}

function timestamp(ms: number): string {
  const clock = [Math.floor(ms / 3_600_000), Math.floor(ms / 60_000) % 60, Math.floor(ms / 1000) % 60]
  return `${clock.map(value => String(value).padStart(2, '0')).join(':')}.${String(ms % 1000).padStart(3, '0')}`
}

export function webVtt({ captions }: Plan): string {
  const cues = captions.map(({ range, text }, index) => {
    const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    return `${index + 1}\n${timestamp(range.startMs)} --> ${timestamp(range.endMs)}\n${escaped}\n\n`
  })
  return `WEBVTT\n\n${cues.join('')}`
}
