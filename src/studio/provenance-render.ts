import type { Manifest } from '../../scripts/render/types.ts'
import type { Asset } from './library/index.ts'
import type { Use } from './rights/index.ts'

export type RenderPlan = {
  editId: string
  timelineSha256: string
  variant: string
  file: 'video.mp4' | 'still.png'
  alt: string
  use: Use
  grantIds: string[]
  disclosures: string[]
  sources: Record<string, Pick<Asset, 'digest' | 'byteLength' | 'origin' | 'provenance'>>
}
export type RenderExecution = {
  plan: RenderPlan
  planSha256: string
  document: string
  originals: ReadonlyMap<string, { bytes: Uint8Array; sha256: string }>
}

/** Run the saved plan against the original bytes in a trusted execution context. */
export type ReplayRender = (execution: RenderExecution) => Promise<Manifest>
