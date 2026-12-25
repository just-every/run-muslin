import {
  ToolRefusal, type AgentDoorOptions, type ApprovalSummary, type ClassAndFacts, type ClassId,
  type NativeTarget, type ToolContext, type ToolDefinition,
} from '../../modules/agent-door/index.ts'
import surface from '../../../agent-surface.json' with { type: 'json' }
import { paused, isStudioRole } from '../access.ts'
import { sends, type SendKind } from '../proof/sending.ts'
import { whatItDid } from './did.ts'
import { eventRef, type StudioEvent } from './events.ts'
import { payloadFields, payloadSchema } from './inputs.ts'
import { isStopCall, stopTools } from './letter-stops.ts'
import type { Shown } from './look.ts'
import { businessBatch, executeAs, isRecord, listsErasure, payloadOf, plainIds, type Execute } from './native.ts'
import { resourceName, resourceRef, resourceScope, resourceUri, type ResourceRef } from './resources.ts'
import { titles } from './titles.ts'

type Authority = { subject: string; widens: boolean }
export type Inspection = {
  classes: ClassAndFacts[]
  target: NativeTarget | null
  revision: number | null
  /** Opaque snapshot of the native facts and authority that execution must fence. */
  guard: string
  /** For a write: what is recorded about the things it names, under plain names. A request that waits for a person rests on these alone. */
  reads?: Record<string, unknown>
  summary?: ApprovalSummary
  authority?: Authority | null
  /** For a tool that writes to customers: the kind of message this call sends, or null when it sends none. */
  sends?: SendKind | null
}

export type NativeReceipt = {
  result: Record<string, unknown>
  resources?: ResourceRef[]
  events?: StudioEvent[]
  /** Shown beside this one reply. Kept out of result, which the door can retain. */
  picture?: Shown
}

const fixedClasses: Partial<Record<string, ClassId[]>> = {
  'generation.start': ['external', 'money'],
  'generation.reconcile': ['external'],
  'delivery.send': ['external'],
  'placement.publish': ['live'],
  'proof.request.send': ['external', 'access'],
  'rights.request': ['external'],
  'proof.erase': ['destructive'],
  'import.undo': ['destructive'],
}

// The only tool that writes to a customer. rights.request prepares a link that this one sends, and a delivery goes to
// a publishing system the company configured.
const sender = 'proof.request.send'
// The door ends this one with whether the owner's first yes is still missing, so agent-surface.json pins no text for it.
const sending = 'Send the scoped packet to its intended participant and record the transport receipt.'

// The owner can close these on /agents. Taking an import back stays open. So does a stop list, which brings no record in:
// it erases again and closes again.
const bringsIn: Partial<Record<string, ToolDefinition['imports']>> = {
  'import.preview': true, 'import.apply': true, 'import.reconcile': true,
  'archive.restore': ({ payload }) => !isRecord(payload) || payload.stops === undefined,
}

function inspection(value: unknown, readOnly: boolean): Inspection {
  if (!isRecord(value) || !Array.isArray(value.classes)
    || !(value.target === null || isRecord(value.target))
    || !(value.revision === null || typeof value.revision === 'number'
      && Number.isSafeInteger(value.revision) && value.revision >= 0)
    || typeof value.guard !== 'string' || !/^[A-Za-z0-9_.:-]{1,256}$/.test(value.guard)
    || (!readOnly && (!isRecord(value.summary) || !Object.keys(value.summary).length || !isRecord(value.reads)))) {
    throw new ToolRefusal('native_inspection_invalid','Muslin answered this call\'s inspection in a shape the door cannot read; nothing ran.',{next:'Report native_inspection_invalid with the tool name to the person you work for and carry on with other tools.'})
  }
  return value as Inspection
}

// Base has already resolved the active operator, effective scopes and policy.
// Its events reader checks each resource separately, even for non-editors.
export function studioToolFilter(db: D1Database): NonNullable<AgentDoorOptions['filterTools']> {
  return async ({ person }, names) => {
    if (isStudioRole(person.role) && !await paused({ db })) return names
    return names.filter(name => name === 'muslin.events.list')
  }
}

export function studioTools(execute: Execute, origin = 'this installation\'s origin', show?: (picture: Shown) => void): ToolDefinition[] {
  const fields = payloadFields(origin)
  return [...stopTools(execute), ...surface.tools.flatMap(({ name, scope, readOnly, description: declared, classes, clauses }) => {
    if (name === 'muslin.events.list' || name === 'muslin.outside.list' || isStopCall(name)) return []
    const action = name.slice('muslin.'.length)
    const plain = plainIds[action] && Object.fromEntries(plainIds[action].map(id => [id, { type: 'string' } as const]))
    const description = action === sender ? sending : declared!
    const plans = new WeakMap<Record<string, unknown>, Inspection>()
    const inspect = async (args: Record<string, unknown>, ctx: ToolContext, replay = false) =>
      inspection(await executeAs(execute, 'agent.inspect', { action, payload: payloadOf(action, args), replay }, ctx), readOnly)
    const plan = async (args: Record<string, unknown>, ctx: ToolContext) => {
      const candidate = plans.get(args)
      if (candidate) return candidate
      const fresh = await inspect(args, ctx)
      plans.set(args, fresh)
      return fresh
    }

    const tool: ToolDefinition = {
      name, scope, readOnly, clauses, classes: classes as ClassId[],
      title: titles[action] ?? description, description,
      inputSchema: {
        type: 'object', properties: { payload: payloadSchema(fields[action]), ...plain }, additionalProperties: false,
        // Model clients refuse a choice at the top of a schema, so payloadOf says when neither form was sent.
        ...(plain ? {} : { required: ['payload'] }),
      },
      outputSchema: { type: 'object' }, untrusted: true,
      async target(args, ctx) { return (await plan(args, ctx)).target },
      async classify(args, ctx, completed) {
        if (completed) {
          // Admit current access before letting Base return its retained receipt.
          await inspect(args, ctx, true)
          return [...completed]
        }
        const { classes: facts, authority } = await plan(args, ctx)
        const access = facts.find(item => item?.class === 'access')
        const direction = authority ? authority.widens ? 'widens' : 'narrows' : undefined
        if (!listsErasure(action, payloadOf(action, args)) && fixedClasses[action]?.some(required => !facts.some(item => item?.class === required))
          || Boolean(access) !== Boolean(authority) || access?.facts?.direction !== direction) {
          throw new ToolRefusal('native_classification_invalid','Muslin answered this call\'s classification in a shape the door cannot read; nothing ran.',{next:'Report native_classification_invalid with the tool name to the person you work for and carry on with other tools.'})
        }
        return facts
      },
      async run(args, ctx) {
        const { revision, guard } = await plan(args, ctx)
        const response = await executeAs(execute, action, payloadOf(action, args), ctx, { revision, guard, writeBatch: readOnly ? undefined : businessBatch(ctx) })
        // An invalid native receipt can follow a committed effect. Return an
        // output-schema failure so Base retains the idempotency claim.
        const invalid = { result: null }
        if (!isRecord(response) || !isRecord(response.result)
          || response.resources !== undefined && !Array.isArray(response.resources)
          || response.events !== undefined && !Array.isArray(response.events)) return invalid
        const resources = []
        for (const value of response.resources ?? []) {
          const ref = resourceRef(value)
          if (!ref) return invalid
          if (ctx.scopes.includes(resourceScope(ref.kind))) resources.push({ uri: resourceUri(ref), name: resourceName(ref) })
        }
        const events = (response.events ?? []).map(eventRef)
        if (events.some(event => !event) || readOnly && events.length) return invalid
        for (const event of events) {
          if (event) ctx.emit(event.type, resourceUri(event.resource))
        }
        if (response.picture) show?.(response.picture as Shown)
        const did = whatItDid(action, response.result)
        return { result: response.result, resources, ...(did && { did }) }
      },
    }

    if (!readOnly) {
      tool.revision = async (args, ctx) => (await plan(args, ctx)).revision
      tool.reads = async (args, ctx) => (await plan(args, ctx)).reads!
      tool.summary = async (args, ctx) => (await plan(args, ctx)).summary!
    }
    const imports = bringsIn[action]
    if (imports) tool.imports = imports
    if (action === sender) {
      tool.title = 'Email a customer a request'
      // The first message of each kind waits for the owner. They can let later ones of that kind go out.
      tool.standing = {
        words: sends,
        async kind(args, ctx) {
          const { sends: kind } = await plan(args, ctx)
          if (kind === undefined) throw new ToolRefusal('native_inspection_invalid','Muslin did not say what this call sends to a customer; nothing ran.',{next:'Report native_inspection_invalid with the tool name to the person you work for and carry on with other tools.'})
          return kind
        },
      }
    }
    if (classes.includes('access')) {
      tool.authority = async (args, ctx) => {
        const { authority } = await plan(args, ctx)
        if (authority == null) return null
        if (typeof authority.subject !== 'string' || !authority.subject.trim() || typeof authority.widens !== 'boolean') {
          throw new ToolRefusal('native_authority_invalid','Muslin answered this call\'s authority check in a shape the door cannot read; nothing ran.',{next:'Report native_authority_invalid with the tool name to the person you work for and carry on with other tools.'})
        }
        return authority
      }
    }
    return [tool]
  })]
}
