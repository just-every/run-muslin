import {publishedTours} from './tours.ts'
import {placementHorizon} from './horizon.ts'
import {originDelivery} from './origin.ts'
import {agentAdmission} from './agent/native.ts'
import {eraseCopies} from './agent/erase.ts'
import {edit,attachRender} from './films.ts'
import {ingest,search,read,erase} from './library/index.ts'
import {Store,field,hash,Refusal,type Input} from './store.ts'
import {recordGrant,restrict,permissions,decision,useFor,privateStudioSource} from './permissions.ts'
import {saveBrief,makeCut,place,trace,current,copied,locateCopy,readResult,recordResult,availability,type Cut,type Brief,type Placement} from './cuts.ts'
import {attachParticipantAsset,custodyAsset} from './custody-source.ts'
import type {CustodyReference} from './custody-rights.ts'
import {renderParticipant} from './custody-release.ts'
import {eraseParticipant} from './custody-erasure.ts'
import {decodeBase64} from './library/input.ts'
import {containWithdrawn} from './handoff.ts'
import {key} from './proof/data.ts'
import {publicLink} from './campaign.ts'
import {filtered,forgetImports,importedNames,searchSources} from './imported.ts'
import {importStates} from './import-consent.ts'
import {ownFile} from './vouch.ts'

async function placementsWithCustody(store:Store,assetId?:string){
 const placements=await trace(store,assetId)
 const cuts=await store.all<{custody?:CustodyReference}>('cut',assetId)
 const evidence=new Map(cuts.filter(cut=>cut.custody).map(cut=>[cut.id,cut.custody!]))
 return placements.map(placement=>{
  const custody=evidence.get(placement.cutId)
  return {...placement,custody:custody?[custody]:[]}
 })
}

// The same origin counts as muslin://placement/<id>, for every managed link in one read.
async function withServes<T extends Awaited<ReturnType<typeof trace>>[number]>(store:Store,input:Input,items:T[]){
 if(input.serves!==true)return items
 const links=items.flatMap(p=>p.kind==='managed'&&'revision' in p&&typeof p.revision==='number'?[{id:p.id,revision:p.revision}]:[])
 const counts=await originDelivery(store,links)
 return items.map(p=>counts.has(p.id)?{...p,originDelivery:counts.get(p.id)}:p)
}

export async function placeForUse(store:Store,input:Input,kind:Placement['kind']){
 const cut=await(kind==='external'?copied:current)(store,field(input,'cutId'))
 if('custody' in cut){
  for(const key of ['channel','publisher','territory','audience','purpose'] as const){
   if(input[key]!==undefined&&input[key]!==cut.use[key])throw new Refusal('Participant terms do not cover the requested '+key,403)
  }
 }
 return place(store,input,kind)
}

async function ingestSource(store:Store,input:Input){
 if(['requestId','sourceId','receiptId'].some(key=>input[key]!==undefined))return attachParticipantAsset(store,input)
 // Stored first, these bytes would stay unverified for good and could never carry a permission.
 if(input.origin==='product'&&agentAdmission(input)){
  throw new Refusal('An uploaded file cannot prove it is a product capture, so nothing was stored. Use origin company for a screenshot the company made, or capture.prepare to record a verified take')
 }
 if(input.origin==='customer'||typeof input.source==='string'&&input.source.startsWith('proof:')){
  throw new Refusal('Attach customer material through the exact participant proof receipt',403)
 }
 try{return await ingest(store.db,store.actor,input,store.writeBatch)}
 catch(error){
  const base64=input.bytesBase64
  if(error instanceof Error&&'code' in error&&['source_conflict','storage_error'].includes(String(error.code))&&typeof base64==='string'){
   const sha=await hash(decodeBase64(base64))
   if(await store.db.prepare('SELECT 1 FROM proof_protected_digests WHERE digest=? LIMIT 1').bind(sha).first()){
    throw new Refusal('These bytes require their original participant proof',403)
   }
  }
  throw error
 }
}

export async function studioView(store:Store,managed?:(use:Cut['use'])=>string|null){
 const [assets,briefs,cuts,grants,placements]=await Promise.all([
  search(store.db),store.all<Brief>('brief'),store.all<Cut>('cut'),permissions(store),placementsWithCustody(store)
 ])
 const requests=await store.db.prepare(`SELECT id,json_extract(specification,'$.participant.name') AS name,
  (SELECT outcome FROM proof_answers a WHERE a.request_id=r.id AND review_id IS NULL) AS outcome
  FROM proof_requests r WHERE owner=? ORDER BY created_at DESC`).bind(store.actor).all()
 return {requests:requests.results,assets,briefs,grants,placements,cuts:cuts.map(c=>({...c,recordedGrants:c.grantIds,managedIssue:managed?.(c.use),...availability(grants,c)}))}
}

export async function run(store:Store,action:string,input:Input,secret?:string,managed?:(use:Cut['use'])=>string|null){
 switch(action){
  case 'studio': return studioView(store)
  case 'brand.get': return store.all<Brief>('brief')
  case 'brief.save': return saveBrief(store,input)
  case 'asset.search': return filtered(input)?searchSources(store,input):search(store.db)
  case 'grant.find':return {items:await permissions(store,field(input,'assetId'))}
  case 'cut.find':{
   const cuts=await store.all<Cut>('cut',field(input,'assetId'))
   return {items:cuts.filter(c=>c.actor===store.actor).map(({id,briefId,format,digest,createdAt,grantIds})=>
    ({id,briefId,format,digest,createdAt,grantIds}))}
  }
  case 'asset.ingest': return ingestSource(store,input)
  case 'rights.record_evidence': {
   await privateStudioSource(store,field(input,'assetId'))
   const {asset}=await read(store.db,field(input,'assetId'))
   if(asset.origin==='unverified')throw new Refusal('Verify source identity first. This original is unverified and cannot carry a permission. If the company made it, export it again and ingest that file with origin company. For a moved-in file, a person in the studio can say so under Import sources')
   // A name or a no can reach the imported record after somebody vouched for the file.
   const moved=asset.source.startsWith('import:')&&(await importStates(store)).find(({source})=>source.id===asset.source.slice(7))
   if(moved&&!ownFile(moved))throw new Refusal('The imported record of this file names a customer, or says somebody refused. It cannot carry a permission. Ask that person with proof.request.prepare unless they said no')
   return recordGrant(store,input)
  }
  case 'rights.check': {
   if(input.cutId){
    const cut=await store.get<Cut>('cut',field(input,'cutId'))
    return {...availability(await permissions(store),cut),managedIssue:managed?.(cut.use)}
   }
   const id=field(input,'assetId')
   const asset=await custodyAsset(store,id)
   const edits=asset?[asset.revision_id?'excerpt':'verbatim',...input.cardFormat?['technical']:[]]:['crop','text']
   const use=useFor(input,[id],'prospective',edits)
   return {...decision(await permissions(store,id),use),managedIssue:managed?.(use)}
  }
  case 'rights.record_withdrawal': {
   const event=await restrict(store,input)
   const queued=await containWithdrawn(store)
   const placements=await placementsWithCustody(store,event.assetId)
   const affected=placements.filter(p=>p.grantIds.includes(event.grantId)&&(event.channel==='*'||event.channel===p.channel))
   // Outside copies stay open until their controller or custodian confirms removal.
   const pending=affected.filter(p=>p.kind!=='managed'&&p.status!=='removed').map(p=>p.id)
   return {event,affected,queued,pending,placements}
  }
  case 'render.start':return input.format==='contribution'?renderParticipant(store,input):input.editId?attachRender(store,input):makeCut(store,input)
  case 'variant.make':return input.format==='contribution'?renderParticipant(store,input):makeCut(store,input)
  case 'project.edit':{
   if(input.timeline)return edit(store,input)
   const old=await store.get<Cut>('cut',field(input,'cutId'))
   return makeCut(store,{...old.use,briefId:old.briefId,assetId:old.use.assetIds[0],format:old.format,hook:old.hook,alt:old.alt,crop:old.crop,...input})
  }
  case 'placement.publish':return placeForUse(store,input,'managed')
  case 'placement.record':{
   let id=input.placementId==null?null:field(input,'placementId')
   const reading=input.result==null?null:readResult(input.result)
   if(id===null)id=(await placeForUse(store,input,'external')).id
   else if(input.url==null&&!reading)throw new Refusal('With placementId, give the url where the copy now is, or a result')
   else if(input.url!=null)await locateCopy(store,input)
   if(reading)await recordResult(store,id,reading)
   return (await trace(store)).find(item=>item.id===id)!
  }
  case 'placement.find':{
   if(input.copies!==undefined||input.horizon!==undefined||input.cursor!==undefined||input.limit!==undefined)return placementHorizon(store,input)
   if(input.sequenceId!==undefined){
    if(input.assetId!==undefined||input.requestId!==undefined)throw new Refusal('Find a walkthrough by sequenceId alone')
    const tours=await publishedTours(store,field(input,'sequenceId'))
    const parts=new Set(tours.flatMap(t=>t.parts))
    const items=(await placementsWithCustody(store)).filter(p=>parts.has(p.id))
    return {tours,items:await withServes(store,input,items)}
   }
   const items=await placementsWithCustody(store,input.requestId?'proof:'+key(input.requestId,'Request ID'):input.assetId?field(input,'assetId'):undefined)
   const id=input.placementId?field(input,'placementId'):undefined
   if(id)return withServes(store,input,items.filter(p=>p.id===id))
   const url=input.url==null?null:publicLink(input,'url'),campaignId=input.campaignId==null?null:field(input,'campaignId')
   // A list shows the newest reading from each source. One placement shows them all.
   const matches=items.filter(p=>(url===null||p.url===url)&&(campaignId===null||p.campaignId===campaignId))
    .map(p=>p.results?{...p,results:p.results.filter((r,at,all)=>all.findIndex(other=>other.source===r.source)===at)}:p)
   return withServes(store,input,matches)
  }
  case 'placement.reconcile':{
   const p=await store.get<Placement>('placement',field(input,'placementId'))
   if(p.kind==='managed'||p.deliveryId)throw new Refusal('Check the managed or provider receipt instead')
   return store.save('removal',{placementId:p.id,evidence:field(input,'custodianReceipt',2000),controller:p.controller},p.use.assetIds)
  }
  case 'placement.remove': {
   const p=await store.get<Placement>('placement',field(input,'placementId'))
   if(p.deliveryId)throw new Refusal('Remove delivery '+p.deliveryId+' through its controller with deliveryId')
   if(p.kind!=='managed'){
    // Only the custodian can remove this copy. Record the request; removal stays unconfirmed until reconciled.
    if(input.request===undefined)throw new Refusal('Ask '+p.controller+' to remove the copy at '+p.destination+', record that request here as request, then reconcile with their confirmation')
    await store.save('removal-request',{placementId:p.id,controller:p.controller,destination:p.destination,request:field(input,'request',2000)},p.use.assetIds)
    return (await trace(store)).find(item=>item.id===p.id)!
   }
   return store.save('removal',{placementId:p.id,evidence:'Managed access disabled'},p.use.assetIds)
  }
  case 'proof.erase':{
   if(input.requestId!==undefined)return eraseParticipant(store,input,secret)
   // An imported quote can have no file, so its own record names it.
   const record=input.recordId==null?null:field(input,'recordId')
   if(record&&input.assetId!=null)throw new Refusal('Send assetId or recordId, not both')
   if(record&&!await store.db.prepare('SELECT 1 FROM studio_import WHERE id=?').bind(record).first())throw new Refusal('Unknown imported record',404)
   const held=record&&await store.db.prepare("SELECT id FROM studio_library_assets WHERE source='import:'||?").bind(record).first<{id:string}>()
   const id=held?held.id:record??field(input,'assetId')
   if(await custodyAsset(store,id))throw new Refusal('Use the participant request ID to erase a proof-bound source',409)
   const asset=record&&!held?null:(await read(store.db,id)).asset
   const imported=record??(asset?.source.startsWith('import:')?asset.source.slice(7):null)
   if((await trace(store,id)).some(p=>p.kind!=='managed'&&p.status!=='removed'))throw new Refusal('Reconcile external copies before erasing placement details',409)
   const at=new Date().toISOString()
   const names=[...new Set([id,...imported?await importedNames(store.db,imported):[]])]
   const fence=store.db.prepare('INSERT OR IGNORE INTO studio_erased SELECT value,? FROM json_each(?)').bind(at,JSON.stringify(names))
   // The import keeps its own copy of the words and bytes. Erasing the original has to take that too.
   const forget=imported?forgetImports(store.db,[imported]):null
   const forgotten=forget?[forget.records,forget.files(await forget.digests())]:[]
   const copies=await eraseCopies(store,input,secret,at,id)
   // An export can name only the imported record, if it was made before the file arrived.
   const remove=store.db.prepare('DELETE FROM studio_records WHERE id IN (SELECT record_id FROM studio_ingredients WHERE asset_id IN (?,?))').bind(id,imported??id)
   if(store.writeBatch){
    await store.writeBatch(fence,[...copies,remove,store.db.prepare('DELETE FROM studio_library_assets WHERE id=?').bind(id),...forgotten])
   }else await erase(store.db,id,[...copies,fence,remove],forgotten)
   return {erased:true}
  }
  default:throw new Refusal('Unknown studio action',404)
 }
}
