import { createHash } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, rmdir, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { buildBundle } from './bundle.ts'
import { parseTimeline, RenderError, requireValue, selectVariant } from '../../src/studio/media/validate.ts'
import type { Variant } from '../../src/studio/media/types.ts'

const usage = 'node --experimental-strip-types scripts/render/cli.ts (inspect TIMELINE [VARIANT] | (preview|render) TIMELINE VARIANT OUTPUT_DIR) [--source-root DIR]'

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
    || (operation === 'inspect' && (args.length === 2 || args.length === 3)), usage, 'USAGE')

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
  const timelineSha256 = createHash('sha256').update(input).digest('hex')
  const root = await realpath(flagIndex === -1 ? dirname(inputPath) : resolve(raw[flagIndex + 1]))
  requireValue((await stat(root)).isDirectory(), 'Source root must be a directory', 'INVALID_SOURCE')
  const output = outputPath ? resolve(outputPath) : undefined

  const run = (variant: Variant) => withWorkspace(output, async work => {
    const result = await buildBundle({ operation, timeline, timelineSha256, variant, root, work, signal })
    if (output) {
      signal.throwIfAborted()
      await ensureAbsent(output)
      await rename(join(work, 'bundle'), output)
    }
    return result
  })
  if (variantId !== undefined) {
    process.stdout.write(`${JSON.stringify(await run(selectVariant(timeline, variantId)))}\n`)
    return
  }
  // A bad crop on one shape must not hide the other shapes' source selections.
  const variants = []
  for (const variant of timeline.variants) {
    try {
      variants.push(await run(variant))
    } catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof RenderError)) throw error
      variants.push({ variant: variant.id, error: { code: error.code, message: error.message, details: error.details } })
      process.exitCode = 1
    }
  }
  process.stdout.write(`${JSON.stringify({ project: timeline.project, revision: timeline.revision, timelineSha256, variants })}\n`)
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
