import {agentAdmission} from './agent/native.ts'
import {generationBudget} from './generation/budget.ts'
import {createGeneration,generationConfigFromEnvironment,type GenerationRequest,type CompanyAiEnvironment} from './generation/index.ts'
import {encode} from './transfer.ts'
import {Store,Refusal,field,type Input} from './store.ts'
import {ingest,read} from './library/index.ts'
import {active,paused} from './admission.ts'
import {permissions,decision} from './permissions.ts'
import type {Bindings} from '../auth.server.ts'

type Config=Bindings&CompanyAiEnvironment&{MUSLIN_GENERATION?:string}
export function generator(store:Store,env:Config){
 const scope={companyId:env.AUTH_ORIGIN,workspaceId:'studio:'+store.actor}
 const settings=env.MUSLIN_GENERATION&&JSON.parse(env.MUSLIN_GENERATION)
 const service=createGeneration({db:store.db,writeBatch:store.writeBatch,authority:{
  async configuration(){return settings?generationConfigFromEnvironment(env,settings):null},
  async authorize(request,action){
   if(action.operation==='submit'&&request.budget){
    try{
     const budget=await generationBudget(store.db,request.budget.agent)
     if(JSON.stringify(request.budget)!==JSON.stringify(budget))return 'policy_blocked'
    }catch{return 'policy_blocked'}
   }
   await active(store)
   return await paused(store)?'paused':'allowed'
  },
  async resolveText(_,source){
   const {asset,bytes}=await read(store.db,source.id)
   if(asset.digest!==source.revision||asset.origin!=='company'||asset.mime!=='text/vtt')return null
   const grants=await permissions(store,source.id)
   for(const grant of grants){
    if(grant.publishers.length!==1||grant.publishers[0]!=='google-gemini'||!grant.edits.includes('stored-processing'))continue
    const uses=grant.purposes.filter(purpose=>decision([grant],{assetIds:[asset.id],revision:asset.digest,edits:['stored-processing'],channel:'generation',publisher:'google-gemini',territory:'global',audience:'processor',purpose}).allowed)
    if(uses.length)return {text:new TextDecoder().decode(bytes),grant:{id:grant.id,revision:grant.id,provider:'google-gemini',permitsStoredProcessing:true,uses,terms:grant.terms}}
   }
   return null
  }
 },objects:{async put(key,bytes,{httpMetadata}){
  const ext=httpMetadata.contentType==='image/png'?'png':'mp4'
  return ingest(store.db,store.actor,{name:'Generated.'+ext,source:key,rightsRef:settings.useTerms,origin:'generated',mime:httpMetadata.contentType,bytesBase64:encode(new Uint8Array(bytes))})
 }}})
 return {
  async quote(input:Input){
   const value=await service.estimateGeneration(scope,input as GenerationRequest)
   if(!value.ok)throw new Refusal(value.code)
   return value.estimate
  },
  async execute(action:string,input:Input){
   const agent=agentAdmission(input)
   if(action==='generation.start'&&!agent)throw new Refusal('A sponsoring agent is required',403)
   const result=action==='generation.start'?await service.startGeneration({...scope,budget:await generationBudget(store.db,agent!.agent.id)},input as GenerationRequest):
    action==='generation.reconcile'?await service.reconcileGeneration(scope,field(input,'key'),input.reference?field(input,'reference'):undefined):
     await service.getGeneration(scope,field(input,'key'))
   if(!result.ok)throw new Refusal(result.code)
   const {output,...job}=result.job
   return {...job,...output?{output:{mime:output.mime,sha256:output.sha256,origin:output.origin}}:{}}
  }
 }
}
export {capture} from './provenance-capture-job.ts'
