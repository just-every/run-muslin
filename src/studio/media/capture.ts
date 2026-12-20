import { maxScenes, type Range, type Rect, type Size } from './types.ts'

export class CapturePlanError extends Error {}

function requireCapture(value: unknown, code: string): asserts value {
  if (!value) throw new CapturePlanError(code)
}

export type Runner = 'browser' | 'macos'
type BrowserTarget = { origin: string; url: string; sessionCheckURL: string; viewport: Size; storageState?: string }
type MacTarget = { bundleId: string; processId: number; windowId: number }
type Action = { type: 'observe' | 'click' | 'clickAt' | 'fill' | 'press'; x?: number; y?: number; selector?: string; value?: string }
type Step = { id: string; caption?: string; crop?: Rect; trim?: Partial<Range>;
  redact?: { regions?: Rect[]; captionTerms?: string[] }; action?: Action; expect?: string; settleMs?: number; durationMs?: number }
export type CapturePlan = { workspaceId: string; projectId: string; sessionId: string; rightsRef: string;
  previousTakeId?: string; environment: {name: string; demo: boolean; build?: string; ref?: string};
  target: BrowserTarget | MacTarget; steps: Step[] }

export function capturePlanFacts(plan: CapturePlan): CapturePlan {
  if (!('origin' in plan.target)) return plan
  const { storageState: _, ...target } = plan.target
  return { ...plan, target }
}

const identifier = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/
const takeIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const bundlePattern = /^[a-zA-Z0-9][a-zA-Z0-9.-]{0,254}$/
const control = /[\u0000-\u001f\u007f]/

function fields(value: unknown, allowed: string[], name: string): void {
  requireCapture(value && typeof value === 'object' && !Array.isArray(value), name)
  requireCapture(Object.keys(value).every(key => allowed.includes(key)), name)
}

function text(value: unknown, max: number, name: string): void {
  requireCapture(typeof value === 'string' && value.trim().length > 0 &&
    value.length <= max && !control.test(value), name)
}

function id(value: unknown, name: string, pattern = identifier): void {
  requireCapture(typeof value === 'string' && pattern.test(value), name)
}

function int(value: unknown, min: number, max: number, name: string): void {
  requireCapture(typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max, name)
}

function rect(value: Rect, name: string): void {
  fields(value, ['x', 'y', 'width', 'height'], name)
  int(value.x, 0, 8191, name)
  int(value.y, 0, 8191, name)
  int(value.width, 1, 8192, name)
  int(value.height, 1, 8192, name)
}

function scopedURL(value: string, origin: URL, name: string) {
  let url
  try { url = new URL(value) } catch { requireCapture(false, name) }
  requireCapture(url.origin === origin.origin && url.protocol === origin.protocol &&
    !url.username && !url.password, name)
  return url
}

function browserTarget(target: BrowserTarget) {
  fields(target, ['origin', 'url', 'sessionCheckURL', 'viewport', 'storageState'], 'invalid_browser_target')
  let origin
  try { origin = new URL(target.origin) } catch { requireCapture(false, 'invalid_origin') }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
  requireCapture(origin.origin === target.origin &&
    (origin.protocol === 'https:' || (origin.protocol === 'http:' && loopback)), 'invalid_origin')
  text(target.url, 2048, 'invalid_target_url')
  text(target.sessionCheckURL, 2048, 'invalid_session_check_url')
  scopedURL(target.url, origin, 'target_outside_origin')
  scopedURL(target.sessionCheckURL, origin, 'session_check_outside_origin')
  fields(target.viewport, ['width', 'height'], 'invalid_viewport')
  int(target.viewport.width, 240, 1920, 'invalid_viewport')
  int(target.viewport.height, 240, 1080, 'invalid_viewport')
  if (target.storageState !== undefined) text(target.storageState, 4096, 'invalid_storage_state_path')
}

export function checkBundleId(bundleId: unknown) {
  id(bundleId, 'invalid_bundle_id', bundlePattern)
}

function nativeTarget(target: MacTarget) {
  fields(target, ['bundleId', 'processId', 'windowId'], 'invalid_mac_target')
  checkBundleId(target.bundleId)
  int(target.processId, 1, 2147483647, 'invalid_process_id')
  int(target.windowId, 1, 4294967295, 'invalid_window_id')
}

function browserAction(action: Action, viewport: Size) {
  fields(action, ['type', 'selector', 'value', 'x', 'y'], 'invalid_action')
  switch (action.type) {
    case 'observe':
      fields(action, ['type'], 'invalid_action')
      break
    case 'click':
      fields(action, ['type', 'selector'], 'invalid_action')
      text(action.selector, 500, 'invalid_action_selector')
      break
    case 'clickAt':
      fields(action, ['type', 'x', 'y'], 'invalid_action')
      int(action.x, 0, viewport.width - 1, 'invalid_pointer')
      int(action.y, 0, viewport.height - 1, 'invalid_pointer')
      break
    case 'fill':
    case 'press':
      text(action.selector, 500, 'invalid_action_selector')
      fields(action, ['type', 'selector', 'value'], 'invalid_action')
      requireCapture(typeof action.value === 'string' && action.value.length <= 2000 &&
        !control.test(action.value), 'invalid_action_value')
      break
    default:
      requireCapture(false, 'invalid_action_type')
  }
}

function stepOptions(step: Step) {
  if (step.caption !== undefined) text(step.caption, 500, 'invalid_caption')
  if (step.crop !== undefined) rect(step.crop, 'invalid_crop')
  if (step.trim !== undefined) {
    fields(step.trim, ['startMs', 'endMs'], 'invalid_trim')
    requireCapture(step.trim.startMs !== undefined || step.trim.endMs !== undefined, 'invalid_trim')
    int(step.trim.startMs ?? 0, 0, 60000, 'invalid_trim')
    if (step.trim.endMs !== undefined) int(step.trim.endMs, (step.trim.startMs ?? 0) + 200, 60000, 'invalid_trim')
  }
  if (step.redact !== undefined) {
    fields(step.redact, ['regions', 'captionTerms'], 'invalid_redaction')
    const { regions = [], captionTerms = [] } = step.redact
    requireCapture(Array.isArray(regions) && regions.length <= 16 &&
      Array.isArray(captionTerms) && captionTerms.length <= 16 &&
      regions.length + captionTerms.length > 0, 'invalid_redaction')
    for (const region of regions) rect(region, 'invalid_redaction_region')
    for (const term of captionTerms) text(term, 120, 'invalid_redaction_term')
    requireCapture(captionTerms.every(term => step.caption?.toLowerCase().includes(term.toLowerCase())),
      'redaction_term_absent')
  }
}

export function checkPlan(value: unknown, runner: Runner): CapturePlan {
  fields(value, ['workspaceId', 'projectId', 'sessionId', 'rightsRef', 'environment', 'target',
    'steps', 'previousTakeId'], 'invalid_plan')
  const plan = value as CapturePlan
  for (const key of ['workspaceId', 'projectId', 'sessionId', 'rightsRef'] as const) id(plan[key], 'invalid_' + key)
  if (plan.previousTakeId !== undefined) id(plan.previousTakeId, 'invalid_previous_take', takeIdPattern)
  fields(plan.environment, ['name', 'demo', 'build', 'ref'], 'invalid_environment')
  text(plan.environment.name, 120, 'invalid_environment')
  requireCapture(typeof plan.environment.demo === 'boolean', 'missing_demo_mark')
  for (const key of ['build', 'ref'] as const) {
    if (plan.environment[key] !== undefined) text(plan.environment[key], 200, 'invalid_environment_' + key)
  }
  if (runner === 'browser') browserTarget(plan.target as BrowserTarget)
  else nativeTarget(plan.target as MacTarget)
  requireCapture(Array.isArray(plan.steps) && plan.steps.length >= 1 && plan.steps.length <= maxScenes,
    `invalid_steps: supply 1 to ${maxScenes} ordered steps`)
  const seen = new Set()
  for (const step of plan.steps) {
    const common = ['id', 'caption', 'crop', 'trim', 'redact']
    fields(step, [...common, ...(runner === 'browser' ? ['action', 'expect', 'settleMs'] : ['durationMs'])], 'invalid_step')
    id(step.id, 'invalid_step_id')
    requireCapture(!seen.has(step.id), 'duplicate_step_id')
    seen.add(step.id)
    stepOptions(step)
    if (runner === 'browser') {
      browserAction(step.action as Action, (plan.target as BrowserTarget).viewport)
      text(step.expect, 500, 'invalid_step_expectation')
      if (step.settleMs !== undefined) int(step.settleMs, 200, 5000, 'invalid_settle_time')
    } else {
      int(step.durationMs, 500, 20000, 'invalid_native_duration')
    }
  }
  return plan
}
