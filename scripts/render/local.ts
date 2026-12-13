import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { constants, createReadStream, createWriteStream } from 'node:fs'
import { open, realpath, stat, writeFile } from 'node:fs/promises'
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { RenderError, requireValue } from '../../src/studio/media/validate.ts'
import type { Range, Size, Source, SourceKind, Timeline } from '../../src/studio/media/types.ts'

const maxSourceBytes = 1024 ** 3
const formats = {
  '.mp4': 'mov', '.mov': 'mov', '.m4v': 'mov', '.m4a': 'mov', '.webm': 'matroska', '.mkv': 'matroska',
  '.png': 'png_pipe', '.jpeg': 'jpeg_pipe', '.jpg': 'jpeg_pipe', '.webp': 'webp_pipe',
  '.wav': 'wav', '.mp3': 'mp3', '.aac': 'aac', '.flac': 'flac', '.ogg': 'ogg', '.opus': 'ogg',
}
const extensions: Record<SourceKind, string[]> = {
  video: ['.mp4', '.mov', '.m4v', '.webm', '.mkv'],
  image: ['.png', '.jpg', '.jpeg', '.webp'],
  audio: ['.wav', '.mp3', '.aac', '.flac', '.ogg', '.opus', '.m4a', '.mp4', '.mov', '.webm', '.mkv'],
  font: ['.ttf', '.otf'],
  transcript: ['.vtt', '.srt', '.txt'],
}

type Stream = {
  index: number
  codec_type: string
  width: number
  height: number
  sample_aspect_ratio?: string
  start_time?: string
  duration?: string
  duration_ts?: number
  time_base?: string
  disposition?: { attached_pic?: number }
  side_data_list?: { rotation?: number }[]
}
type Probe = { streams: Stream[]; format: { start_time?: string; duration?: string } }
export type MediaStream = { index: number; startMs: number; endMs: number }
export type Asset = {
  id: string
  input: string
  format?: string
  kind: SourceKind
  size?: Size
  encodedSize?: Size
  video?: MediaStream
  audio?: MediaStream
  receipt: Omit<Source, 'file' | 'sha256'> & { sha256: string; bytes: number }
}

export function ff(tool: 'ffmpeg' | 'ffprobe', args: string[], cwd: string, signal: AbortSignal,
  failure: string): Promise<{ stdout: string; stderr: string }> {
  signal.throwIfAborted()
  return new Promise((accept, reject) => {
    execFile(tool, args, { cwd, signal, maxBuffer: 2 * 1024 ** 2, killSignal: 'SIGKILL' }, (error, stdout, stderr) => {
      if (!error) return accept({ stdout, stderr })
      if (signal.aborted) return reject(signal.reason)
      const detail = stderr.trim().split('\n').slice(-4).join('\n').slice(-1200)
      reject(new RenderError('MEDIA_PROCESS_FAILED',
        `${failure}${detail ? `\n${detail}` : ` (${error.code ?? tool})`}`))
    })
  })
}

export async function fileDigest(path: string, signal: AbortSignal): Promise<{ sha256: string; bytes: number }> {
  const hash = createHash('sha256')
  let bytes = 0
  for await (const block of createReadStream(path, { signal })) {
    hash.update(block)
    bytes += block.length
  }
  return { sha256: hash.digest('hex'), bytes }
}

function toSeconds(value: string | undefined, fallback: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

function streamRange(stream: Stream, format: Probe['format']): MediaStream {
  const start = toSeconds(stream.start_time, toSeconds(format.start_time, 0)) - toSeconds(format.start_time, 0)
  const [num, den] = (stream.time_base ?? '').split('/').map(Number)
  const exactDuration = Number(stream.duration_ts) * num / den
  const end = Number.isFinite(exactDuration) ? start + exactDuration
    : start + toSeconds(stream.duration, toSeconds(format.duration, NaN) - start)
  return { index: stream.index, startMs: Math.max(0, start * 1000), endMs: end * 1000 }
}

function displaySize(stream: Stream, id: string): { size: Size; encodedSize: Size } {
  const rotate = stream.side_data_list?.find(data => data.rotation !== undefined)?.rotation ?? 0
  const sar = stream.sample_aspect_ratio
  const [num, den] = !sar || sar === 'N/A' || sar === '0:1' ? [1, 1] : sar.split(':').map(Number)
  const width = Math.round(stream.width * num / den)
  const height = stream.height
  requireValue(rotate % 90 === 0 && width >= 1 && height >= 1 && width <= 16384 && height <= 16384
    && width * height <= 33_554_432 && stream.width * stream.height <= 33_554_432,
  `Source ${id} has unsupported display geometry`, 'INVALID_SOURCE')
  const size = rotate % 180 ? { width: height, height: width } : { width, height }
  const encodedSize = rotate % 180 ? { width: stream.height, height: stream.width }
    : { width: stream.width, height: stream.height }
  return { size, encodedSize }
}

async function probe(asset: Asset, work: string, signal: AbortSignal): Promise<void> {
  const { stdout } = await ff('ffprobe', [
    '-v', 'error', '-protocol_whitelist', 'file', '-f', asset.format!, '-show_streams', '-show_format',
    '-of', 'json', asset.input,
  ], work, signal, `Cannot inspect source ${asset.id}`)
  const result = JSON.parse(stdout) as Probe
  const video = result.streams.find(stream => stream.codec_type === 'video' && !stream.disposition?.attached_pic)
  const audio = result.streams.find(stream => stream.codec_type === 'audio')
  if (asset.kind === 'audio') {
    requireValue(audio, `Source ${asset.id} has no audio stream`, 'INVALID_SOURCE')
  } else {
    requireValue(video, `Source ${asset.id} has no video or image stream`, 'INVALID_SOURCE')
    Object.assign(asset, displaySize(video, asset.id))
    asset.video = streamRange(video, result.format)
  }
  if (audio) asset.audio = streamRange(audio, result.format)
}

export function checkRange(stream: MediaStream, range: Range, id: string, role: string, padLeadingFrames = false): void {
  // Container time bases and printed ffprobe durations can round at sub-millisecond precision.
  const validStart = padLeadingFrames ? range.endMs > stream.startMs : range.startMs >= stream.startMs - 0.001
  requireValue(validStart && range.endMs <= stream.endMs + 0.001,
    `${role} range [${range.startMs}, ${range.endMs}) ms is outside ${id}'s stream [${stream.startMs}, ${stream.endMs}) ms`,
    'SOURCE_RANGE')
}

export type Originals = ReadonlyMap<string, { bytes: Uint8Array; sha256: string }>

export class Sources {
  readonly assets = new Map<string, Asset>()
  private bytes = 0
  private timeline: Timeline
  private destination: string
  private root: string
  private work: string
  private signal: AbortSignal
  private originals?: Originals

  constructor(timeline: Timeline, destination: string, root: string, work: string, signal: AbortSignal, originals?: Originals) {
    this.timeline = timeline
    this.destination = destination
    this.root = root
    this.work = work
    this.signal = signal
    this.originals = originals
  }

  async load(id: string, kinds: SourceKind[]): Promise<Asset> {
    const { sources } = this.timeline
    const source = Object.hasOwn(sources, id) ? sources[id] : undefined
    requireValue(source && kinds.includes(source.kind), `Source ${id} must be declared as ${kinds.join(' or ')}`, 'INVALID_SOURCE')
    const cached = this.assets.get(id)
    if (cached) return cached
    requireValue(!source.use?.destinations || source.use.destinations.includes(this.destination),
      `Source ${id} is restricted for destination ${this.destination}`, 'SOURCE_USE_BLOCKED')
    const { file, sha256, ...identity } = source
    const ext = extname(file).toLowerCase()
    requireValue(!isAbsolute(file) && !file.includes('\\') && !file.includes(':')
      && !file.split('/').includes('..') && extensions[source.kind].includes(ext),
    `Source ${id} needs a supported relative ${source.kind} file`, 'INVALID_SOURCE')
    const input = `source-${this.assets.size}${ext}`
    const output = join(this.work, input)
    const digest = this.originals
      ? await this.copyOriginal(source.revision, output)
      : await this.readLocal(file, output, id)
    requireValue(!sha256 || digest.sha256 === sha256, `Source ${id} does not match its expected SHA-256`, 'SOURCE_DIGEST')
    const asset = { id, input, kind: source.kind, format: formats[ext as keyof typeof formats], receipt: { ...identity, ...digest } }
    if (asset.format) await probe(asset, this.work, this.signal)
    this.assets.set(id, asset)
    return asset
  }

  private async copyOriginal(revision: string, output: string): Promise<{ sha256: string; bytes: number }> {
    const original = this.originals?.get(revision)
    requireValue(original, `Source revision ${revision} is missing from the authorized originals`, 'INVALID_SOURCE')
    const bytes = original.bytes
    await writeFile(output, bytes, { flag: 'wx', mode: 0o600, signal: this.signal })
    const receipt = await fileDigest(output, this.signal)
    requireValue(receipt.sha256 === original.sha256, `Source revision ${revision} differs from the authorized original`, 'SOURCE_DIGEST')
    return receipt
  }

  private async readLocal(file: string, output: string, id: string) {
    const path = await realpath(resolve(this.root, file)).catch((error: NodeJS.ErrnoException) => {
      throw new RenderError('INVALID_SOURCE', `Cannot resolve source ${id} (${error.code})`)
    })
    const fromRoot = relative(this.root, path)
    requireValue(fromRoot && !isAbsolute(fromRoot) && fromRoot !== '..' && !fromRoot.startsWith(`..${sep}`),
      `Source ${id} resolves outside the source root`, 'INVALID_SOURCE')
    requireValue((await stat(path)).isFile(), `Source ${id} must be a regular file`, 'INVALID_SOURCE')
    return this.snapshot(path, output, id)
  }

  private async snapshot(path: string, output: string, id: string): Promise<{ sha256: string; bytes: number }> {
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const hash = createHash('sha256')
    const sources = this
    let bytes = 0
    try {
      const info = await file.stat()
      requireValue(info.isFile() && info.size > 0 && info.size <= maxSourceBytes
        && this.bytes + info.size <= 2 * maxSourceBytes, `Source ${id} exceeds the job input limit or is empty`, 'INVALID_SOURCE')
      await pipeline(file.createReadStream({ autoClose: false }), async function* (stream: AsyncIterable<Buffer>) {
        for await (const chunk of stream) {
          bytes += chunk.length
          requireValue(bytes <= maxSourceBytes && sources.bytes + bytes <= 2 * maxSourceBytes,
            `Source ${id} exceeds the job input limit`, 'INVALID_SOURCE')
          hash.update(chunk)
          yield chunk
        }
      }, createWriteStream(output, { flags: 'wx', mode: 0o600 }), { signal: this.signal })
    } finally {
      await file.close()
    }
    requireValue(bytes > 0, `Source ${id} is empty`, 'INVALID_SOURCE')
    this.bytes += bytes
    return { sha256: hash.digest('hex'), bytes }
  }
}
