import type { Bindings } from '../../auth.server.ts'
import { queueSpecialistEvent, sendDueSpecialistEvent } from '../../modules/specialist-events/outbox.ts'
import { specialistPairing } from '../../modules/specialist-events/pairing.ts'
import { agentTrust, importDoorKey } from './bindings.ts'
import { isRecord } from './native.ts'
import { resourceRef, type ResourceKind, type ResourceRef } from './resources.ts'

const eventResources = {
  'capture.completed': 'capture',
  'render.completed': 'job',
  'proof.returned': 'proof-request',
  'rights.expired': 'grant',
  'rights.withdrawn': 'grant',
  'placement.changed': 'placement',
  'removal.acknowledged': 'placement',
} satisfies Record<string, ResourceKind>

export type StudioEvent = { type: keyof typeof eventResources; resource: ResourceRef }

export function eventRef(value: unknown): StudioEvent | null {
  if (!isRecord(value) || typeof value.type !== 'string' || !Object.hasOwn(eventResources, value.type)) return null
  const type = value.type as StudioEvent['type']
  const resource = resourceRef(value.resource)
  return resource?.kind === eventResources[type] ? { type, resource } : null
}

export function eventPairing(env: Bindings) {
  const trust = agentTrust(env)
  return trust && specialistPairing(env.DB, { ...trust, expectedEmail: env.OWNER_EMAIL }, importDoorKey(env), env.SESSION_SECRET)
}

/** Native services include this statement in the transaction that records the transition. */
export function studioEventStatement(
  env: Bindings, event: StudioEvent & { eventId: string; occurredAt: string }, afterInsert = false,
): D1PreparedStatement | null {
  const ref = eventRef(event)
  if (!ref) throw new TypeError('Invalid Muslin event')
  const pairing = eventPairing(env)
  return pairing && queueSpecialistEvent(pairing, {
    eventId: event.eventId, type: ref.type, occurredAt: event.occurredAt,
    resourceId: `${ref.resource.kind}:${ref.resource.id}`, localResourceId: ref.resource.id,
  }, afterInsert)
}

export async function sendDueStudioEvent(env: Bindings): Promise<void> {
  const pairing = eventPairing(env)
  if (pairing) await sendDueSpecialistEvent(pairing)
}

export function trackTransition(env:Bindings){
 return (kind:string,id:string,record:object,at:string,afterInsert=false)=>{
  const data=record as Record<string,unknown>
  let event:StudioEvent
  if(kind==='cut')event={type:'render.completed',resource:{kind:'job',id}}
  else if(kind==='withdrawal')event={type:'rights.withdrawn',resource:{kind:'grant',id:String(data.grantId)}}
  else if(kind==='managed-revision')event={type:'placement.changed',resource:{kind:'placement',id:String(data.placementId)}}
  else if(kind==='placement')event={type:'placement.changed',resource:{kind:'placement',id}}
  else if(kind==='capture-event'&&data.state==='attached')event={type:'capture.completed',resource:{kind:'capture',id:String(data.captureId)}}
  else if(kind==='removal')event={type:'removal.acknowledged',resource:{kind:'placement',id:String(data.placementId)}}
  else return null
  return studioEventStatement(env,{...event,eventId:id,occurredAt:at},afterInsert||kind==='managed-revision')
 }
}
