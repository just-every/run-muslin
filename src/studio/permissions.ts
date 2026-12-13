import { evaluate, type Use, type Grant } from './rights/index.ts'
import { field,list,Store,Refusal,type Input } from './store.ts'
export interface Restriction {grantId:string;channel:string;at:string;reason:string}
export async function permissions(store:Store,assetId?:string){
 const [events,grants]=await Promise.all([store.all<Restriction>('withdrawal',assetId),store.all<Grant>('grant',assetId)])
 return grants.map(g=>({...g,withdrawals:events.filter(e=>e.grantId===g.id).map(({at,channel,reason})=>({at,channel,reason}))}))
}
export function useFor(input:Input,assetIds:string[],revision:string,edits:string[]):Use {
 return {assetIds,revision,edits,channel:field(input,'channel'),publisher:field(input,'publisher'),territory:field(input,'territory'),audience:field(input,'audience'),purpose:field(input,'purpose')}
}
export async function recordGrant(store:Store,input:Input){
 const grant:Grant={
  id:crypto.randomUUID(),assetId:field(input,'assetId'),holder:field(input,'holder'),terms:field(input,'terms',12000),evidence:field(input,'evidence',3000),actor:store.actor,recordedAt:new Date().toISOString(),
  channels:list(input,'channels'),publishers:list(input,'publishers'),purposes:list(input,'purposes'),audiences:list(input,'audiences'),territories:list(input,'territories'),edits:list(input,'edits')
 }
 for(const key of ['revision','startsAt','endsAt','attribution','disclosure'] as const)if(input[key]) grant[key]=field(input,key)
 for(const stamp of [grant.startsAt,grant.endsAt])if(stamp&&!Number.isFinite(Date.parse(stamp)))throw new Refusal('Use an ISO date with time zone')
 if(grant.startsAt&&grant.endsAt&&Date.parse(grant.startsAt)>=Date.parse(grant.endsAt))throw new Refusal('Permission ends before it starts')
 return store.save('grant',grant,[grant.assetId],undefined,grant.id)
}
export async function restrict(store:Store,input:Input){
 const grant=await store.get<Grant>('grant',field(input,'grantId'))
 const channel=field(input,'channel')
 if(channel!=='*'&&!grant.channels.includes('*')&&!grant.channels.includes(channel))throw new Refusal('Channel outside this grant')
 return store.save('withdrawal',{grantId:grant.id,channel,reason:field(input,'reason',2000),at:new Date().toISOString()},[grant.assetId])
}
export function decision(grants:Grant[],use:Use){
 return evaluate(grants,use,new Date().toISOString())
}
export function requireUse(grants:Grant[],use:Use){
 const result=decision(grants,use)
 if(!result.allowed)throw new Refusal(result.reasons.join(' · ')||'Permission withdrawn',403)
 return result
}
