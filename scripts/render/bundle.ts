import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { measureText, renderMedia, webVtt } from './ffmpeg.ts'
import { fileDigest, Sources, type Originals } from './local.ts'
import { makePlan } from './plan.ts'
import { RenderError } from '../../src/studio/media/validate.ts'
import type { Artifact, Inspection, Manifest, Size, Timeline, Use, Variant } from '../../src/studio/media/types.ts'

type Output = Omit<Artifact, 'bytes' | 'sha256' | 'uses'>
type OutputInspection = Inspection & {
  sourceSizes: Record<string, Size>
  selections: (Output & { uses: number[]; sources: Record<string, string> })[]
}

function selectedUses(uses: Use[], artifact: Output, burn: boolean): number[] {
  return uses.flatMap((use, index) => {
    const evidence = use.role === 'caption-evidence' || use.role === 'transcript'
    const audible = use.role === 'shot-audio' || use.role === 'audio'
    const selected = artifact.atMs !== undefined
      ? !audible && (!evidence || burn) && use.timeline.startMs <= artifact.atMs && artifact.atMs < use.timeline.endMs
      : artifact.role === 'captions' ? evidence : !evidence || burn
    return selected ? [index] : []
  })
}

export async function buildBundle({ operation, timeline, timelineSha256, variant, root, work, signal,
  originals, requiredDisclosures }: {
    operation: 'inspect' | 'preview' | 'render'; timeline: Timeline; timelineSha256: string; variant: Variant
    root: string; work: string; signal: AbortSignal; originals?: Originals; requiredDisclosures?: string[]
  }): Promise<OutputInspection | Manifest> {
  const sources = new Sources(timeline, variant.destination, root, work, signal, originals)
  const plan = await makePlan(timeline, variant, sources, requiredDisclosures)
  await measureText(plan, work, signal)
  const range = { startMs: 0, endMs: plan.durationMs }
  const facts = {
    version: 1 as const,
    project: timeline.project,
    revision: timeline.revision,
    timelineSha256,
    redactions: plan.redactions,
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
  const specs: Output[] = [
    { file: 'preview.png', role: 'placement-preview', atMs: plan.previewMs, size: plan.size },
  ]
  if (operation !== 'preview') {
    for (const format of variant.outputs) {
      if (format === 'mp4') specs.push({ file: 'video.mp4', role: 'video', range, size: plan.size })
      if (format === 'png') specs.push({ file: 'still.png', role: 'still', atMs: plan.stillMs, size: plan.size })
      if (format === 'vtt') specs.push({ file: 'captions.vtt', role: 'captions', range })
    }
  }
  const outputs = specs.map(spec => ({ ...spec, uses: selectedUses(plan.uses, spec, variant.captionStyle !== false) }))
  if (operation === 'inspect') {
    // Use the same half-open frame selections as the eventual artifact receipts.
    const selections = outputs.map(output => ({ ...output, sources: Object.fromEntries(output.uses.map(index => {
      const id = plan.uses[index].source
      return [id, facts.sources[id].revision]
    })) }))
    const sourceSizes = Object.fromEntries([...sources.assets].flatMap(([id, asset]) => asset.size ? [[id, asset.size]] : []))
    return { ...facts, operation, selections, sourceSizes }
  }
  if (operation === 'render' && plan.placement.issues.length) {
    throw new RenderError('PLACEMENT_CONFLICT', 'This variant has destination conflicts', plan.placement.issues)
  }
  const staging = join(work, 'bundle')
  await mkdir(staging, { mode: 0o700 })
  await renderMedia(plan, work, signal, operation === 'preview')
  if (outputs.some(output => output.role === 'captions')) {
    await writeFile(join(staging, 'captions.vtt'), webVtt(plan), { flag: 'wx', signal })
  }
  const artifacts = await Promise.all(outputs.map(async ({ uses, ...spec }) => ({
    ...spec, ...await fileDigest(join(staging, spec.file), signal), uses,
  })))
  const manifest: Manifest = { ...facts, operation, artifacts }
  await writeFile(join(staging, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx', signal })
  signal.throwIfAborted()
  return manifest
}
