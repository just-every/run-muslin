import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fingerprint } from '../../src/studio/provenance.ts'
import type { RenderExecution } from '../../src/studio/provenance-render.ts'
import { hash } from '../../src/studio/store.ts'
import { buildBundle } from './bundle.ts'
import { parseTimeline, requireValue, selectVariant } from '../../src/studio/media/validate.ts'
import type { Manifest } from '../../src/studio/media/types.ts'

export async function replayRender(execution: RenderExecution, cancellation?: AbortSignal): Promise<Manifest> {
  const { plan, planSha256, document, originals } = execution
  const signal = AbortSignal.any([AbortSignal.timeout(120_000), ...(cancellation ? [cancellation] : [])])
  signal.throwIfAborted()
  requireValue(planSha256 === await fingerprint(plan) &&
    plan.timelineSha256 === await hash(new TextEncoder().encode(document)), 'Render plan integrity check failed')
  const timeline = parseTimeline(JSON.parse(document))
  const variant = selectVariant(timeline, plan.variant)
  requireValue(timeline.destinations[variant.destination].channel === plan.use.channel, 'Render destination differs from authorization')
  for (const [id, expected] of Object.entries(plan.sources)) {
    const original = originals.get(id)
    requireValue(original?.sha256 === expected.digest && original.bytes.length === expected.byteLength,
      `Source revision ${id} differs from authorization`, 'SOURCE_DIGEST')
  }
  const work = await mkdtemp(join(tmpdir(), '.muslin-replay-'))
  try {
    const manifest = await buildBundle({ operation: 'render', timeline, timelineSha256: plan.timelineSha256,
      variant, root: work, work, signal, originals, requiredDisclosures: plan.disclosures })
    requireValue(manifest.operation === 'render' && manifest.artifacts.some(item => item.file === plan.file),
      'The authorized rendition is missing')
    requireValue(Object.values(manifest.sources).every(source => plan.sources[source.revision]?.digest === source.sha256),
      'Rendered sources differ from authorization', 'SOURCE_DIGEST')
    return manifest
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
