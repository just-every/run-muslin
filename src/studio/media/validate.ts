import { maxScenes, outputFormats, sourceKinds, sourceOrigins } from './types.ts'
import type { Range, Timeline, Variant } from './types.ts'

export class RenderError extends Error {
  code: string
  details?: unknown

  constructor(code: string, message: string, details?: unknown) {
    super(message)
    this.code = code
    this.details = details
  }
}

export function requireValue(value: unknown, message: string, code = 'INVALID_TIMELINE'): asserts value {
  if (!value) throw new RenderError(code, message)
}

const identifier = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/
const color = /^#[0-9a-f]{6}$/i
const styles = 'box font size color background align'
const framing = 'crop zoom fit'
const maxTime = 120_000

function object(value: unknown, path: string, keys?: string): Record<string, unknown> {
  requireValue(value && typeof value === 'object' && !Array.isArray(value), `${path} must be an object`)
  const record = value as Record<string, unknown>
  if (keys) {
    for (const key of Object.keys(record)) requireValue(keys.split(' ').includes(key), `${path}.${key} is unknown`)
  }
  return record
}

function list(value: unknown, path: string, min = 0, max = 128): unknown[] {
  requireValue(Array.isArray(value) && value.length >= min && value.length <= max,
    `${path} must contain ${min} to ${max} entries`)
  return value
}

function number(value: unknown, path: string, min: number, max: number, integer = false): number {
  requireValue(typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
    && (!integer || Number.isInteger(value)), `${path} must be ${integer ? 'an integer' : 'a number'} in [${min}, ${max}]`)
  return value
}

function text(value: unknown, path: string, max = 512, pattern?: RegExp): string {
  requireValue(typeof value === 'string' && value.trim() && value.length <= max
    && !/[\x00-\x09\x0b-\x1f\x7f]/.test(value) && (!pattern || pattern.test(value)), `${path} is invalid text`)
  return value
}

function choice(value: unknown, path: string, choices: readonly unknown[]): void {
  requireValue(choices.includes(value), `${path} must be one of ${choices.join(', ')}`)
}

function optional<T>(value: unknown, path: string, check: (value: unknown, path: string) => T): void {
  if (value !== undefined) check(value, path)
}

function strings(value: unknown, path: string, pattern?: RegExp): void {
  for (const item of list(value, path, 0, 32)) text(item, path, 512, pattern)
}

function id(value: unknown, path: string): string {
  return text(value, path, 96, identifier)
}

function range(value: unknown, path: string): Range {
  const item = object(value, path, 'startMs endMs')
  const startMs = number(item.startMs, `${path}.startMs`, 0, Number.MAX_SAFE_INTEGER, true)
  const endMs = number(item.endMs, `${path}.endMs`, startMs + 1, Number.MAX_SAFE_INTEGER, true)
  return { startMs, endMs }
}

function rect(value: unknown, path: string, pixels: boolean): void {
  const item = object(value, path, 'x y width height')
  const limit = pixels ? 16384 : 1
  const x = number(item.x, `${path}.x`, 0, limit, pixels)
  const y = number(item.y, `${path}.y`, 0, limit, pixels)
  const width = number(item.width, `${path}.width`, pixels ? 1 : 0.001, limit, pixels)
  const height = number(item.height, `${path}.height`, pixels ? 1 : 0.001, limit, pixels)
  requireValue(pixels || (x + width <= 1 + Number.EPSILON && y + height <= 1 + Number.EPSILON),
    `${path} must fit the frame`)
}

function dimensions(item: Record<string, unknown>, path: string): void {
  for (const side of ['width', 'height']) {
    requireValue(number(item[side], `${path}.${side}`, 16, 4096, true) % 2 === 0, `${path}.${side} must be even`)
  }
}

function formats(value: unknown, path: string): void {
  const items = list(value, path, 1, 3)
  requireValue(new Set(items).size === items.length, `${path} contains duplicate formats`)
  for (const item of items) choice(item, path, outputFormats)
}

function checkFraming(item: Record<string, unknown>, path: string): void {
  if (item.crop !== undefined) rect(item.crop, `${path}.crop`, true)
  if (item.zoom !== undefined) number(item.zoom, `${path}.zoom`, 1, 8)
  if (item.fit !== undefined) choice(item.fit, `${path}.fit`, ['contain', 'cover'])
}

function style(item: Record<string, unknown>, path: string): void {
  rect(item.box, `${path}.box`, false)
  optional(item.font, `${path}.font`, id)
  if (item.size !== undefined) number(item.size, `${path}.size`, 6, 256, true)
  for (const key of ['color', 'background']) {
    if (item[key] !== undefined) text(item[key], `${path}.${key}`, 7, color)
  }
  if (item.align !== undefined) choice(item.align, `${path}.align`, ['left', 'center', 'right'])
}

function layer(value: unknown, path: string, cta = false): void {
  const item = object(value, path, `text range ${styles}${cta ? ' url' : ''}`)
  text(item.text, `${path}.text`)
  style(item, path)
  optional(item.range, `${path}.range`, range)
  if (cta) {
    const url = text(item.url, `${path}.url`, 2048)
    requireValue(/^https?:\/\/[^\s]+$/.test(url) && URL.canParse(url), `${path}.url must be an HTTP(S) URL`)
  }
}

function each(value: unknown, path: string, min: number, max: number, check: (value: unknown, path: string) => void): void {
  list(value, path, min, max).forEach((entry, index) => check(entry, `${path}[${index}]`))
}

function map(value: unknown, path: string, max: number, check: (value: unknown, path: string) => void): void {
  const entries = Object.entries(object(value, path))
  requireValue(entries.length <= max, `${path} allows at most ${max} entries`)
  for (const [key, entry] of entries) check(entry, `${path}.${id(key, path)}`)
}

function source(value: unknown, path: string): void {
  const item = object(value, path, 'file kind revision origin sha256 use')
  text(item.file, `${path}.file`, 1024, /^[^\n]+$/)
  choice(item.kind, `${path}.kind`, sourceKinds)
  id(item.revision, `${path}.revision`)
  choice(item.origin, `${path}.origin`, sourceOrigins)
  if (item.sha256 !== undefined) text(item.sha256, `${path}.sha256`, 64, /^[0-9a-f]{64}$/)
  if (item.use === undefined) return
  const use = object(item.use, `${path}.use`, 'rightsRefs destinations restrictions disclosures')
  for (const key of ['rightsRefs', 'destinations', 'restrictions', 'disclosures']) {
    if (use[key] !== undefined) strings(use[key], `${path}.use.${key}`, key === 'destinations' ? identifier : undefined)
  }
}

function scene(value: unknown, path: string): void {
  const item = object(value, path, 'id durationMs background shot text graphics')
  id(item.id, `${path}.id`)
  number(item.durationMs, `${path}.durationMs`, 1, maxTime, true)
  if (item.background !== undefined) text(item.background, `${path}.background`, 7, color)
  if (item.shot !== undefined) {
    const shot = object(item.shot, `${path}.shot`, `source startMs volume important redactions ${framing}`)
    id(shot.source, `${path}.shot.source`)
    checkFraming(shot, `${path}.shot`)
    if (shot.startMs !== undefined) number(shot.startMs, `${path}.shot.startMs`, 0, 86_400_000, true)
    if (shot.volume !== undefined) number(shot.volume, `${path}.shot.volume`, 0, 4)
    if (shot.important !== undefined) each(shot.important, `${path}.shot.important`, 0, 16, (box, label) => rect(box, label, true))
    if (shot.redactions !== undefined) each(shot.redactions, `${path}.shot.redactions`, 0, 16, (value, label) => {
      const redaction = object(value, label, 'rect range redactCaptions')
      if (redaction.redactCaptions !== undefined) choice(redaction.redactCaptions, label + '.redactCaptions', [true, false])
      rect(redaction.rect, `${label}.rect`, true)
      optional(redaction.range, `${label}.range`, range)
    })
  }
  if (item.text !== undefined) each(item.text, `${path}.text`, 0, 12, (value, label) => layer(value, label))
  if (item.graphics !== undefined) each(item.graphics, `${path}.graphics`, 0, 12, (value, label) => {
    const graphic = object(value, label, 'source box fit important range')
    id(graphic.source, `${label}.source`)
    rect(graphic.box, `${label}.box`, false)
    optional(graphic.range, `${label}.range`, range)
    if (graphic.fit !== undefined) choice(graphic.fit, `${label}.fit`, ['cover', 'contain'])
    if (graphic.important !== undefined) choice(graphic.important, `${label}.important`, [true, false])
  })
}

function destination(value: unknown, path: string): void {
  const item = object(value, path, 'channel sizes formats safeArea')
  text(item.channel, `${path}.channel`, 128)
  each(item.sizes, `${path}.sizes`, 1, 16, (size, label) => dimensions(object(size, label, 'width height'), label))
  formats(item.formats, `${path}.formats`)
  if (item.safeArea === undefined) return
  const area = object(item.safeArea, `${path}.safeArea`, 'left top right bottom')
  const left = number(area.left, `${path}.safeArea.left`, 0, 0.95)
  const right = number(area.right, `${path}.safeArea.right`, 0, 0.95)
  const top = number(area.top, `${path}.safeArea.top`, 0, 0.95)
  const bottom = number(area.bottom, `${path}.safeArea.bottom`, 0, 0.95)
  requireValue(left + right < 1 && top + bottom < 1, `${path}.safeArea must leave a usable area`)
}

function variant(value: unknown, path: string): void {
  const item = object(value, path, 'id destination width height outputs stillMs previewMs altText framing hook cta disclosures captionStyle')
  id(item.id, `${path}.id`)
  id(item.destination, `${path}.destination`)
  dimensions(item, path)
  formats(item.outputs, `${path}.outputs`)
  for (const key of ['stillMs', 'previewMs']) {
    if (item[key] !== undefined) number(item[key], `${path}.${key}`, 0, maxTime, true)
  }
  if (item.altText !== undefined) text(item.altText, `${path}.altText`)
  if (item.framing !== undefined) map(item.framing, `${path}.framing`, maxScenes,
    (entry, label) => checkFraming(object(entry, label, framing), label))
  if (item.hook !== undefined) layer(item.hook, `${path}.hook`)
  if (item.cta !== undefined) layer(item.cta, `${path}.cta`, true)
  if (item.disclosures !== undefined) each(item.disclosures, `${path}.disclosures`, 0, 16, (value, label) => layer(value, label))
  if (item.captionStyle !== undefined && item.captionStyle !== false) {
    style(object(item.captionStyle, `${path}.captionStyle`, styles), `${path}.captionStyle`)
  }
}

export function parseTimeline(value: unknown): Timeline {
  const item = object(value, 'timeline', 'version project revision fps sources scenes audio captions destinations variants')
  choice(item.version, 'version', [1])
  id(item.project, 'project')
  id(item.revision, 'revision')
  if (item.fps !== undefined) choice(item.fps, 'fps', [24, 25, 30, 50, 60])
  map(item.sources, 'sources', 128, source)
  each(item.scenes, 'scenes', 1, maxScenes, scene)
  map(item.destinations, 'destinations', 32, destination)
  each(item.variants, 'variants', 1, 32, variant)
  if (item.audio !== undefined) each(item.audio, 'audio', 0, 24, (value, path) => {
    const audio = object(value, path, 'source range startMs volume')
    id(audio.source, `${path}.source`)
    range(audio.range, `${path}.range`)
    if (audio.startMs !== undefined) number(audio.startMs, `${path}.startMs`, 0, 86_400_000, true)
    if (audio.volume !== undefined) number(audio.volume, `${path}.volume`, 0, 4)
  })
  if (item.captions !== undefined) each(item.captions, 'captions', 0, 120, (value, path) => {
    const cue = object(value, path, 'range text original')
    range(cue.range, `${path}.range`)
    const caption = text(cue.text, `${path}.text`)
    requireValue(caption.split('\n').every(line => line.trim()), `${path}.text must not contain blank lines`)
    if (cue.original === undefined) return
    const original = object(cue.original, `${path}.original`, 'source range text transcript')
    id(original.source, `${path}.original.source`)
    range(original.range, `${path}.original.range`)
    text(original.text, `${path}.original.text`, 4096)
    optional(original.transcript, `${path}.original.transcript`, id)
  })
  const timeline = value as Timeline
  requireValue(timeline.scenes.reduce((sum, scene) => sum + scene.durationMs, 0) <= maxTime,
    'An edit can be at most 120 seconds')
  for (const ids of [timeline.scenes.map(scene => scene.id), timeline.variants.map(variant => variant.id)]) {
    requireValue(new Set(ids).size === ids.length, 'Scene and variant IDs must be unique within their lists')
  }
  return timeline
}

export function selectVariant(timeline: Timeline, id: string): Variant {
  const variant = timeline.variants.find(item => item.id === id)
  requireValue(variant, `Unknown variant ${id}`, 'UNKNOWN_VARIANT')
  return variant
}
