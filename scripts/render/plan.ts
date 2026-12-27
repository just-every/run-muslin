import { captionBand, contains, geometry, intersects, pixels, project, whole } from './layout.ts'
import type { Geometry } from './layout.ts'
import { checkRange, Sources } from './local.ts'
import type { Asset } from './local.ts'
import { RenderError, requireValue } from '../../src/studio/media/validate.ts'
import type { Caption, Destination, Graphic, Placement, Range, Rect, Redaction, Size, TextLayer, Timeline, Use, Variant } from '../../src/studio/media/types.ts'

export type Text = {
  element: string
  range: Range
  box: Rect
  style: TextLayer
  font?: Asset
  size: number
}
export type Visual = {
  asset: Asset
  geometry: Geometry
  range: Range
  trim?: Range
  redactions?: { box: Rect; range: Range }[]
}
export type Audio = {
  asset: Asset
  range: Range
  trim: Range
  volume: number
}
export type PlannedScene = { durationMs: number; background: string; shot?: Visual; graphics: Visual[] }
export type Plan = {
  variant: Variant
  destination: Destination
  size: Size
  fps: number
  durationMs: number
  scenes: PlannedScene[]
  audio: Audio[]
  captions: Caption[]
  text: Text[]
  disclosures: string[]
  redactions: Redaction[]
  uses: Use[]
  placement: Placement & { overlaps?: { elements: [string, string]; range: Range }[] }
  stillMs: number
  previewMs: number
}

function within(range: Range | undefined, limit: number, element: string): Range {
  const parsed = range ?? { startMs: 0, endMs: limit }
  requireValue(parsed.endMs <= limit, `${element} range exceeds its ${limit} ms timeline`)
  return parsed
}

function shift({ startMs, endMs }: Range, offset: number): Range {
  return { startMs: startMs + offset, endMs: endMs + offset }
}

function safeRect({ width, height }: Size, destination: Destination): Rect {
  const { left, right, top, bottom } = destination.safeArea ?? { left: 0, right: 0, top: 0, bottom: 0 }
  const x = Math.ceil(left * width)
  const y = Math.ceil(top * height)
  const safe = { x, y, width: width - x - Math.ceil(right * width), height: height - y - Math.ceil(bottom * height) }
  requireValue(safe.width > 0 && safe.height > 0, 'Destination safe area is empty at this output size')
  return safe
}

function addRegion(placement: Placement, element: string, range: Range, box: Rect, clipped = false): void {
  placement.regions.push({ element, range, box, ...(clipped ? { clipped } : {}) })
  if (clipped) placement.issues.push({ code: 'CONTENT_CROPPED', element, message: 'Framing removes part of important content' })
  if (!contains(placement.safeArea, box)) {
    placement.issues.push({ code: 'SAFE_AREA', element, message: 'Content extends outside the destination safe area' })
  }
}

// Match the renderer's half-open ranges. Two layers can intersect between frames only.
function onScreenTogether(a: Range, b: Range, fps: number): Range | undefined {
  const startMs = Math.max(a.startMs, b.startMs)
  const endMs = Math.min(a.endMs, b.endMs)
  if (Math.ceil(startMs * fps / 1000) < Math.ceil(endMs * fps / 1000)) return { startMs, endMs }
}

/** Respect an editor's explicit box. Only the default caption can move to make room. */
export function placeCaption(plan: Plan, text: Text, height: number): void {
  if (plan.variant.captionStyle) return
  const { placement, fps } = plan
  const simultaneous = placement.regions.filter(region =>
    region.element !== text.element && onScreenTogether(region.range, text.range, fps))
  const covered = simultaneous.find(region => intersects(region.box, text.box))
  if (!covered) return
  const free = captionBand(placement.safeArea, simultaneous.map(region => region.box), height)
  if (free) {
    // Text and its guide share this rectangle, including in the exported receipt.
    Object.assign(text.box, free)
  } else {
    placement.issues.push({ code: 'TEXT_OVERFLOW', element: text.element,
      message: `No clear ${height} px band for this caption. Move ${covered.element} or set captionStyle.box in ${plan.variant.id}.` })
  }
}

/** Check final boxes, once per pair. Intentional layering is an editorial choice. */
export function checkTextOverlaps({ text, placement, fps }: Plan): void {
  const seen = new Set<string>()
  for (const layer of text) {
    seen.add(layer.element)
    for (const region of placement.regions) {
      if (seen.has(region.element) || !intersects(layer.box, region.box)) continue
      const range = onScreenTogether(layer.range, region.range, fps)
      if (range) (placement.overlaps ??= []).push({ elements: [layer.element, region.element], range })
    }
  }
}

function readable(text: string, background: string): boolean {
  function luminance(hex: string) {
    const channels = [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255)
      .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
  }
  const a = luminance(text) + 0.05
  const b = luminance(background) + 0.05
  return Math.max(a, b) / Math.min(a, b) >= 4.5
}

export async function makePlan(timeline: Timeline, variant: Variant, sources: Sources, requiredDisclosures: string[] = []): Promise<Plan> {
  const destination = Object.hasOwn(timeline.destinations, variant.destination) ? timeline.destinations[variant.destination] : undefined
  requireValue(destination, `Unknown destination ${variant.destination}`)
  const { width, height } = variant
  const size = { width, height }
  const fps = timeline.fps ?? 25
  const durationMs = timeline.scenes.reduce((total, scene) => total + scene.durationMs, 0)
  requireValue(durationMs <= 120_000, 'An edit can be at most 120 seconds')
  const stillMs = variant.stillMs ?? 0
  const previewMs = variant.previewMs ?? stillMs
  for (const [element, time] of [['stillMs', stillMs], ['previewMs', previewMs]] as const) {
    requireValue(time < durationMs && time * fps % 1000 === 0, `${element} must select a frame within the edit`)
  }
  for (const id of Object.keys(variant.framing ?? {})) {
    requireValue(timeline.scenes.some(scene => scene.id === id && scene.shot), `Framing override ${id} does not name a scene shot`)
  }
  const placement: Placement = { safeArea: safeRect(size, destination), issues: [], regions: [] }
  const plan: Plan = { variant, destination, size, fps, durationMs, scenes: [], audio: [], captions: [], text: [],
    disclosures: [], redactions: [], uses: [], placement, stillMs, previewMs }
  if (!destination.sizes.some(size => size.width === width && size.height === height)) {
    placement.issues.push({ code: 'DESTINATION_SIZE', element: variant.id, message: `Destination does not support ${width} × ${height}` })
  }
  for (const format of variant.outputs) {
    if (!destination.formats.includes(format)) {
      placement.issues.push({ code: 'DESTINATION_FORMAT', element: format, message: `Destination does not support ${format}` })
    }
  }

  function use(asset: Asset, role: Use['role'], element: string, range: Range, original: Range | null, framing?: Geometry): void {
    plan.uses.push({ source: asset.id, role, element, timeline: range, original, framing })
  }

  async function addText(style: TextLayer, element: string, range: Range): Promise<void> {
    const box = pixels(style.box, size)
    requireValue(box.width > 0 && box.height > 0, `${element} is too small for the output size`)
    const font = style.font ? await sources.load(style.font, ['font']) : undefined
    if (font) use(font, 'font', element, range, null)
    plan.text.push({ style, range, box, element, font, size: style.size ?? Math.max(8, Math.round(Math.min(width, height) * 0.045)) })
    addRegion(placement, element, range, box)
  }

  async function addGraphic(item: Graphic, element: string, duration: number, offset: number): Promise<Visual> {
    const asset = await sources.load(item.source, ['image'])
    const range = within(item.range, duration, element)
    const layout = geometry(asset.size!, pixels(item.box, size), item, element, 'contain')
    use(asset, 'graphic', element, shift(range, offset), null, layout)
    if (item.important !== false) addRegion(placement, element, shift(range, offset), layout.target,
      !contains(layout.crop, whole(asset.size!)))
    return { asset, geometry: layout, range }
  }

  let offset = 0
  for (const scene of timeline.scenes) {
    const { durationMs: duration, shot } = scene
    requireValue(duration * fps % 1000 === 0, `Scene ${scene.id} duration must align to a ${fps} fps frame`)
    const local = { startMs: 0, endMs: duration }
    const range = shift(local, offset)
    const planned: PlannedScene = { durationMs: duration, background: scene.background ?? '#141820', graphics: [] }
    if (shot) {
      const element = `scene.${scene.id}.shot`
      const asset = await sources.load(shot.source, ['video', 'image'])
      const override = variant.framing && Object.hasOwn(variant.framing, scene.id) ? variant.framing[scene.id] : undefined
      const label = `${variant.id}, ${shot.source} revision ${asset.receipt.revision} (${asset.size!.width} × ${asset.size!.height} px)`
      const field = override?.crop ? `framing.${scene.id}` : element
      const layout = geometry(asset.size!, whole(size), { ...shot, ...override }, `${label} · ${field}`, 'cover')
      const trim = asset.kind === 'video' ? shift(local, shot.startMs ?? 0) : undefined
      requireValue(trim || (!shot.startMs && shot.volume === undefined), `${element} cannot trim or set audio volume on an image`)
      if (trim) checkRange(asset.video!, trim, asset.id, element, true)
      const redactions = shot.redactions?.map((redaction, index) => {
        requireValue(contains(whole(asset.size!), redaction.rect), `${element}.redactions[${index}] exceeds the original frame`)
        const range = within(redaction.range, duration, `${element}.redactions[${index}]`)
        plan.redactions.push({ source: asset.id, scene: scene.id, box: redaction.rect, timeline: shift(range, offset),
          original: trim ? shift(range, trim.startMs) : null, redactCaptions: redaction.redactCaptions })
        return { box: redaction.rect, range }
      })
      planned.shot = { asset, geometry: layout, range: local, trim, redactions }
      use(asset, 'shot', element, range, trim ?? null, layout)
      for (const [index, box] of (shot.important ?? []).entries()) {
        requireValue(contains(whole(asset.size!), box), `${label} · ${element}.important[${index}] exceeds the original frame`)
        addRegion(placement, `${element}.important[${index}]`, range, project(box, layout), !contains(layout.crop, box))
      }
      if (trim && asset.audio && (shot.volume ?? 1) > 0) {
        const original = { startMs: Math.max(trim.startMs, asset.audio.startMs),
          endMs: Math.min(trim.endMs, Number.isFinite(asset.audio.endMs) ? asset.audio.endMs : trim.endMs) }
        if (original.startMs < original.endMs) {
          plan.audio.push({ asset, range, trim, volume: shot.volume ?? 1 })
          use(asset, 'shot-audio', element, shift(original, offset - trim.startMs), original)
        }
      }
    }
    for (const [index, graphic] of (scene.graphics ?? []).entries()) {
      planned.graphics.push(await addGraphic(graphic, `scene.${scene.id}.graphics[${index}]`, duration, offset))
    }
    for (const [index, text] of (scene.text ?? []).entries()) {
      const element = `scene.${scene.id}.text[${index}]`
      await addText(text, element, shift(within(text.range, duration, element), offset))
    }
    plan.scenes.push(planned)
    offset += duration
  }

  for (const [index, track] of (timeline.audio ?? []).entries()) {
    const element = `audio[${index}]`
    const range = within(track.range, durationMs, element)
    const trim = shift({ startMs: 0, endMs: range.endMs - range.startMs }, track.startMs ?? 0)
    const asset = await sources.load(track.source, ['audio', 'video'])
    requireValue(asset.audio, `Source ${asset.id} has no audio stream`, 'INVALID_SOURCE')
    checkRange(asset.audio, trim, asset.id, element)
    if (track.volume !== 0) {
      plan.audio.push({ asset, trim, range, volume: track.volume ?? 1 })
      use(asset, 'audio', element, range, trim)
    }
  }
  for (const field of ['hook', 'cta'] as const) {
    const text = variant[field]
    if (text) await addText(text, field, within(text.range, durationMs, field))
  }

  const cues = [...(timeline.captions ?? [])].sort((a, b) => a.range.startMs - b.range.startMs)
  let previousEnd = 0
  const safe = placement.safeArea
  for (const [index, cue] of cues.entries()) {
    const element = `captions[${index}]`
    const range = within(cue.range, durationMs, element)
    requireValue(range.startMs >= previousEnd, 'Captions on the single text track must not overlap')
    previousEnd = range.endMs
    const overlaps = (left: Range, right: Range) => left.startMs < right.endMs && right.startMs < left.endMs
    const hidden = plan.redactions.some(mask => mask.redactCaptions && (overlaps(mask.timeline, range) ||
      (cue.original?.source === mask.source && mask.original && overlaps(mask.original, cue.original.range))))
    const caption = hidden ? { ...cue, text: '[redacted]' } : cue
    plan.captions.push(caption)
    if (cue.original) {
      const asset = await sources.load(cue.original.source, ['audio', 'video'])
      requireValue(asset.audio, `Caption evidence ${asset.id} has no audio stream`, 'INVALID_SOURCE')
      checkRange(asset.audio, cue.original.range, asset.id, element)
      use(asset, 'caption-evidence', element, range, cue.original.range)
      if (cue.original.transcript) {
        const transcript = await sources.load(cue.original.transcript, ['transcript'])
        use(transcript, 'transcript', element, range, cue.original.range)
      }
    }
    if (variant.captionStyle !== false) {
      const style = variant.captionStyle ?? {
        box: { x: safe.x / width, y: (safe.y + safe.height * 0.72) / height,
          width: safe.width / width, height: safe.height * 0.28 / height },
        background: '#111111',
      }
      await addText({ ...style, text: caption.text }, element, range)
    }
  }
  for (const [index, text] of (variant.disclosures ?? []).entries()) {
    const element = `disclosures[${index}]`
    await addText(text, element, within(text.range, durationMs, element))
    if (!text.range || (text.range.startMs === 0 && text.range.endMs === durationMs)) plan.disclosures.push(text.text)
  }
  const disclosureRegions = placement.regions.filter(region => region.element.startsWith('disclosures['))
  for (const [index, current] of disclosureRegions.entries()) {
    const overlap = disclosureRegions.slice(0, index).find(previous =>
      previous.range.endMs > current.range.startMs && previous.range.startMs < current.range.endMs
      && previous.box.x + previous.box.width > current.box.x && previous.box.x < current.box.x + current.box.width
      && previous.box.y + previous.box.height > current.box.y && previous.box.y < current.box.y + current.box.height)
    if (overlap) placement.issues.push({ code: 'DISCLOSURE_OVERLAP', element: current.element,
      message: `Disclosure overlaps ${overlap.element}` })
  }
  for (const required of requiredDisclosures) {
    const layer = plan.text.find(item => item.element.startsWith('disclosures[') && item.style.text === required &&
      item.range.startMs === 0 && item.range.endMs === durationMs)
    requireValue(layer && layer.style.background && readable(layer.style.color ?? '#ffffff', layer.style.background),
      'Required attribution and disclosure need full-length, contrasting text on an opaque background', 'DISCLOSURE_REQUIRED')
  }
  for (const asset of sources.assets.values()) {
    for (const required of asset.receipt.use?.disclosures ?? []) {
      if (!plan.disclosures.includes(required)) {
        throw new RenderError('DISCLOSURE_REQUIRED', `Source ${asset.id} requires a full-length disclosure`, { text: required })
      }
    }
  }
  requireValue(plan.text.length <= 180 && plan.scenes.flatMap(scene => scene.graphics).length <= 48,
    'This variant exceeds the text or graphic layer limit')
  return plan
}
