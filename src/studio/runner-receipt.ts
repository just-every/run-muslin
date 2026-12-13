import {canonical} from './provenance.ts'
import {Refusal,type Input,type Store} from './store.ts'
import type {Bindings} from '../auth.server.ts'
import type {ReplayRender} from './provenance-render.ts'
import type {ObserveCapture} from './provenance-capture.ts'
import {active,paused} from './access.ts'

export type Observation = {kind:'render'|'capture';origin:string;actor:string;invocation:string;planSha256:string;manifest:unknown}

// The installation supervisor signs only its own observation. Its key never
// enters a plan, a manifest, a command argument or the recording subprocess.
export function observationBytes(observation:Observation){
 return new TextEncoder().encode('muslin.media-observation.v1\0'+canonical(observation))
}
async function verify(env:Bindings,store:Store,input:Input,expected:Pick<Observation,'kind'|'invocation'|'planSha256'>){
 await active(store)
 if(await paused(store))throw new Refusal('Media execution paused',403)
 const signature=input.observation
 if(typeof signature!=='string'||!/^[0-9a-f]{64}$/.test(signature)||!env.INSTALLATION_KEY)
  throw new Refusal('A supervised media receipt is required.',409)
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(env.INSTALLATION_KEY),{name:'HMAC',hash:'SHA-256'},false,['verify'])
 const bytes=Uint8Array.from(signature.match(/../g)!,value=>parseInt(value,16))
 const claim={...expected,actor:store.actor,origin:env.AUTH_ORIGIN,manifest:input.manifest}
 if(!await crypto.subtle.verify('HMAC',key,bytes,observationBytes(claim)))throw new Refusal('Media receipt does not match this invocation',403)
}

export function observedTake(store:Store,env:Bindings,input:Input):ObserveCapture{
 return async({startId,capture})=>{
  if(input.observation===undefined)return undefined
  await verify(env,store,input,{kind:'capture',invocation:startId,planSha256:capture.sha256})
  return input.manifest
 }
}
export function observedRender(store:Store,env:Bindings,input:Input):ReplayRender{
 return async({planSha256})=>{
  await verify(env,store,input,{kind:'render',invocation:String(input.planId),planSha256})
  return input.manifest as Awaited<ReturnType<ReplayRender>>
 }
}
