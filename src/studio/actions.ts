import {publishedTours,studioTours} from './tours.ts'
import {removeManaged} from './managed.ts'
import {placementHorizon} from './horizon.ts'
import {linkVisits,originDelivery} from './origin.ts'
import {agentAdmission} from './agent/native.ts'
import {edit,attachRender} from './films.ts'
import {describe,ingest,search,read} from './library/index.ts'
import {Store,field,hash,Refusal,type Input} from './store.ts'
import {recordGrant,restrict,permissions,decision,useFor,privateStudioSource} from './permissions.ts'
import {saveBrief,makeCut,place,trace,current,copied,locateCopy,readResult,recordResult,availability,type Cut,type Brief,type Placement} from './cuts.ts'
import {attachParticipantAsset,custodyAsset} from './custody-source.ts'
import type {CustodyReference} from './custody-rights.ts'
import {renderParticipant} from './custody-release.ts'
import {isFilm,notAPicture,pageEdits,renderRecording} from './recording-release.ts'
import {eraseEvidence} from './erasure.ts'
import {CHUNK_CHARS,decodeBase64} from './library/input.ts'
import {containWithdrawn} from './handoff.ts'
import {mailOf} from './proof/cancellation.ts'
import {key,tookAllBack} from './proof/data.ts'
import {publicLink} from './campaign.ts'
import {filtered,requestStage,searchSources} from './imported.ts'
import {materialYes,writtenYes} from './proof/rights.ts'
import {mailAnswers} from './request-state.ts'
import {importStates} from './import-consent.ts'
import {noesHere} from './closed-uses.ts'
import {ownFile} from './vouch.ts'
import {noteVersion,shownVersions,withVersion} from './product-version.ts'
import {checkPiece,clearPiece,inParts,takePiece} from './parts.ts'
import {addressFor,namedFile,uploaded} from './upload.ts'
import {companyPicture,keepFinished,needsCredit} from './finished.ts'
import {isOwner} from './access.ts'

async function placementsWithCustody(store:Store,assetId?:string,known?:Awaited<ReturnType<typeof permissions>>){
 const placements=await trace(store,assetId,known)
 const cuts=await store.all<{custody?:CustodyReference}>('cut',assetId)
 const evidence=new Map(cuts.filter(cut=>cut.custody).map(cut=>[cut.id,cut.custody!])),shows=await shownVersions(store)
 return placements.map(placement=>{
  const custody=evidence.get(placement.cutId)
  return {...placement,shows:shows(placement),custody:custody?[custody]:[]}
 })
}

// The same counts as muslin://placement/<id>, for every managed link and every counted link in one read.
async function withServes<T extends Awaited<ReturnType<typeof trace>>[number]>(store:Store,input:Input,items:T[]){
 if(input.serves!==true)return items
 const links=items.flatMap(p=>p.kind==='managed'&&'revision' in p&&typeof p.revision==='number'?[{id:p.id,revision:p.revision}]:[])
 const [counts,visits]=await Promise.all([originDelivery(store,links),linkVisits(store,items.filter(p=>p.visitUrl).map(p=>p.id))])
 return items.map(p=>({...p,...(counts.has(p.id)&&{originDelivery:counts.get(p.id)}),...(visits.has(p.id)&&{visits:visits.get(p.id)})}))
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

async function ingestSource(store:Store,input:Input,origin:string,secret?:string){
 if(['requestId','sourceId','receiptId'].some(key=>input[key]!==undefined)){
  if(input.productVersion!=null)throw new Refusal('productVersion is for your own screenshots and recordings. Leave it out for a customer\'s answer')
  return attachParticipantAsset(store,input)
 }
 // Stored first, these bytes would stay unverified for good and could never carry a permission.
 if(input.origin==='product'&&agentAdmission(input)){
  throw new Refusal('An uploaded file cannot prove it is a product capture, so nothing was stored. Use origin company for a screenshot the company made, or capture.prepare to record a verified take')
 }
 if(input.origin==='customer'||typeof input.source==='string'&&input.source.startsWith('proof:')){
  throw new Refusal('Attach customer material through the exact participant proof receipt',403)
 }
 const named=await namedFile(store,input)
 const piece=inParts(input)?checkPiece(field(input,'name',255),input.mime,input,input.bytesBase64):null
 const held=async(sha:string)=>{
  const row=await store.db.prepare('SELECT id,actor,name,byte_length FROM studio_library_assets WHERE source=? AND digest=?').bind(field(input,'source',2048),sha).first<{id:string;actor:string;name:string;byte_length:number}>()
  if(!row||named&&(row.actor!==store.actor||row.name!==input.name||row.byte_length!==named.bytes))return null
  if(named)await privateStudioSource(store,row.id)
  const {bytes}=await read(store.db,row.id)
  return {bytes,slice:(from:number)=>({sql:`(SELECT base64 FROM studio_library_chunks WHERE asset_id=? AND ordinal=${from/CHUNK_CHARS})`,key:row.id})}
 }
 const taken=piece&&await takePiece(store,piece,()=>held(piece.sha256))
 if(taken&&'waiting' in taken)return taken
 const stored=named?await uploaded(store.db,named)??await held(named.sha256):taken?.stored
 if(named&&!stored)return addressFor(named,origin,secret)
 const clear=async()=>{
  if(piece)await clearPiece(store,piece)
  if(named)await store.db.prepare('DELETE FROM studio_files WHERE digest=?').bind(named.key).run()
 }
 try{
  const asset=await withVersion(store,input,async()=>named?.sha256??piece?.sha256??hash(decodeBase64(String(input.bytesBase64))),
   facts=>ingest(store.db,store.actor,facts,store.writeBatch,stored??undefined))
  await clear()
  return asset
 }
 catch(error){
  const base64=input.bytesBase64
  if(error instanceof Error&&'code' in error&&['source_conflict','storage_error'].includes(String(error.code))&&(named||typeof base64==='string')){
   const sha=named?.sha256??piece?.sha256??await hash(decodeBase64(String(base64)))
   if(await store.db.prepare('SELECT 1 FROM proof_protected_digests WHERE digest=? LIMIT 1').bind(sha).first()){
    await clear()
    throw new Refusal('These bytes require their original participant proof',403)
   }
  }
  throw error
 }
}

// The browser supplies the original's evidence reference from the signed-in studio. Private words stay in the fragment.
function proposal(id:string,use:Cut['use'],origin:string){
 const fields=new URLSearchParams({assetId:id,holder:'HOLDER',terms:'TERMS',channels:use.channel,publishers:origin,
  audiences:use.audience,purposes:use.purpose,territories:use.territory,edits:use.edits.join(', ')||'none'})
 const link=origin+'/app?'+new URLSearchParams({view:'rights',source:id})+'#'+fields
 return {link,publisher:origin,next:'Replace HOLDER and TERMS in the fragment with the URL-encoded rights holder and exact proposed terms. Share privately with the signed-in owner to review, edit and confirm only what the holder permits. An email address proves nothing. Recheck rights and make the version with the publisher shown here.'}
}

async function makeVersion(store:Store,input:Input){
 if(input.format==='contribution')return renderParticipant(store,input)
 if(input.format==='recording')return renderRecording(store,input)
 await notAPicture(store,field(input,'assetId'))
 return input.format==='finished'?keepFinished(store,input):makeCut(store,input)
}

export async function studioView(store:Store,managed?:(use:Cut['use'])=>string|null){
 const grants=await permissions(store)
 const [assets,briefs,cuts,placements,tours]=await Promise.all([
  search(store.db),store.all<Brief>('brief'),store.all<Cut>('cut'),placementsWithCustody(store,undefined,grants),studioTours(store)
 ])
 const [requests,written,files,mail]=await Promise.all([store.db.prepare(`SELECT id,json_extract(specification,'$.participant.name') AS name,
  (SELECT outcome FROM proof_answers a WHERE a.request_id=r.id AND review_id IS NULL) AS outcome,
  CASE WHEN ${requestStage}='prepared' AND EXISTS(SELECT 1 FROM proof_transport t WHERE t.request_id=r.id AND t.state<>'not_sent') THEN 'unclear' ELSE ${requestStage} END AS state,
  ${mailOf}<>'not_sent' AS mailed,${tookAllBack('r.id')} AS tookAllBack,
  (SELECT max(json_extract(w.request,'$.type')) FROM proof_answers a JOIN proof_withdrawals w ON w.answer_id=a.id
   WHERE a.request_id=r.id AND a.review_id IS NULL AND w.choice='private_intake') AS everything
  FROM proof_requests r WHERE owner=? ORDER BY created_at DESC`).bind(store.actor).all<{id:string;state:string}>(),writtenYes(store.db,store.actor,noesHere(store.db)),materialYes(store.db,store.actor,noesHere(store.db)),mailAnswers(store.db,store.actor)])
 return {requests:requests.results.map(r=>({...r,state:r.state==='prepared'?mail.get(r.id)??r.state:r.state,writtenYes:written.get(r.id)??null,...files.has(r.id)&&{fileWaits:true}})),assets,briefs,grants,placements,tours,cuts:cuts.map(c=>({...c,recordedGrants:c.grantIds,managedIssue:managed?.(c.use),...availability(grants,c)}))}
}

export async function run(store:Store,action:string,input:Input,secret?:string,managed?:(use:Cut['use'])=>string|null,origin=''){
 switch(action){
  case 'studio': return studioView(store)
  case 'brand.get': return store.all<Brief>('brief')
  case 'brief.save': return saveBrief(store,input)
  case 'product.version': return noteVersion(store,input)
  case 'asset.search': return filtered(input)?searchSources(store,input):search(store.db)
  case 'grant.find':return {items:await permissions(store,field(input,'assetId'))}
  case 'cut.find':{
   const cuts=await store.all<Cut>('cut',field(input,'assetId'))
   return {items:cuts.filter(c=>c.actor===store.actor).map(({id,briefId,format,digest,createdAt,grantIds})=>
    ({id,briefId,format,digest,createdAt,grantIds}))}
  }
  case 'asset.ingest': return ingestSource(store,input,origin,secret)
  case 'rights.record_evidence': {
   if(input.proposal&&(agentAdmission(input)||!await isOwner(store)))throw new Refusal('Only the owner can confirm a proposed permission',403)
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
   const finished=input.format==='finished'
   const edits=asset?[asset.revision_id?'excerpt':'verbatim',...input.cardFormat?['technical']:[]]
    :finished?[]:await isFilm(store,id)?pageEdits:['crop','text']
   const use=useFor(input,[id],'prospective',edits)
   const answer=decision(await permissions(store,id),use),managedIssue=managed?.(use)
   if(finished||!asset&&!answer.allowed&&origin){
    const picture=!asset&&companyPicture(await describe(store.db,id))
    if(finished&&!picture)return {...answer,allowed:false,reasons:['Finished requires a company PNG or JPEG'],managedIssue}
    if(finished&&answer.disclosures.length)return {...answer,allowed:false,reasons:[needsCredit],managedIssue}
    if(picture&&!answer.allowed&&origin)return {...answer,managedIssue,askOwner:proposal(id,use,origin)}
   }
   return {...answer,managedIssue}
  }
  case 'rights.record_withdrawal': {
   const event=await restrict(store,input)
   const queued=await containWithdrawn(store)
   // One customer's words can stand in several versions and mails. Each yes to this use ended with this.
   const custody=await custodyAsset(store,event.assetId)
   const ended=new Set([event.grantId,...custody?(await permissions(store)).filter(g=>'custody' in g&&g.custody.requestId===custody.request_id&&g.withdrawals.some(w=>w.at===event.at)).map(g=>g.id):[]])
   const placements=await placementsWithCustody(store,custody?'proof:'+custody.request_id:event.assetId)
   const affected=placements.filter(p=>p.grantIds.some(id=>ended.has(id))&&(event.channel==='*'||event.channel===p.channel))
   // Outside copies stay open until their controller or custodian confirms removal.
   const pending=affected.filter(p=>p.kind!=='managed'&&p.status!=='removed').map(p=>p.id)
   return {event,affected,queued,pending,placements}
  }
  case 'render.start':return input.format!=='contribution'&&input.editId?attachRender(store,input):makeVersion(store,input)
  case 'variant.make':return makeVersion(store,input)
  case 'project.edit':{
   if(input.timeline)return edit(store,input)
   const old=await store.get<Cut>('cut',field(input,'cutId'))
   // A field sent as null is left out, so the version keeps what it says.
   const changed=Object.fromEntries(Object.entries(input).filter(([,value])=>value!==null))
   const format=changed.format??old.format
   return (format==='recording'?renderRecording:format==='finished'?keepFinished:makeCut)(store,{...old.use,briefId:old.briefId,assetId:old.use.assetIds[0],format:old.format,hook:old.hook,alt:old.alt,crop:old.crop,href:old.href,...changed})
  }
  case 'placement.publish':return placeForUse(store,input,'managed')
  case 'placement.record':{
   let id=input.placementId==null?null:field(input,'placementId')
   if(id!==null&&input.repostOf!=null)throw new Refusal('Use repostOf with the cut and its address. Use placementId only to update a copy')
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
   return removeManaged(store,p)
  }
  case 'proof.erase':return eraseEvidence(store,input,secret)
  default:throw new Refusal('Unknown studio action',404)
 }
}
