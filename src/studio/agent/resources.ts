import type { ResourceDefinition } from '../../modules/agent-door/index.ts'
import surface from '../../../agent-surface.json' with { type: 'json' }
import { executeAs, isRecord, type Execute } from './native.ts'

const labels = {
  brief: 'Versioned brief',
  source: 'Source manifest',
  capture: 'Capture map',
  claim: 'Claim evidence',
  grant: 'Restricted grant',
  delivery: 'Delivery receipt',
  job: 'Job receipt',
  'proof-request': 'Customer request status',
  placement: 'Placement receipt',
}
export type ResourceKind = keyof typeof labels
export type ResourceRef = { kind: ResourceKind; id: string }

export function resourceRef(value: unknown): ResourceRef | null {
  if (!isRecord(value) || typeof value.kind !== 'string' || !Object.hasOwn(labels, value.kind)
    || typeof value.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(value.id)) return null
  return { kind: value.kind as ResourceKind, id: value.id }
}

export const resourceUri = ({ kind, id }: ResourceRef) => `muslin://${kind}/${encodeURIComponent(id)}`
export const resourceName = ({ kind }: ResourceRef) => labels[kind]
export function resourceScope(kind: ResourceKind) {
  if (kind === 'proof-request') return 'studio:evidence:status'
  if (kind === 'claim' || kind === 'grant') return `studio:evidence:${kind}`
  return `studio:resource:${kind}`
}

export function studioResources(execute: Execute): ResourceDefinition[] {
  return surface.resources.map(uriTemplate => {
    const kind = new URL(uriTemplate).hostname as ResourceKind
    const scope = resourceScope(kind)
    return {
      uriTemplate, name: labels[kind], scope, localDiscoveryScope: scope, classes: ['sensitive'],
      classify: () => [{ class: 'sensitive', facts: { kind, measure: 1 } }],
      async read(uri, ctx) {
        if (!ctx.scopes.includes(scope)) return null
        const id = uri.slice(`muslin://${kind}/`.length)
        let decoded: string
        try { decoded = decodeURIComponent(id) } catch { return null }
        const ref = resourceRef({ kind, id: decoded })
        if (!ref || resourceUri(ref) !== uri) return null
        const value = await executeAs(execute, 'agent.resource.read', ref, ctx)
        return isRecord(value) ? { json: value, untrusted: true } : null
      },
    }
  })
}
