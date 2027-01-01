import type { Bindings } from '../../auth.server.ts'
import {
  createAgentDoor, isAgentDoorPath, ToolRefusal, type AgentDoorOptions, type Capability, type Person,
} from '../../modules/agent-door/index.ts'
import { specialistKeyPath, specialistKeyResponse } from '../../modules/specialist-events/challenge.ts'
import surface from '../../../agent-surface.json' with { type: 'json' }
import { STOP_ROUND, STOP_SCOPES } from '../letters/company-stops.ts'
import { throughRelay } from '../letters/relay.ts'
import { agentPeople, agentTrust, installerRing, ownKeys } from './bindings.ts'
import { eventPairing, eventRef, type StudioEvent } from './events.ts'
import { withPicture, type Shown } from './look.ts'
import { callsByIds, executeAs, isRecord, payloadOf, type Execute } from './native.ts'
import { outsideList } from './outside.ts'
import { withOwnWords } from './page-words.ts'
import { prompts } from './prompts.ts'
import { resourceUri, studioResources } from './resources.ts'
import { studioToolFilter, studioTools } from './tools.ts'

export { agentAdmission, listsErasure } from './native.ts'
export { sendDueStudioEvent, studioEventStatement } from './events.ts'
export type { Inspection, NativeReceipt } from './tools.ts'
export type { StudioEvent } from './events.ts'

function studioDoor(env: Bindings, execute: Execute, show?: (picture: Shown) => void) {
  const people = agentPeople(env)
  const resources = studioResources(execute)
  const installer: NonNullable<AgentDoorOptions['installer']> = {
    keys: installerRing(env),
    async sponsor() {
      const owner = await env.DB.prepare(`
        SELECT o.id FROM oa_bootstrap b JOIN oa_operators o ON o.id=b.claim_id
        WHERE b.singleton=1 AND o.role='owner' AND o.status='active'
      `).first<{ id: string }>()
      return owner ? people.person(owner.id) : null
    },
    jobs: [{
      id: 'muslin-studio', specialist: surface.specialist, title: 'Operate the media studio',
      scopes: [
        'studio:read', 'studio:edit', 'studio:capture', 'studio:render', 'studio:delivery',
        'studio:proof', 'studio:contact', 'studio:rights', 'studio:removal', 'studio:transfer',
        'studio:evidence:response', 'studio:evidence:revision', 'studio:evidence:source',
        'studio:evidence:rights', 'studio:evidence:cut', STOP_SCOPES.read, STOP_SCOPES.take,
        ...resources.flatMap(resource => resource.scope ? [resource.scope] : []),
      ],
    }, {
      id: 'muslin-archive', title: 'Move studio archives', scopes: ['studio:archive'],
    }, {
      id: 'muslin-erasure', title: 'Exercise native evidence erasure', scopes: ['studio:erasure'],
    }],
  }
  return createAgentDoor({
    seed: surface.seed, name: 'Muslin', specialist: surface.specialist,
    instructions: 'Prepare and release product demos and permissioned customer evidence through the sponsoring operator. Use the current rights and destination receipts, and skip prohibited promotion. '
      + 'Start every session by looking for new answers and withdrawals from customers: outside.list where tools/list has it, otherwise placement.find for openWithdrawals and proof.request.status for latestAnswers. '
      + 'To turn a product capture into a live creative: asset.ingest (for a local file send sha256 and bytes, run upload and repeat with a fresh idempotency_key), brief.save, rights.record_evidence from permission you were given, rights.check, variant.make once per version, job.status with look:true to see each one, then placement.publish for the ones worth showing. '
      + 'With a key the owner made in /agents/keys, rights.record_evidence is not listed: for a company picture use rights.check and follow askOwner. Put the holder and exact proposed terms in the link fragment privately for the owner. Only after confirmation, check again with the installation publisher. For an unchanged PNG or JPEG use format finished in both rights.check and variant.make. For other originals ask the owner to record actual permission under Rights in /app. '
      + 'To see what customers did since you last looked, call outside.list with since and open what waits. '
      + 'To move a company here from other tools, read https://run-muslin.com/docs/moving-in first. Ask once for a grant with studio:transfer (the import tools, not listed without it), studio:evidence:source (reading back what customers gave), studio:proof and studio:evidence:status (preparing requests), and studio:contact (sending them). Then import.preview, import.apply, then read it back with asset.search (imported, permission, inUse, query). Send an original too large for one call in parts, up to 8 MiB. An imported permission is history and never allows a use here. Only a person can say which files the company made: write them a .json file with product, sourceSet, rightsRef and sourceIds to confirm under Import sources. Ask once, with proof.request.prepare, and skip anyone asset.search already shows a request for, unless it was cancelled before a mail left (it then has no mail field), or who said no. '
      + 'To ask a customer for a story: proof.request.prepare, settle its managedIssues, proof.request.send, then read proof.request.status until they answer. If its state is refused, the owner said no to the mail. proof.request.cancel calls one off until they answer, also after its mail left: tell the person you work for what its means field says. Read it for one request a day: latestAnswers names the ten newest answers to all of them, and ownerMail in each whether the person who asked was mailed. If they were not, tell them yourself. '
      + 'When a customer says yes by mail or in a call instead (this needs studio:rights, which no key from /agents/keys opens): proof.source.attach with their words and no receiptId, rights.record_evidence with that sourceId for exactly what they allowed, then asset.ingest without receiptId. It counts once a person approved the record or confirmed it in the studio. An end date they give later goes into one more record of the same use, and the card closes on that day. '
      + STOP_ROUND('muslin', throughRelay(env)) + ' '
      + 'To post a permitted version with another tool: rights.check with cutId, send that tool the exact file, placement.record when it is scheduled or posted, add its url and results later with placementId. Neither a download nor a logged address proves publication. Verify it with the publisher. '
      + 'While a customer\'s piece has a copy on record, call placement.find each day: openWithdrawals comes first in it, with what is left to take down, the next step for each copy and whether the owner was mailed. If they were not, tell them yourself. '
      + 'endingUses names the uses that pass their last day within 14 days, and ended ones with outstanding copies outside Muslin: plan each removal, or ask for a new yes in a new request before the day comes. '
      + 'When somebody asks what you may show, what is new or what must come down, call placement.find with overview:true. Read the recorded places, who allowed each use and until when. Report unclear entries. Treat outside copies as outstanding until removal is confirmed. Neither shown nor stillUp proves publication. '
      + 'When permission is withdrawn, managed links close by themselves, but the code around them on a page stays until somebody takes it out; then placement.remove. For every other copy work through placement.find with the customer\'s requestId, or copies:external and horizon, take each one down with the tool that posted it, then placement.reconcile with what it confirmed. If they took back only one use, have them asked once about the others in stillAllowed. Their own page lists where their words stand, so write destinations they understand. '
      + 'When somebody asks for everything about them to go: proof.erase with their email lists it, then again with recordIds. '
      + 'A tool named here that tools/list does not hold is not open to this grant: tell the person you work for what you would need it for. '
      + 'Looking makes nothing public. Resolve relative links at this origin. Check each managed link’s audience and territory before sharing. A direct picture can still work after its walkthrough closes. Check walkthrough.allStepsAvailable in the overview and use placement.find with sequenceId to match ordered parts to placement IDs. Compare versions with placement.find and serves:true. Each tool lists its payload fields in inputSchema.',
    origin: env.AUTH_ORIGIN, db: env.DB, trust: agentTrust(env), people,
    capabilities: surface.capabilities as Capability[],
    tools: [...studioTools(execute, env.AUTH_ORIGIN, show), outsideList(execute)], resources, prompts,
    notTools: surface.notTools as AgentDoorOptions['notTools'],
    installer, ownKeys, imports: { setting: env.RER_IMPORT_DOOR },
    filterTools: studioToolFilter(env.DB),
    // Approval execution has a saved principal, without the original bearer.
    // Recheck the exact grant, including supersession, before a held read runs.
    async currentScopes(principal) {
      if (principal.source === 'business' || !principal.clientId?.startsWith('installer-grant:')) return principal.scopes
      const grant = await env.DB.prepare(`
        SELECT g.kid,g.job,g.scopes FROM agent_door_installer_grants g
        JOIN oa_bootstrap b ON b.singleton=1 AND b.claim_id=g.sponsor
        WHERE g.id=? AND g.agent=? AND g.sponsor=? AND g.revoked_at IS NULL AND g.expires_at>?
      `).bind(principal.clientId.slice('installer-grant:'.length), principal.agent.id, principal.person.id, Date.now())
        .first<{ kid: string; job: string; scopes: string }>()
      if (!grant || !installer.keys || !Object.hasOwn(installer.keys, grant.kid) || principal.person.role !== 'owner') return []
      const job = installer.jobs.find(item => item.id === grant.job)
      const issued: string[] = JSON.parse(grant.scopes)
      return issued.filter(scope => job?.scopes.includes(scope))
    },
    erasure: {
      secret: env.SESSION_SECRET,
      async fenced(name, args, ctx) {
        const tool = surface.tools.find(tool => tool.name === name && tool.name !== 'muslin.events.list')
        const action = name.slice('muslin.'.length)
        if (tool && ctx.scopes.includes(tool.scope) && (isRecord(args.payload) || callsByIds(action, args))) {
          const fenced = await executeAs(execute, 'agent.erasure.fenced', { action, payload: payloadOf(action, args) }, ctx)
          if (typeof fenced !== 'boolean') throw new ToolRefusal('native_erasure_fence_invalid','Muslin could not say whether this record is fenced for erasure; nothing ran.',{next:'Report native_erasure_fence_invalid with the tool name to the person you work for and carry on with other tools.'})
          return fenced
        }
        // Resource reads and event visibility use the native reader's subject fence.
        return false
      },
    },
  })
}

export async function agentResponse(request: Request, env: Bindings, execute: Execute): Promise<Response | null> {
  const path = new URL(request.url).pathname
  if (path === specialistKeyPath) return specialistKeyResponse(request, eventPairing(env))
  if (isAgentDoorPath(path)) {
    let picture: Shown | undefined
    const response = await studioDoor(env, execute, shown => { picture = shown }).handle(request)
    if (response && path === '/mcp') return withPicture(response, picture)
    return response && withOwnWords(response, path)
  }
  return null
}

/** Retain a committed person-originated transition for scoped MCP event reads. */
export async function emitStudioEvent(env: Bindings, execute: Execute, person: Person, event: StudioEvent): Promise<void> {
  const ref = eventRef(event)
  if (!ref) throw new TypeError('Invalid Muslin event')
  await studioDoor(env, execute).emit({ type: ref.type, uri: resourceUri(ref.resource), person })
}
