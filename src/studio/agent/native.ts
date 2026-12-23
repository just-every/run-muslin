import { runningPair } from '../../modules/agent-door/pairing.ts'
import { prepareBearerWrite, ToolRefusal, type Principal, type ToolContext } from '../../modules/agent-door/index.ts'

export type Execute = (actor: string, action: string, input: Record<string, unknown>) => Promise<unknown>

type Admission = Pick<ToolContext, 'person' | 'agent' | 'scopes' | 'consent' | 'clientId'
  | 'idempotencyKey' | 'approvers' | 'standing'> & {
  readonly writeBatch?: ToolContext['approvalBatch']
  readonly operationId?: string
  readonly revision?: number | null
  readonly guard?: string
}
type Identity = Pick<Principal, 'person' | 'agent' | 'scopes' | 'consent' | 'clientId' | 'operationId' | 'idempotencyKey'>

const admissionKey: unique symbol = Symbol('Muslin agent admission')
type AgentInput = Record<string, unknown> & { [admissionKey]?: Readonly<Admission> }

/** Read trusted, in-process admission metadata at the shared native dispatcher. */
export function agentAdmission(input: Record<string, unknown>): Readonly<Admission> | undefined {
  return (input as AgentInput)[admissionKey]
}

/** With an address alone, an erasure only names what it would take. */
export function listsErasure(action: string, input: Record<string, unknown>) {
  return action === 'proof.erase' && input.email !== undefined && input.recordIds === undefined && input.requestId === undefined
}

// Only a live mutation context can prepare the original bearer predicate.
// A failed assertion rolls back the entire D1 batch, including dependent rows.
export function businessBatch(ctx: ToolContext): ToolContext['approvalBatch'] {
  if (!ctx.consent && !ctx.approvalBatch) return undefined
  return async (primary, dependents = []) => {
    const guard = prepareBearerWrite(ctx, `SELECT json_extract('[]','$[studio_authority_lost')
      WHERE NOT EXISTS (SELECT 1 FROM oa_operators WHERE id=? AND status='active' AND role IN ('owner','admin'))
        OR NOT ${runningPair}
        OR EXISTS (SELECT 1 FROM agent_door_state WHERE local_paused=1 OR json_extract(envelope,'$.paused')=1)
        OR NOT`, ctx.person.id)
    try {
      if (ctx.approvalBatch) {
        const [result, , ...rest] = await ctx.approvalBatch(primary, [guard, ...dependents])
        return [result, ...rest]
      }
      return (await ctx.db.batch([guard, primary, ...dependents])).slice(1)
    } catch (error) {
      if (error instanceof Error && error.message.includes('$[studio_authority_lost'))
        throw new ToolRefusal('write_refused', 'Access changed before the studio write. Check current authority.')
      throw error
    }
  }
}

export function executeAs(
  execute: Execute, action: string, payload: Record<string, unknown>, ctx: Identity | ToolContext,
  check?: { revision: number | null; guard: string; writeBatch?: ToolContext['approvalBatch'] },
): Promise<unknown> {
  const input: AgentInput = { ...payload }
  const admission = Object.freeze({
    person: Object.freeze({ ...ctx.person }), agent: Object.freeze({ ...ctx.agent }),
    scopes: Object.freeze([...ctx.scopes]), consent: ctx.consent, clientId: ctx.clientId,
    operationId: ctx.operationId, idempotencyKey: ctx.idempotencyKey ?? null,
    approvers: 'approvers' in ctx ? ctx.approvers : Object.freeze([]),
    // Set while a call runs on the owner's lasting yes. The write that sends must still find it.
    standing: 'standing' in ctx ? ctx.standing : undefined,
    ...check,
  })
  Object.defineProperty(input, admissionKey, { value: admission })
  return execute(admission.person.id, action, input)
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** muslin.outside.list names a read by plain IDs, so these reads take them beside payload too. The first one is required. */
export const plainIds: Partial<Record<string, readonly string[]>> = {
  'proof.response.read': ['requestId', 'reviewId'],
  'proof.rights.inspect': ['requestId', 'sourceId'],
  'grant.find': ['assetId'],
  'asset.search': ['query'],
}
export const callsByIds = (action: string, args: Record<string, unknown>) =>
  args.payload === undefined && typeof args[plainIds[action]?.[0] ?? ''] === 'string'

export function payloadOf(action: string, args: Record<string, unknown>): Record<string, unknown> {
  if (callsByIds(action, args)) {
    const { sourceId, ...ids } = Object.fromEntries(plainIds[action]!.flatMap(name => args[name] === undefined ? [] : [[name, args[name]]]))
    return sourceId === undefined ? ids : { ...ids, subject: { kind: 'source', id: sourceId } }
  }
  if (!isRecord(args.payload)) throw new ToolRefusal('invalid_arguments','Arguments need a payload object holding the studio action\'s fields; nothing ran.',{next:'Resend with arguments {payload: {...}} as the tool\'s inputSchema describes.'})
  // Each callback gets its own copy, so native validation cannot modify Base's
  // saved arguments or the input seen by a later policy callback.
  return structuredClone(args.payload)
}
