import { linkVisits,originDelivery } from './origin.ts'
import {ToolRefusal} from '../modules/agent-door/index.ts'
import {agentAdmission,listsErasure,type Inspection,type NativeReceipt,type StudioEvent} from './agent/index.ts'
import {agentResult,checkRelatedRead,checkCut,checkSavedReceipt,safeResult} from './agent/evidence.ts'
import {lookAt,lookAtOriginal,originalPart} from './agent/look.ts'
import {standing} from './agent/standing.ts'
import {outside} from './agent/outside.ts'
import {approvalSummary,listedFields} from './agent/shown.ts'
import {MoveError} from './move/index.ts'
import {resourceRef} from './agent/resources.ts'
import {Store,Refusal,field,hash,type Input,type Row} from './store.ts'
import {ProofError} from './proof/data.ts'
import {saysAnswers,withMail} from './answer-notice.ts'
import {latestAnswers} from './proof/requests.ts'
import {requestState} from './request-state.ts'
import {noesHere} from './closed-uses.ts'
import {describeSend} from './proof/sending.ts'
import {refuseAfterNo} from './import-consent.ts'
import {refuseSpent} from './own-send.ts'
import {noSender} from './outgoing.ts'
import {lastSaidNo} from './imported.ts'
import {refuseStopped} from './letters/stops.ts'
import {permissions} from './permissions.ts'
import {linkState,LinkConflict} from './managed.ts'
import {trace,renderJob,type Cut} from './cuts.ts'
import {LibraryError,search} from './library/index.ts'
import {CardError} from './creative/index.ts'
import {DeliveryError,type DeliveryRecord} from './delivery/index.ts'
import {deliveryLinks} from './delivery/replacement.ts'
import surface from '../../agent-surface.json' with {type:'json'}

import {mailed,noMail,openWithdrawals} from './withdrawal-notice.ts'
import {endingUses} from './ending-notice.ts'
import {leftOpen} from './left-links.ts'
import {active,paused} from './access.ts'
export {active,paused}
const named=['grantId','placementId','deliveryId','cutId','assetId','briefId','sequenceId','requestId','captureId','planId','jobId','recordId','key']
// Of two IDs in one call, the one the action follows.
function leading(action:string,input:Input){
 if(action==='placement.remove'||action==='placement.reconcile')return ['deliveryId']
 if(action==='proof.erase')return ['requestId','recordId']
 if(action.startsWith('rights.')&&!input.grantId)return ['requestId']
 return action==='project.edit'&&input.timeline?['briefId']:[]
}
// A person decides on, and the audit keeps, the record the action works on. Read only fields the action takes.
function target(action:string,input:Input){
 const own=listedFields(action)
 for(const key of [...leading(action,input),...named]){
  if(own&&!own.includes(key))continue
  const id=typeof input[key]==='string'?input[key].trim():''
  if(/^[A-Za-z0-9_.-]{1,160}$/.test(id))return {kind:key.replace(/Id$/,''),id}
 }
 return {kind:'studio',id:'muslin'}
}
async function inspect(store:Store,action:string,input:Input,estimate:(input:Input)=>Promise<number>):Promise<Inspection>{
 const entry=surface.tools.find(t=>t.name==='muslin.'+action)
 if(!entry)throw new ToolRefusal('unknown_tool',`No Muslin tool named muslin.${action} is offered here; nothing ran.`,{next:'Call tools/list for the Muslin tools offered now, then call one of those.'})
 const row=await store.db.prepare(`SELECT
  (SELECT COALESCE(MAX(rowid),0) FROM studio_records) AS revision,
  (SELECT COUNT(*) FROM studio_library_assets) AS assets,
  (SELECT COUNT(*) FROM studio_erased) AS erasures,
  (SELECT document FROM bs_settings WHERE singleton=1) AS policy`).first<{revision:number}>()
 // The studio-wide revision and guard fence one call between its inspection and its run. A person's yes can
 // come weeks later, so a request that waits rests only on what the call names.
 const reads=entry.readOnly?undefined:await standing(store,action,input)
 const subject=target(action,input)
 const revision=action==='placement.publish'&&subject.kind==='placement'
  ?(await linkState(store,subject.id)).revision:row?.revision??0
 const guard=await hash(new TextEncoder().encode(JSON.stringify([store.actor,action,subject,row])))
 const classes:Inspection['classes']=[]
 if(entry.classes.includes('sensitive'))classes.push({class:'sensitive',facts:{kind:subject.kind,measure:1}})
 // A record with href also opens a public link here, so it is asked about like any other publication.
 const opensLink=action==='placement.publish'||action==='placement.record'&&input.placementId==null&&input.href!=null
 if(opensLink||['placement.remove','delivery.send'].includes(action))classes.push({class:'live',facts:{service:'studio-placements',measure:1}})
 if(opensLink||['proof.request.send','rights.request','delivery.send','generation.start','generation.reconcile','placement.reconcile'].includes(action)||action==='placement.remove'&&input.deliveryId){
  classes.push({class:'external',facts:{counterparty:opensLink?'public':'new',measure:1}})
 }
 if(action==='generation.start')classes.push({class:'money',facts:{currency:'USD',counterparty:'known',measure:Math.ceil(await estimate(input)/10000)}})
 if(['proof.erase','archive.restore','import.undo'].includes(action)&&!listsErasure(action,input))classes.push({class:'destructive',facts:{measure:1}})
 const authority=['proof.request.send','rights.request','rights.record_evidence','rights.record_withdrawal'].includes(action)?
  {subject:subject.id,widens:action!=='rights.record_withdrawal'}:null
 if(authority)classes.push({class:'access',facts:{measure:1,direction:authority.widens?'widens':'narrows'}})
 if(action==='brief.save'||!classes.length)classes.push({class:'standard',facts:{measure:1}})
 const mail=action==='proof.request.send'?await describeSend(store.db,store.actor,input,address=>lastSaidNo(store,address)):null
 return {revision,guard,reads,classes,authority,target:subject,...action==='proof.request.send'&&{sends:mail?.kind??null},
  summary:entry.readOnly?undefined:await approvalSummary(store,action,input,subject,mail)}
}
async function resource(store:Store,input:Input,scopes:readonly string[]){
 const ref=resourceRef(input)
 if(!ref)return null
 const {kind,id}=ref
 if(kind==='claim'){
  const brief=await store.get<{claimEvidence:string}>('brief',id)
  return brief.actor===store.actor?{briefId:id,claimEvidence:brief.claimEvidence}:null
 }
 if(kind==='proof-request'){
  try{
   return await requestState(store.db.withSession('first-primary'),store.actor,{requestId:id},noesHere(store.db))
  }catch(error){if(error instanceof ProofError&&error.status===404)return null;throw error}
 }
 if(kind==='source')return (await search(store.db)).find(a=>a.id===id)??null
 if(kind==='grant')return (await permissions(store)).find(g=>g.id===id)??null
 if(kind==='placement'){
  const found=(await trace(store)).find(p=>p.id===id)
  if(!found)return null
  const placement=found.visitUrl?{...found,visits:(await linkVisits(store,[id])).get(id)}:found
  if(placement.kind!=='managed'||!('revision' in placement)||typeof placement.revision!=='number')return placement
  return {...placement,originDelivery:(await originDelivery(store,[{id,revision:placement.revision}])).get(id)}
 }
 if(kind==='job'||kind==='capture'){
  try{
   if(kind==='job'){
    await checkCut(store,id,scopes)
    return await renderJob(store,id)
   }
   const plan=await store.get('capture',id)
   return plan.actor===store.actor?plan:null
  }catch(error){if(error instanceof Refusal)return null;throw error}
 }
 if(kind==='delivery'){
  const rows=await store.db.prepare(`SELECT id,body FROM studio_delivery WHERE id=?
   OR json_extract(body,'$.manifest.predecessor.deliveryId')=? ORDER BY json_extract(body,'$.preparedAt') DESC,rowid DESC`).bind(id,id).all<{id:string;body:string}>()
  const row=rows.results.find(item=>item.id===id)
  if(!row)return null
  const links=deliveryLinks(rows.results.map(item=>JSON.parse(item.body) as DeliveryRecord))
  const record=JSON.parse(row.body)
  return {id:row.id,body:JSON.stringify(safeResult(record)),...links(record)}
 }
 return store.get(kind,id)
}
function receipt(action:string,payload:unknown):NativeReceipt{
 const result=(payload&&typeof payload==='object'&&!Array.isArray(payload)?payload:{items:payload}) as Input
 // Each step has its own placement. An existing release has links but no new changes.
 if(action==='placement.publish'&&Array.isArray(result.parts)&&result.parts.length){
  const resources=result.parts.map(id=>({kind:'placement' as const,id}))
  return {result,resources,events:result.created===false?[]:resources.map(resource=>({type:'placement.changed',resource}))}
 }
 const id=typeof result.id==='string'?result.id:''
 const event:StudioEvent|undefined=action==='rights.record_withdrawal'?{type:'rights.withdrawn',resource:{kind:'grant',id:String((result.event as Input).grantId)}}:
  action==='placement.publish'||action==='placement.record'?{type:'placement.changed',resource:{kind:'placement',id}}:
  (action==='render.start'||action==='variant.make')&&id?{type:'render.completed',resource:{kind:'job',id}}:
  action==='capture.attach'&&result.state==='verified'?{type:'capture.completed',resource:{kind:'capture',id:String(result.captureId)}}:undefined
 const ref=event?.resource??resourceRef({kind:action==='asset.ingest'?'source':action==='brief.save'?'brief':action==='rights.record_evidence'?'grant':'',id})
 return {result,resources:ref?[ref]:[],events:event&&event.resource.id?[event]:[]}
}
export async function admit(store:Store,action:string,input:Input,effect:()=>Promise<unknown>,estimate:(input:Input)=>Promise<number>,mail=false,hears=''){
 const agent=agentAdmission(input)
 try{
  await active(store)
 }catch(error){
  if(agent&&error instanceof Refusal)throw new ToolRefusal('forbidden',error.message)
  throw error
 }
 if(!agent){
  if(action.startsWith('agent.'))throw new Refusal('Agent authentication required',403)
  return effect()
 }
 try{
  if(agent.person.id!==store.actor)throw new ToolRefusal('insufficient_scope','This agent acts for a different person than the one this studio call runs as; nothing ran.',{next:'Call again through the agent door paired for this studio\'s person, or report the mismatch to the person you work for.'})
  if(await paused(store))throw new ToolRefusal('agents_paused','A person paused agents in this studio; no Muslin tool runs while the pause holds.',{next:'Lifting the pause is a person\'s step at /agents in this studio. Stop calling tools here, tell the person you work for that agents are paused here, and carry on with work in other apps.'})
  // They name nothing in the studio, so nothing here has to stand still for them.
  if(action==='stops.read'||action==='stops.take')return await effect()
  if(action==='agent.resource.read')return await agentResult(store,agent.scopes,String(input.kind),await resource(store,input,agent.scopes))
  if(action==='agent.outside')return await outside(store,{since:field(input,'since'),limit:Number(input.limit)})
  if(action==='agent.erasure.fenced'){
   const request=(input.payload as Input).requestId
   if(typeof request==='string'){
    const fence=await store.db.prepare('SELECT completed_at FROM proof_erased_requests WHERE request_id=?').bind(request).first()
    if(fence)return input.action!=='proof.erase'
   }
   const id=(input.payload as Input).assetId
   if(typeof id!=='string')return false
   // Base re-reads an approved operation after its effect. Allow the
   // content-free deletion receipt only once the native batch has committed.
   const erased=await store.db.prepare(`SELECT EXISTS(
    SELECT 1 FROM studio_library_assets WHERE id=studio_erased.asset_id
   ) AS retained FROM studio_erased WHERE asset_id=?`).bind(id).first<{retained:number}>()
   return !!erased&&(input.action!=='proof.erase'||erased.retained!==0)
  }
  if(action==='agent.inspect'){
   const name=field(input,'action')
   if(input.replay)await checkSavedReceipt(store,name,agent.agent.id,agent.idempotencyKey)
   await checkRelatedRead(store,name,input.payload as Input,agent.scopes)
   // Nobody is asked for a yes to a mail that would be refused.
   if(name==='proof.request.send'&&!input.replay){
    await refuseAfterNo(store,input.payload as Input)
    await refuseStopped(store,input.payload as Input)
    await refuseSpent(store,input.payload as Input)
    if(!mail)throw new Refusal(noSender)
   }
   return await inspect(store,name,input.payload as Input,estimate)
  }
  const facts=await inspect(store,action,input,estimate)
  if(agent.guard!==facts.guard||agent.revision!==facts.revision)throw new ToolRefusal('revision_conflict','The studio changed between this call\'s inspection and its run; nothing ran.',{next:'Send the same call again; it is inspected at the current revision.'})
  await checkRelatedRead(store,action,input,agent.scopes)
  const wantsPart=action==='asset.search'&&input.part!=null
  if(wantsPart&&input.look===true)throw new Refusal('Send look to see a picture or part to take the file, not both')
  const original=wantsPart||action==='asset.search'&&input.look===true
  if(original)field(input,'assetId')
  const looking=action==='job.status'&&input.look===true
  if(looking&&(input.captureId||input.planId||input.key))throw new Refusal('Look at one saved version by its jobId')
  const value=await effect()
  const done=receipt(action,await agentResult(store,agent.scopes,action,value))
  const may=(kind:string)=>agent.scopes.includes('studio:evidence:'+kind)
  if(['asset.search','placement.find'].includes(action)||action==='proof.request.status'&&may('status')){
   // What agents read each day starts with what customers withdrew, until every copy is down.
   // Without a scope that reads withdrawals, only copies to take down are told. The list by horizon names no request.
   const named=may('status')||may('rights')
   // The overview holds both already, for every place and further ahead.
   const all=action==='placement.find'&&input.overview===true
   const open=all?[]:(await openWithdrawals(store,mail,store.actor)).filter(({left})=>named||left.length)
   const ending=all?[]:(await endingUses(store,mail,store.actor)).filter(({left})=>named||left.length)
   done.result={...(open.length&&{openWithdrawals:open.map(({requestId,...item})=>({...(named&&input.horizon==null&&{requestId}),...item}))}),
    // Then come the uses that end by themselves soon, or did while an outside copy is still up.
    ...(ending.length&&{endingUses:ending.map(({requestId,...item})=>({...(named&&input.horizon==null&&requestId&&{requestId}),...item}))}),
    // Then what a colleague who has gone left open. Only the owner's agent reads it.
    ...(action!=='asset.search'&&may('status')&&await leftOpen(store,may('response')||may('source'))),
    ...done.result,...(action==='proof.request.status'&&{latestAnswers:await withMail(store.db,await latestAnswers(store.db.withSession('first-primary'),store.actor,may('response')||may('source')),mail),whenAnswered:saysAnswers(mail),whenWithdrawn:mail?mailed:noMail,...hears&&{agentMail:hears}})}
  }
  if(original){
   if((done.result.items as unknown[]).length!==1)throw new Refusal('No original you may read has that assetId')
   if(wantsPart){
    const {picture,file}=await originalPart(store,field(input,'assetId'),input.part)
    return {...done,result:{...done.result,file},picture}
   }
   const {picture,look}=await lookAtOriginal(store,field(input,'assetId'))
   return {...done,result:{...done.result,look},picture}
  }
  if(!looking)return done
  const {picture,look}=await lookAt(store,value as Row<Cut>,agent.scopes)
  return {...done,result:{...done.result,look},picture}
 }catch(e){
  if(e instanceof ToolRefusal)throw e
  if(e instanceof LinkConflict)throw new ToolRefusal('revision_conflict',e.message,{current_revision:e.revision})
  if(e instanceof DeliveryError&&e.code!=='persistence_unavailable')
   throw new ToolRefusal('delivery_'+e.code,e.message,{reason:e.message,...e.field&&{field:e.field}})
  if(e instanceof ProofError)throw new ToolRefusal(e.code,e.message,{reason:e.message})
  // The whole batch was refused before anything was saved. Name the part to correct.
  if(e instanceof MoveError){
   const at=e.field.replace(/^input\./,''),reason=`Check ${at}. Nothing was saved.`
   throw new ToolRefusal('invalid_input',reason,{reason,field:at})
  }
  // A card is drawn before anything is saved, so a layout refusal has no effect to reconcile.
  if(e instanceof CardError)throw new ToolRefusal(e.code,e.message,{reason:e.message,field:e.field})
  if(e instanceof LibraryError){
   // Native diagnostics can name a private original. Keep only the validation instruction.
   const reason=e.code==='asset_not_found'?'Missing original revision':e.reason
   throw new ToolRefusal(e.code,reason,{reason,...(e.field?{field:e.field}:{})})
  }
  if(e instanceof Refusal&&e.message==='budget_exhausted')throw new ToolRefusal('budget_exhausted','The provider spend budget for this agent or day is used up; nothing was generated.',{next:'Carry on with work that needs no generation; spend opens again when the day\'s budget resets.'})
  // A native report may describe rows the caller cannot currently read.
  if(e instanceof Refusal&&['generation.spend','placement.find'].includes(action))
   throw new ToolRefusal('studio_refused','The report is unavailable.',{next:'Check access and the requested period, then restart without a cursor.'})
  if(e instanceof Refusal)throw new ToolRefusal('studio_refused',e.message,{reason:e.message,...e.field&&{field:e.field}})
  throw e
 }
}
