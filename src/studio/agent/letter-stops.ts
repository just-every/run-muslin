import type { JsonSchemaObject, ToolDefinition } from '../../modules/agent-door/index.ts'
import surface from '../../../agent-surface.json' with { type: 'json' }
import { STOP_CALLS } from '../letters/company-stops.ts'
import { businessBatch, executeAs, type Execute } from './native.ts'

/** The two calls every tool of the company has. They take their fields at the top level, without a payload. */
export const isStopCall = (name: string) => name === 'muslin.stops.read' || name === 'muslin.stops.take'

export function stopTools(execute: Execute): ToolDefinition[] {
  return surface.tools.filter(tool => isStopCall(tool.name)).map(({ name, scope, readOnly, clauses }) => {
    const action = name.slice('muslin.'.length)
    const { title, description, input, output } = readOnly ? STOP_CALLS.read : STOP_CALLS.take
    return {
      name, title, description, scope, readOnly, clauses, classes: ['standard'], untrusted: true,
      inputSchema: input as unknown as JsonSchemaObject, outputSchema: output as unknown as JsonSchemaObject,
      classify: () => [{ class: 'standard', facts: { measure: 1 } }],
      ...(!readOnly && { summary: (args: Record<string, unknown>) =>
        ({ items: [`Write no more letters to ${(args.stops as unknown[]).length} people who said stop`] }) }),
      async run(args, ctx) {
        return { result: await executeAs(execute, action, args, ctx, { revision: null, guard: action, writeBatch: readOnly ? undefined : businessBatch(ctx) }) }
      },
    }
  })
}
