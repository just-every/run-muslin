import { capturePlanFacts, checkPlan, type CapturePlan, type Runner } from './media/capture.ts'
import { fingerprint, isDigest, sameFacts } from './provenance.ts'
import { Refusal, type Input } from './store.ts'

const types: Record<string, string> = {
  'video.mp4': 'video/mp4', 'still.png': 'image/png', 'thumb.png': 'image/png', 'captions.vtt': 'text/vtt',
}

export type Capture = { runner: Runner; plan: CapturePlan; sha256: string }
type MediaFile = { file: string; mediaType: string; bytes: number; sha256: string }
type CaptureStep = {
  id: string; state: string; directory?: string; startedAt: string; endedAt: string
  original?: { sha256: string; files: number }
  media?: { files: MediaFile[] }
}
type Manifest = {
  schemaVersion: number; sourceType: string; visibility: string; planSha256?: string
  invocation?: {captureId: string; startId: string}
  takeId: string; runner: Runner; workspaceId: string; projectId: string; sessionId: string; rightsRef: string
  environment: CapturePlan['environment']; target: unknown; previousTakeId?: string
  state: string; steps: CaptureStep[]; stop?: {reason: string; stepId?: string}
}

/** Resolve the runner's own observation for this authorized invocation in server-side code. */
export type ObserveCapture = (request: {
  captureId: string; startId: string; actor: string; capture: Capture
}) => Promise<unknown>

export async function prepareCapture(input: Input): Promise<Capture> {
  const { runner } = input
  if (runner !== 'browser' && runner !== 'macos') throw new Refusal('Select browser or macOS capture')
  const spec = input.plan ?? Object.fromEntries(
    ['workspaceId', 'projectId', 'sessionId', 'rightsRef', 'previousTakeId', 'environment', 'target', 'steps']
      .filter(key => Object.hasOwn(input, key)).map(key => [key, input[key]]))
  let plan
  try {
    plan = capturePlanFacts(checkPlan(spec, runner))
  } catch (error) {
    throw new Refusal(error instanceof Error ? error.message : 'Invalid capture plan')
  }
  return { runner, plan, sha256: await fingerprint(plan) }
}

export function captureReceipt(expected: Capture, input: unknown): Manifest {
  const manifest = input as Manifest
  const { plan } = expected
  const target = 'origin' in plan.target
    ? { origin: plan.target.origin, path: new URL(plan.target.url).pathname, viewport: plan.target.viewport }
    : plan.target
  if (!manifest || manifest.schemaVersion !== 2 || manifest.sourceType !== 'product-capture' ||
      manifest.visibility !== 'private' || manifest.planSha256 !== expected.sha256 ||
      manifest.runner !== expected.runner || manifest.workspaceId !== plan.workspaceId ||
      manifest.projectId !== plan.projectId || manifest.sessionId !== plan.sessionId ||
      manifest.rightsRef !== plan.rightsRef || manifest.previousTakeId !== plan.previousTakeId ||
      !sameFacts(manifest.environment, plan.environment) || !sameFacts(manifest.target, target) ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(manifest.takeId) ||
      !['complete', 'stopped', 'recording'].includes(manifest.state) ||
      !Array.isArray(manifest.steps) || manifest.steps.length !== plan.steps.length ||
      manifest.steps.some((step, index) => step?.id !== plan.steps[index].id)) {
    throw new Refusal('Capture receipt differs from the selected target, session or ordered steps')
  }
  if (manifest.state === 'complete' && (manifest.stop || manifest.steps.some(step => step.state !== 'verified'))) {
    throw new Refusal('A complete take requires every ordered step to be verified without a stop')
  }
  return manifest
}

export function captureFile(expected: Capture, input: unknown, stepId: string, filename: string) {
  const manifest = captureReceipt(expected, input)
  const step = manifest.steps.find(item => item.id === stepId)
  if (step?.state !== 'verified' || !Array.isArray(step.media?.files) ||
      !isDigest(step.original?.sha256) || !Number.isSafeInteger(step.original?.files) || step.original!.files < 1 ||
      !Number.isFinite(Date.parse(step.startedAt)) || Date.parse(step.endedAt) < Date.parse(step.startedAt) ||
      !Number.isFinite(Date.parse(step.endedAt))) throw new Refusal('Select a completed capture step')
  const selected = step.media.files.filter(file => file?.file === filename)
  const file = selected[0]
  if (selected.length !== 1 || !Object.hasOwn(types, filename) || file.mediaType !== types[filename] ||
      !isDigest(file.sha256) || !Number.isSafeInteger(file.bytes) || file.bytes < 1) {
    throw new Refusal('Select an exact media file from this step')
  }
  return { manifest, step, file, originalSha256: step.original!.sha256 }
}
