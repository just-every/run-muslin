import { ToolRefusal, type Principal, type ToolContext } from '../../modules/agent-door/index.ts'

export type Execute = (actor: string, action: string, input: Record<string, unknown>) => Promise<unknown>

type Admission = Pick<ToolContext, 'person' | 'agent' | 'scopes' | 'consent' | 'clientId'
  | 'idempotencyKey' | 'approvers'> & {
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

export function executeAs(
  execute: Execute, action: string, payload: Record<string, unknown>, ctx: Identity | ToolContext,
  check?: { revision: number | null; guard: string },
): Promise<unknown> {
  const input: AgentInput = { ...payload }
  const admission = Object.freeze({
    person: Object.freeze({ ...ctx.person }), agent: Object.freeze({ ...ctx.agent }),
    scopes: Object.freeze([...ctx.scopes]), consent: ctx.consent, clientId: ctx.clientId,
    operationId: ctx.operationId, idempotencyKey: ctx.idempotencyKey ?? null,
    approvers: 'approvers' in ctx ? ctx.approvers : Object.freeze([]),
    ...check,
  })
  Object.defineProperty(input, admissionKey, { value: admission })
  return execute(admission.person.id, action, input)
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function payloadOf(args: Record<string, unknown>): Record<string, unknown> {
  if (!isRecord(args.payload)) throw new ToolRefusal('invalid_arguments','Arguments need a payload object holding the studio action\'s fields; nothing ran.',{next:'Resend with arguments {payload: {...}} as the tool\'s inputSchema describes.'})
  // Each callback gets its own copy, so native validation cannot modify Base's
  // saved arguments or the input seen by a later policy callback.
  return structuredClone(args.payload)
}
