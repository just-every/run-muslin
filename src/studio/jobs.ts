import {createGeneration,generationConfigFromEnvironment,type GenerationRequest,type CompanyAiEnvironment} from './generation/index.ts'
import {encode} from './transfer.ts'
import {Store,Refusal,field,type Input,hash} from './store.ts'
import {ingest,read} from './library/index.ts'
import {active,paused} from './admission.ts'
import {permissions,decision} from './permissions.ts'
import type {Bindings} from '../auth.server.ts'

type Config=Bindings&CompanyAiEnvironment&{MUSLIN_GENERATION?:string}
export function generator(store:Store,env:Config){
 const scope={companyId:env.AUTH_ORIGIN,workspaceId:'studio'}
 const settings=env.MUSLIN_GENERATION&&JSON.parse(env.MUSLIN_GENERATION)
 const service=createGeneration({db:store.db,authority:{
  async configuration(){return settings?generationConfigFromEnvironment(env,settings):null},
  async authorize(){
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
   const result=action==='generation.start'?await service.startGeneration(scope,input as GenerationRequest):
    input.reconcile?await service.reconcileGeneration(scope,field(input,'key'),input.reference?field(input,'reference'):undefined):
     await service.getGeneration(scope,field(input,'key'))
   if(!result.ok)throw new Refusal(result.code)
   const {output,...job}=result.job
   return {...job,...output?{output:{mime:output.mime,sha256:output.sha256,origin:output.origin}}:{}}
  }
 }
}
type Capture={runner:string;projectId:string;workspaceId:string;rightsRef:string;environment:Input;steps:string[]}
export async function capture(store:Store,action:string,input:Input){
 if(action==='capture.prepare'){
  const runner=field(input,'runner'),environment=input.environment as Input
  if(!['browser','macos'].includes(runner)||!environment||typeof environment.demo!=='boolean'||!Array.isArray(input.steps)||!input.steps.length)throw new Refusal('Specify runner, environment and steps')
  const spec:Capture={runner,projectId:field(input,'projectId'),workspaceId:field(input,'workspaceId'),rightsRef:field(input,'rightsRef'),environment:{name:field(environment,'name'),demo:environment.demo,build:environment.build,ref:environment.ref},steps:input.steps.map(s=>field(s,'id'))}
  return store.save('capture',spec)
 }
 const id=field(input,'captureId')
 const plan=await store.get<Capture>('capture',id)
 const events=await store.all<{captureId:string;state:string}>('capture-event')
 const last=events.find(r=>r.captureId===id)
 if(action==='job.status')return {plan,last}
 if(last?.state==='cancelled')throw new Refusal('Capture cancelled')
 if(action==='job.cancel')return store.save('capture-event',{captureId:id,state:'cancelled'})
 if(action==='capture.start')return store.save('capture-event',{captureId:id,state:'awaiting_runner',command:'node scripts/capture/capture.mjs '+plan.runner+' ./capture-plan.json ./private-takes',maxSeconds:900})
 const manifest=input.manifest as Input,stepId=field(input,'stepId'),filename=field(input,'file')
 if(!manifest||manifest.sourceType!=='product-capture'||manifest.visibility!=='private'||manifest.runner!==plan.runner||manifest.projectId!==plan.projectId||
  manifest.workspaceId!==plan.workspaceId||manifest.rightsRef!==plan.rightsRef||!plan.steps.includes(stepId)||!Array.isArray(manifest.steps)||
  Object.entries(plan.environment).some(([k,v])=>(manifest.environment as Input)?.[k]!==v))throw new Refusal('Capture does not match the selected project')
 const step=manifest.steps.find(s=>s.id===stepId&&s.state==='verified')
 const file=step?.media?.files?.find((f:Input)=>f.file===filename)
 const bytesBase64=field(input,'bytesBase64',12*1024*1024)
 if(!file||file.sha256!==await hash(Uint8Array.from(atob(bytesBase64),ch=>ch.charCodeAt(0))))throw new Refusal('Select a verified file with the recorded digest')
 const asset=await ingest(store.db,store.actor,{name:filename,source:'capture:'+field(manifest,'takeId')+':'+stepId+':'+filename,rightsRef:plan.rightsRef,origin:'product',mime:file.mediaType,bytesBase64,
  capturedAt:step.startedAt,evidence:{environment:manifest.environment,target:manifest.target,step}})
 await store.save('capture-event',{captureId:id,state:'attached',assetId:asset.id,stepId},[asset.id])
 return {id,asset}
}
