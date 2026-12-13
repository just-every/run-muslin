import { createHash } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { measureText, renderMedia, webVtt } from './ffmpeg.ts'
import { fileDigest, Sources } from './local.ts'
import { makePlan } from './plan.ts'
import { parseTimeline, RenderError, requireValue, selectVariant } from './validate.ts'
import type { Artifact, Inspection, Manifest, Use } from './types.ts'

const usage = 'node --experimental-strip-types scripts/render/cli.ts (inspect|preview|render) TIMELINE VARIANT [OUTPUT_DIR] [--source-root DIR]'

async function ensureAbsent(path: string): Promise<void> {
  try {
    await lstat(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  throw new RenderError('OUTPUT_EXISTS', 'The output directory already exists')
}

async function withWorkspace<T>(output: string | undefined, run: (work: string) => Promise<T>): Promise<T> {
  const lock = output ? `${output}.render-lock` : undefined
  if (lock) {
    await ensureAbsent(output!)
    await mkdir(lock, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'EEXIST') throw new RenderError('OUTPUT_BUSY', 'Another job is using the output directory')
      throw error
    })
  }
  let work: string | undefined
  try {
    work = await mkdtemp(join(output ? dirname(output) : tmpdir(), '.muslin-render-'))
    return await run(work)
  } finally {
    try {
      if (work) await rm(work, { recursive: true, force: true })
    } finally {
      if (lock) await rmdir(lock)
    }
  }
}

function selectedUses(uses: Use[], artifact: Omit<Artifact, 'bytes' | 'sha256' | 'uses'>, burn: boolean): number[] {
  return uses.flatMap((use, index) => {
    const evidence = use.role === 'caption-evidence' || use.role === 'transcript'
    const audible = use.role === 'shot-audio' || use.role === 'audio'
    const selected = artifact.atMs !== undefined
      ? !audible && (!evidence || burn) && use.timeline.startMs <= artifact.atMs && artifact.atMs < use.timeline.endMs
      : artifact.role === 'captions' ? evidence : !evidence || burn
    return selected ? [index] : []
  })
}

async function main(raw: string[], signal: AbortSignal): Promise<void> {
  if (raw.length === 1 && raw[0] === '--help') {
    process.stdout.write(`${usage}\n`)
    return
  }
  const flagIndex = raw.indexOf('--source-root')
  const args = flagIndex === -1 ? raw : raw.slice(0, flagIndex)
  requireValue(flagIndex === -1 || (raw.length === flagIndex + 2 && raw[flagIndex + 1]), usage, 'USAGE')
  const [operation, timelinePath, variantId, outputPath] = args
  requireValue(((operation === 'render' || operation === 'preview') && args.length === 4)
    || (operation === 'inspect' && args.length === 3), usage, 'USAGE')

  const inputPath = resolve(timelinePath)
  const inputStat = await stat(inputPath)
  requireValue(inputStat.isFile() && inputStat.size <= 512 * 1024, 'Timeline must be a regular file of at most 512 KiB')
  const input = await readFile(inputPath, { signal })
  requireValue(input.length <= 512 * 1024, 'Timeline exceeds 512 KiB')
  let json: unknown
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(input))
  } catch {
    throw new RenderError('INVALID_TIMELINE', 'Timeline must contain valid UTF-8 JSON')
  }
  const timeline = parseTimeline(json)
  const variant = selectVariant(timeline, variantId)
  const root = await realpath(flagIndex === -1 ? dirname(inputPath) : resolve(raw[flagIndex + 1]))
  requireValue((await stat(root)).isDirectory(), 'Source root must be a directory', 'INVALID_SOURCE')
  const output = outputPath ? resolve(outputPath) : undefined

  const result = await withWorkspace<Inspection | Manifest>(output, async work => {
    const sources = new Sources(timeline, variant.destination, root, work, signal)
    const plan = await makePlan(timeline, variant, sources)
    await measureText(plan, work, signal)
    const range = { startMs: 0, endMs: plan.durationMs }
    const facts = {
      version: 1 as const,
      project: timeline.project,
      revision: timeline.revision,
      timelineSha256: createHash('sha256').update(input).digest('hex'),
      variant: variant.id,
      destination: { id: variant.destination, channel: plan.destination.channel },
      size: plan.size,
      fps: plan.fps,
      durationMs: plan.durationMs,
      frames: plan.durationMs * plan.fps / 1000,
      hook: variant.hook && { text: variant.hook.text, range: variant.hook.range ?? range },
      cta: variant.cta && { text: variant.cta.text, url: variant.cta.url, range: variant.cta.range ?? range },
      altText: variant.altText,
      disclosures: plan.disclosures,
      uses: plan.uses,
      sources: Object.fromEntries([...sources.assets].map(([id, asset]) => [id, asset.receipt])),
      placement: plan.placement,
    }
    if (operation === 'inspect') return { ...facts, operation }
    if (operation === 'render' && plan.placement.issues.length) {
      throw new RenderError('PLACEMENT_CONFLICT', 'This variant has destination conflicts', plan.placement.issues)
    }
    const staging = join(work, 'bundle')
    await mkdir(staging, { mode: 0o700 })
    await renderMedia(plan, work, signal, operation === 'preview')
    const specs: Omit<Artifact, 'sha256' | 'bytes' | 'uses'>[] = [
      { file: 'preview.png', role: 'placement-preview', atMs: plan.previewMs, size: plan.size },
    ]
    if (operation === 'render') {
      for (const format of variant.outputs) {
        if (format === 'mp4') specs.push({ file: 'video.mp4', role: 'video', range, size: plan.size })
        if (format === 'png') specs.push({ file: 'still.png', role: 'still', atMs: plan.stillMs, size: plan.size })
        if (format === 'vtt') {
          await writeFile(join(staging, 'captions.vtt'), webVtt(plan), { flag: 'wx', signal })
          specs.push({ file: 'captions.vtt', role: 'captions', range })
        }
      }
    }
    const artifacts = await Promise.all(specs.map(async spec => ({
      ...spec, ...await fileDigest(join(staging, spec.file), signal),
      uses: selectedUses(plan.uses, spec, variant.captionStyle !== false),
    })))
    const manifest: Manifest = { ...facts, operation, artifacts }
    await writeFile(join(staging, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx', signal })
    signal.throwIfAborted()
    await ensureAbsent(output!)
    await rename(staging, output!)
    return manifest
  })
  process.stdout.write(`${JSON.stringify(result)}\n`)
}

const stop = new AbortController()
for (const name of ['SIGINT', 'SIGTERM'] as const) {
  process.once(name, () => stop.abort(new RenderError('CANCELLED', `Render stopped by ${name}`)))
}
const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(10 * 60 * 1000)])
main(process.argv.slice(2), signal).catch((error: unknown) => {
  const reason = signal.aborted ? signal.reason : error
  const message = reason instanceof Error ? reason.message : String(reason)
  const code = reason instanceof RenderError ? reason.code : signal.aborted ? 'TIMEOUT' : 'RENDER_FAILED'
  process.stderr.write(`${JSON.stringify({ code, message, details: reason instanceof RenderError ? reason.details : undefined })}\n`)
  process.exitCode = code === 'USAGE' ? 2 : code === 'CANCELLED' ? 130 : 1
})
