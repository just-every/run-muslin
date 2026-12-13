import { requireCapture } from './errors.mjs'

const identifier = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/
const takeIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const bundlePattern = /^[a-zA-Z0-9][a-zA-Z0-9.-]{0,254}$/
const control = /[\u0000-\u001f\u007f]/

function fields(value, allowed, name) {
  requireCapture(value && typeof value === 'object' && !Array.isArray(value), name)
  requireCapture(Object.keys(value).every(key => allowed.includes(key)), name)
}

function text(value, max, name) {
  requireCapture(typeof value === 'string' && value.trim().length > 0 &&
    value.length <= max && !control.test(value), name)
}

function id(value, name, pattern = identifier) {
  requireCapture(typeof value === 'string' && pattern.test(value), name)
}

function int(value, min, max, name) {
  requireCapture(Number.isInteger(value) && value >= min && value <= max, name)
}

function rect(value, name) {
  fields(value, ['x', 'y', 'width', 'height'], name)
  int(value.x, 0, 8191, name)
  int(value.y, 0, 8191, name)
  int(value.width, 1, 8192, name)
  int(value.height, 1, 8192, name)
}

function scopedURL(value, origin, name) {
  let url
  try { url = new URL(value) } catch { requireCapture(false, name) }
  requireCapture(url.origin === origin.origin && url.protocol === origin.protocol &&
    !url.username && !url.password, name)
  return url
}

function browserTarget(target) {
  fields(target, ['origin', 'url', 'sessionCheckURL', 'viewport', 'storageState'], 'invalid_browser_target')
  let origin
  try { origin = new URL(target.origin) } catch { requireCapture(false, 'invalid_origin') }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
  requireCapture(origin.origin === target.origin &&
    (origin.protocol === 'https:' || (origin.protocol === 'http:' && loopback)), 'invalid_origin')
  scopedURL(target.url, origin, 'target_outside_origin')
  scopedURL(target.sessionCheckURL, origin, 'session_check_outside_origin')
  fields(target.viewport, ['width', 'height'], 'invalid_viewport')
  int(target.viewport.width, 240, 1920, 'invalid_viewport')
  int(target.viewport.height, 240, 1080, 'invalid_viewport')
  if (target.storageState !== undefined) text(target.storageState, 4096, 'invalid_storage_state_path')
}

export function checkBundleId(bundleId) {
  id(bundleId, 'invalid_bundle_id', bundlePattern)
}

function nativeTarget(target) {
  fields(target, ['bundleId', 'processId', 'windowId'], 'invalid_mac_target')
  checkBundleId(target.bundleId)
  int(target.processId, 1, 2147483647, 'invalid_process_id')
  int(target.windowId, 1, 4294967295, 'invalid_window_id')
}

function browserAction(action, viewport) {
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

function stepOptions(step) {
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

export function checkPlan(plan, runner) {
  fields(plan, ['workspaceId', 'projectId', 'sessionId', 'rightsRef', 'environment', 'target',
    'steps', 'previousTakeId'], 'invalid_plan')
  for (const key of ['workspaceId', 'projectId', 'sessionId', 'rightsRef']) id(plan[key], 'invalid_' + key)
  if (plan.previousTakeId !== undefined) id(plan.previousTakeId, 'invalid_previous_take', takeIdPattern)
  fields(plan.environment, ['name', 'demo', 'build', 'ref'], 'invalid_environment')
  text(plan.environment.name, 120, 'invalid_environment')
  requireCapture(typeof plan.environment.demo === 'boolean', 'missing_demo_mark')
  for (const key of ['build', 'ref']) {
    if (plan.environment[key] !== undefined) text(plan.environment[key], 200, 'invalid_environment_' + key)
  }
  if (runner === 'browser') browserTarget(plan.target)
  else nativeTarget(plan.target)
  requireCapture(Array.isArray(plan.steps) && plan.steps.length >= 1 && plan.steps.length <= 20, 'invalid_steps')
  const seen = new Set()
  for (const step of plan.steps) {
    const common = ['id', 'caption', 'crop', 'trim', 'redact']
    fields(step, [...common, ...(runner === 'browser' ? ['action', 'expect', 'settleMs'] : ['durationMs'])], 'invalid_step')
    id(step.id, 'invalid_step_id')
    requireCapture(!seen.has(step.id), 'duplicate_step_id')
    seen.add(step.id)
    stepOptions(step)
    if (runner === 'browser') {
      browserAction(step.action, plan.target.viewport)
      text(step.expect, 500, 'invalid_step_expectation')
      if (step.settleMs !== undefined) int(step.settleMs, 200, 5000, 'invalid_settle_time')
    } else {
      int(step.durationMs, 500, 20000, 'invalid_native_duration')
    }
  }
  return plan
}
