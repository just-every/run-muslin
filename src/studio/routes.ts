import {pageLetters} from './letters/page.ts'
import {tellOfErased,tellStops,toldBeforeErasure} from './letters/relay.ts'
import {letterStops} from './letters/stops.ts'
import {generationSpend} from './generation/spend.ts'
import {publishers,requireManagedScope,viewer,type Shown} from './viewer.ts'
import {companyName,readName,saveCompanyName} from './company-name.ts'
import {saveSequence,publishSequence,tourResponse} from './tours.ts'
import {operatorAuth,runtimeBindings,type Bindings} from '../auth.server'
import {Store,json,Refusal,field,type Input} from './store.ts'
import {run,placeForUse,studioView} from './actions.ts'
import {privateStudioSource} from './permissions.ts'
import {current,follow,share,renderJob} from './cuts.ts'
import {closed} from './closed.ts'
import {refusedCopy} from './refused-copy.ts'
import {admit} from './admission.ts'
import {handoff} from './handoff.ts'
import {observedTake,observedRender} from './runner-receipt.ts'
import {attachRender,renderStatus} from './films.ts'
import {capture,generator} from './jobs.ts'
import {transfer} from './transfer.ts'
import {CardError} from './creative/index.ts'
import {DeliveryError} from './delivery/index.ts'
import {MoveError} from './move/index.ts'
import {read,LibraryError} from './library/index.ts'
import {contribution} from './contributions.ts'
import {participant,bindProofMedia,ProofError} from './proof/index.ts'
import {decodeBase64} from './library/input.ts'
import {privateFiles} from './proof/private-files.ts'
import {noesHere} from './closed-uses.ts'
import {customerPlaces} from './places.ts'
import {trackTransition} from './agent/events.ts'
import {agentAdmission} from './agent/native.ts'
import {takeUpload} from './upload.ts'
import {agentResponse} from './agent/index.ts'
import {outgoing} from './outgoing.ts'
import {mailed,noMail,openWithdrawals,tellOwner} from './withdrawal-notice.ts'
import {saysAnswers,tellAnswers} from './answer-notice.ts'
import {endingUses,saysEndings,tellEndings} from './ending-notice.ts'
import {cancelLeft,endLeftLinks,leftLinks,readFrom} from './left-links.ts'
import {overview} from './overview.ts'
import {agentHears,agentMailbox,tellAgent} from './agent-notice.ts'

async function execute(env:Bindings,actor:string,action:string,input:Input){
 const store=new Store(env.DB,actor,trackTransition(env),agentAdmission(input)?.writeBatch)
 const ai=()=>generator(store,env)
 return admit(store,action,input,async()=>{
  if(input.promotion==='prohibited'||input.termsPermitPromotion===false)throw new Refusal('Prohibited promotion',403)
  if(action==='stops.read'||action==='stops.take')return letterStops(store,action,input,stops=>tellOfErased(env,stops))
  if(action.startsWith('import.')||action.startsWith('archive.'))return transfer(store,action,input,env.SESSION_SECRET)
  if(action.startsWith('capture.')||action.startsWith('job.')&&input.captureId)return capture(store,action,input,observedTake(store,env,input))
  if(action==='job.status'&&input.planId)return renderStatus(store,field(input,'planId'))
  if(action==='render.start'&&input.editId&&input.format!=='contribution')return attachRender(store,input,observedRender(store,env,input))
  if(action==='generation.spend')return generationSpend(store,env.AUTH_ORIGIN,input)
  if(action==='generation.estimate')return ai().quote(input)
  if(action==='generation.start'||action==='generation.reconcile'){
   if(!agentAdmission(input))throw new Refusal('Use the sponsored agent operation under company policy.',403)
   return ai().execute(action,input)
  }
  if(action==='job.status'&&input.key){
   if('reconcile' in input||'reference' in input)throw new Refusal('Use generation.reconcile for provider readback.',403)
   return ai().execute(action,input)
  }
  const managedIssue=async()=>{
   const names=await publishers(env)
   return (use:Shown)=>{
    try{requireManagedScope(use,names,env.AUTH_ORIGIN);return null}
    catch(error){if(error instanceof Refusal)return error.message;throw error}
   }
  }
  if(action==='studio'){
   const mail=!!outgoing(env),agent=mail&&agentMailbox(env)
   const says=(mail?mailed:noMail)+(agent?` It tells your agent at ${agent} only that something changed, also after an answer.`:'')
   const view=await studioView(store,await managedIssue())
   return {...view,left:await leftLinks(store),customersRead:await readName(store,env),answers:{mail,says:saysAnswers(mail)},withdrawals:{mail,says,open:await openWithdrawals(store,mail)},
    endings:{mail,says:saysEndings(mail),open:await endingUses(store,mail,undefined,{grants:view.grants,uses:view.placements})}}
  }
  if(action==='links.left.end')return endLeftLinks(store,input)
  if(action==='placement.find'&&input.overview===true)return overview(store,input,env.AUTH_ORIGIN)
  if(action==='proof.request.cancel'){
   const ended=await cancelLeft(store,input)
   if(ended)return ended
  }
  if(action==='company.name')return saveCompanyName(store,env,input)
  if(action==='job.status')return renderJob(store,field(input,'jobId'))
  if(action==='job.cancel')throw new Refusal('Render completed or already submitted. Check the receipt before changing a release.',409)
  if(input.predecessorDeliveryId!==undefined&&action!=='delivery.prepare')
   throw new Refusal('Choose the predecessor delivery in delivery.prepare')
  if(input.replacementDeliveryId!==undefined&&(action!=='placement.remove'||!input.deliveryId))
   throw new Refusal('Retire a controller copy with placement.remove using deliveryId and replacementDeliveryId')
  if(action.startsWith('delivery.')||input.deliveryId&&['placement.reconcile','placement.remove'].includes(action))return handoff(store,env,action,input)
  if(action==='walkthrough.edit')return saveSequence(store,input)
  if(action==='placement.publish'){
   const names=await publishers(env)
   if((input.expectedRevision!==undefined&&input.placementId===undefined)||(input.placementId!==undefined&&input.sequenceId!==undefined))
    throw new Refusal('Choose one managed placementId and expectedRevision to update a cut')
   if(input.sequenceId!==undefined){
    if(input.cutId!==undefined)throw new Refusal('Choose either a walkthrough sequenceId or a single cutId')
    return publishSequence(store,input,env.AUTH_ORIGIN,names)
   }
   requireManagedScope((await current(store,field(input,'cutId'))).use,names,env.AUTH_ORIGIN)
  }
  if(action.startsWith('proof.')&&action!=='proof.erase'||action==='rights.request'||action.startsWith('rights.')&&input.requestId&&!input.grantId)return contribution(await readFrom(store,action,input),env,action,input,managedIssue)
  if(action==='proof.erase'&&(input.requestId!==undefined||input.recordIds!==undefined)){
   const request=await store.db.prepare("SELECT json_extract(specification,'$.participant.contact') AS contact FROM proof_requests WHERE id=?").bind(String(input.requestId)).first<{contact:string}>()
   await toldBeforeErasure(env,request?.contact??String(input.email))
  }
  return run(store,action,input,env.SESSION_SECRET,action==='rights.check'?await managedIssue():undefined,env.AUTH_ORIGIN)
 },async request=>(await ai().quote(request)).reserveMicros,!!outgoing(env),agentHears(env))
}
/** One see-through pixel. */
const emptyPicture='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4AWMAAQAABQABNtCI3QAAAABJRU5ErkJggg=='
const privateFile=(data:ArrayBuffer,type:string,download?:string)=>new Response(data,{headers:{
 'Content-Type':type,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
 'Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':"default-src 'none'; media-src data:; style-src 'unsafe-inline'; sandbox",
 ...(download?{'Content-Disposition':'attachment; filename="'+download+'"'}:{})
}})
export async function studioResponse(request:Request,bindings:Bindings,later?:(work:Promise<unknown>)=>void):Promise<Response|null>{
 const env=runtimeBindings(bindings)
 const {pathname:path}=new URL(request.url)
 bindProofMedia(env.DB,privateFiles(env.DB))
 const tour=/^\/share\/([a-f0-9-]{36})(?:\/media\/(\d+))?$/.exec(path)
 const shared=/^\/share\/([0-9a-f]{40})(\/go)?$/.exec(path)
 try{
  if(tour)return await tourResponse(new Store(env.DB,'public'),request,tour[1],await viewer(env,request),tour[2])
  if(shared?.[2]&&['GET','HEAD'].includes(request.method))return await follow(new Store(env.DB,'public'),shared[1],await viewer(env,request),request)
  if(shared&&!shared[2]&&['GET','HEAD'].includes(request.method))return await share(new Store(env.DB,'public'),shared[1],await viewer(env,request),request)
  if(path.startsWith('/contribute/')){
   if(new URL(request.url).origin!==env.AUTH_ORIGIN)return json({error:'Invalid participant origin'},403)
   const after=(work:Promise<unknown>)=>later?later(work):work
   return await participant(request,env.DB,env.AUTH_ORIGIN,()=>companyName(env),what=>after(Promise.all([
    what==='withdrawal'&&tellOwner(env).catch(error=>console.error('A withdrawal is recorded and its mail to the owner is not sent yet',error)),
    what==='answer'&&tellAnswers(env).catch(error=>console.error('An answer is recorded and its mail to the person who asked is not sent yet',error)),
    // A use can be given with only a few days left.
    what==='answer'&&tellEndings(env).catch(error=>console.error('An answer is recorded and the mail that a use in it ends soon is not sent yet',error)),
    tellAgent(env).catch(error=>console.error('The agent is not told of a change yet',error)),
   ])),{...noesHere(env.DB),places:requestId=>customerPlaces(env.DB,env.AUTH_ORIGIN,requestId),letters:pageLetters(env,after)})
  }
  const upload=await takeUpload(request,env.DB,env.AUTH_ORIGIN,env.SESSION_SECRET)
  if(upload)return upload
  let heard=false
  const agent=await agentResponse(request,env,(actor,action,input)=>{
   heard||=action==='stops.take'
   return execute(env,actor,action,input)
  })
  if(heard)later?.(tellStops(env).catch(error=>console.error('A stop is recorded and the mail relay does not know it yet',error)))
  if(agent)return agent
  if(path.startsWith('/permission/')&&request.method==='GET'){
   const row=await env.DB.prepare("SELECT cut_id FROM studio_delivery WHERE id=? AND json_extract(body,'$.removal') IS NULL").bind(path.slice(12)).first<{cut_id:string}>()
   if(!row)return json({available:false},404)
   const cut=await current(new Store(env.DB,'public'),row.cut_id)
   return json({available:true,digest:cut.digest})
  }
  if(!path.startsWith('/api/studio/'))return null
  const session=await operatorAuth(env).getSession(request)
  if(!session||session.operator.status!=='active'||!['owner','admin'].includes(session.operator.role))throw new Refusal('Studio access required',403)
  const store=new Store(env.DB,session.operator.id,trackTransition(env))
  const media=/^\/api\/studio\/(preview|source)\/([a-zA-Z0-9_.:-]+)$/.exec(path)
  if(media&&request.method==='GET'){
   if(media[1]==='source'){
    await privateStudioSource(store,media[2])
    const {asset,bytes}=await read(env.DB,media[2])
    await privateStudioSource(store,media[2])
    return privateFile(bytes.slice().buffer,asset.mime)
   }
   const cut=await current(store,media[2])
   const bytes=await store.bytes(cut.id,cut.digest)
   await current(store,cut.id)
   return privateFile(bytes,cut.mime??'image/png')
  }
  if(request.method!=='POST'||request.headers.get('Origin')!==env.AUTH_ORIGIN||request.headers.get('content-type')?.split(';')[0]!=='application/json')throw new Refusal('Same-origin JSON required',403)
  if(Number(request.headers.get('content-length'))>32*1024*1024)throw new Refusal('Upload too large',413)
  const input=await request.json<Input>()
  if(!input||typeof input!=='object'||Array.isArray(input))throw new Refusal('Invalid studio input')
  const action=path.slice('/api/studio/'.length)
  if(action==='download'){
   try{
    const cut=await current(store,field(input,'cutId'))
    const data=await store.bytes(cut.id,cut.digest)
    const placement=await placeForUse(store,input,'download')
    await current(store,cut.id)
    const response=privateFile(data,cut.mime??'image/png',placement.filename)
    response.headers.set('X-Muslin-Placement-Id',placement.id)
    return response
   }catch(error){throw error instanceof Refusal?await refusedCopy(store,input,error):error}
  }
  const response=await execute(env,store.actor,action,input)
  return response instanceof Response?response:json(response)
 }catch(error){
  if(path.startsWith('/permission/'))return json({available:false},410)
  // A link that is over says so for good, also once an erasure took what it showed.
  if((shared||tour)&&(error instanceof Refusal||error instanceof LibraryError&&error.code==='asset_not_found')){
   // In somebody's page a closed picture leaves a gap. A broken picture would show its description, often the customer's own words.
   if(shared&&!shared[2]&&(request.headers.get('Sec-Fetch-Dest')==='image'||request.headers.get('Accept')?.startsWith('image/'))){
    const {headers}=privateFile(new ArrayBuffer(0),'image/png')
    headers.set('Cross-Origin-Resource-Policy','cross-origin')
    return new Response(request.method==='HEAD'?null:decodeBase64(emptyPicture),{status:410,headers})
   }
   return request.headers.get('Accept')?.includes('text/html')?closed(shared?.[2]?'The picture you pressed':'What was here'):json({error:'Unavailable'},410)
  }
  if(error instanceof DeliveryError&&['conflict','removal_started','in_flight'].includes(error.code))return json({error:error.message,code:error.code},409)
  if(error instanceof LibraryError||error instanceof CardError||error instanceof DeliveryError||error instanceof MoveError)return json({error:error.message,code:error.code},422)
  if(error instanceof ProofError)return json({error:error.message,code:error.code},error.status)
  // A fault here says nothing about the page.
  if(shared||tour)return json({error:'This page cannot be shown right now. Try again later.'},503)
  if(error instanceof Refusal)return json({error:error.message,...error.field&&{field:error.field}},error.status)
  if(error instanceof SyntaxError)return json({error:'Invalid JSON'},400)
  return json({error:'Could not complete this operation.'},500)
 }
}
