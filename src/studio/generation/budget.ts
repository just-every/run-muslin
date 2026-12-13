import type { GenerationScope } from './types.ts'
import { Refusal } from '../store.ts'

type Cap = {seed:string;specialist:string;agent?:string;microusd_per_day:number}
type Spend = {none:true}|{caps:Cap[]}

export async function generationBudget(db:D1Database,agent:string):Promise<NonNullable<GenerationScope['budget']>> {
 const row=await db.prepare(`SELECT CASE WHEN envelope IS NULL THEN json_extract(local_document,'$.spend')
  ELSE json_extract(envelope,'$.document.spend') END AS spend,
  json_extract(envelope,'$.exp') AS expires, json_extract(envelope,'$.seq') AS seq, local_revision
  FROM agent_door_state WHERE id=1`).first<{spend:string|null;expires:number|null;seq:number|null;local_revision:number}>()
 if(!row?.spend||row.expires!==null&&row.expires*1000<=Date.now())throw new Refusal('policy_unavailable',403)
 const spend:Spend=JSON.parse(row.spend)
 const applicable='caps' in spend?spend.caps.filter(cap=>
  ['*','muslin'].includes(cap.seed)&&['*','media'].includes(cap.specialist)&&(!cap.agent||['*',agent].includes(cap.agent))):[]
 // A shared cross-seed allowance cannot be reserved in this installation.
 if(applicable.some(cap=>cap.seed==='*'))throw new Refusal('Shared provider budget unavailable',403)
 const minimum=(individual:boolean)=>{
  const limits=applicable.filter(cap=>Boolean(cap.agent&&cap.agent!=='*')===individual).map(cap=>cap.microusd_per_day)
  return limits.length?Math.min(...limits):null
 }
 return {agent,day:new Date().toISOString().slice(0,10),revision:row.seq??row.local_revision,
  seedMicros:minimum(false),agentMicros:minimum(true)}
}
