import { evaluate, type Use, type Grant } from './rights/index.ts'
import { custodyGrants, type CustodyGrant } from './custody-rights.ts'
import { privateStudioSource } from './custody-source.ts'
import { saysNo } from './import-consent.ts'
import type { ImportState } from './move/apply.ts'
import { dimensions } from './rights/grant.ts'
import { field,list,Store,Refusal,type Input } from './store.ts'

export {privateStudioSource}
export interface Restriction {grantId:string;channel:string;at:string;reason:string;assetId?:string}

export const eligibleGrants=`FROM studio_records g
   JOIN studio_ingredients i ON i.record_id=g.id AND i.asset_id=json_extract(g.body,'$.assetId')
   JOIN studio_library_assets a ON a.id=i.asset_id
   WHERE g.kind='grant' AND a.origin<>'customer' AND a.source NOT GLOB 'proof:*'
    AND NOT EXISTS(SELECT 1 FROM studio_erased e WHERE e.asset_id=a.id)
    AND NOT EXISTS(SELECT 1 FROM studio_custody_assets c WHERE c.asset_id=a.id)
    AND NOT EXISTS(SELECT 1 FROM proof_protected_digests p WHERE p.digest=a.digest)`

/** Grants on a moved-in file, without those whose imported record says no by now. Nobody could record one for it today either. */
export async function notRefused<T extends {source:string}>(store:Store,rows:T[]){
 const imported=rows.flatMap(({source})=>source.startsWith('import:')?[source.slice(7)]:[])
 if(!imported.length)return rows
 const {results}=await store.db.prepare('SELECT body FROM studio_import WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(imported)).all<{body:string}>()
 const refused=new Set(results.map(row=>JSON.parse(row.body) as ImportState).filter(saysNo).map(({source})=>'import:'+source.id))
 return rows.filter(({source})=>!refused.has(source))
}

export async function permissions(store:Store,only?:string|string[]){
 const db=store.db,assets=only===undefined?null:JSON.stringify([only].flat())
 // One contribution can be here as text, as a recording and as a quote from it. A withdrawal recorded on one of them counts for all.
 const family=assets&&(await db.prepare(`SELECT DISTINCT n.asset_id AS id FROM studio_custody_assets c JOIN studio_custody_assets n USING(source_id)
  WHERE c.asset_id IN (SELECT value FROM json_each(?))`).bind(assets).all<{id:string}>()).results.map(row=>row.id)
 // D1 calls outside a session run on the primary, even when replicas are enabled.
 const [events,rows,participant]=await Promise.all([
  store.all<Restriction>('withdrawal',Array.isArray(only)||family&&family.length>1?undefined:only),
  db.prepare(`SELECT g.id,g.actor,g.body,a.source ${eligibleGrants} AND (?1 IS NULL OR a.id IN (SELECT value FROM json_each(?1)))
   ORDER BY g.created_at DESC,g.rowid DESC`).bind(assets).all<{id:string;actor:string;body:string;source:string}>(),
  family&&!family.length?[]:custodyGrants(store,family??undefined),
 ])
 const grants:(Grant|CustodyGrant)[]=[...(await notRefused(store,rows.results)).map(row=>({...JSON.parse(row.body) as Grant,id:row.id,actor:row.actor})),...participant]
 const wanted=only===undefined?null:new Set([only].flat())
 return grants.filter(g=>!wanted||wanted.has(g.assetId)).map(g=>({...g,withdrawals:[...g.withdrawals??[],
  ...events.filter(e=>e.grantId===g.id||sameYes(participant,e,g)).map(({at,channel,reason})=>({at,channel,reason}))]}))
}
/** The customer took back a use, not one row about it: every yes for that use of the same words, given before, ends too. */
function sameYes(participant:CustodyGrant[],event:Pick<Restriction,'grantId'|'at'>,grant:Grant|CustodyGrant){
 if(!('custody' in grant)||Date.parse(grant.recordedAt)>Date.parse(event.at))return false
 const named=participant.find(g=>g.id===event.grantId)
 return !!named&&named.custody.sourceId===grant.custody.sourceId&&dimensions.every(([,many])=>named[many].join()===grant[many].join())
}
export function useFor(input:Input,assetIds:string[],revision:string,edits:string[]):Use {
 return {assetIds,revision,edits,channel:field(input,'channel'),publisher:field(input,'publisher'),territory:field(input,'territory'),audience:field(input,'audience'),purpose:field(input,'purpose')}
}
export async function recordGrant(store:Store,input:Input){
 const grant:Grant={
  id:crypto.randomUUID(),assetId:field(input,'assetId'),holder:field(input,'holder'),terms:field(input,'terms',12000),evidence:field(input,'evidence',3000),actor:store.actor,recordedAt:new Date().toISOString(),
  channels:list(input,'channels'),publishers:list(input,'publishers'),purposes:list(input,'purposes'),audiences:list(input,'audiences'),territories:list(input,'territories'),edits:list(input,'edits')
 }
 await privateStudioSource(store,grant.assetId)
 for(const key of ['handoffs','placements'] as const)if(input[key]!==undefined)grant[key]=list(input,key)
 for(const key of ['revision','startsAt','endsAt','attribution','disclosure'] as const)if(input[key]) grant[key]=field(input,key)
 for(const stamp of [grant.startsAt,grant.endsAt])if(stamp&&!Number.isFinite(Date.parse(stamp)))throw new Refusal('Use an ISO date with time zone')
 if(grant.startsAt&&grant.endsAt&&Date.parse(grant.startsAt)>=Date.parse(grant.endsAt))throw new Refusal('Permission ends before it starts')
 return store.save('grant',grant,[grant.assetId],undefined,grant.id)
}
export async function restrict(store:Store,input:Input){
 const id=field(input,'grantId')
 // Preserve the withdrawal path for historic grants as well as current contributor choices.
 const grant=id.startsWith('custody-')?(await custodyGrants(store)).find(candidate=>candidate.id===id):await store.get<Grant>('grant',id)
 if(!grant)throw new Refusal('Unknown grant',404)
 const channel=field(input,'channel')
 if(channel!=='*'&&!grant.channels.includes('*')&&!grant.channels.includes(channel))throw new Refusal('Channel outside this grant')
 return store.save('withdrawal',{grantId:grant.id,assetId:grant.assetId,channel,reason:field(input,'reason',2000),at:new Date().toISOString()},[grant.assetId])
}
export function decision(grants:Grant[],use:Use,now=new Date().toISOString()){
 const result=evaluate(grants,use,now)
 return {...result,bindings:grants.filter((grant):grant is CustodyGrant=>'custody' in grant&&result.grantIds.includes(grant.id))
  .map(grant=>({grantId:grant.id,assetId:grant.assetId,...grant.custody}))}
}
export function requireUse(grants:Grant[],use:Use){
 const result=decision(grants,use)
 if(!result.allowed)throw new Refusal(result.reasons.join(' · ')||'Permission withdrawn',403)
 return result
}
