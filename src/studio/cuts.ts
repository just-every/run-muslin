import { recordOrigin,recordVisit } from './origin.ts'
import {managedTarget,changeLink,managedReceipt,linkState,LinkConflict,type LinkChange} from './managed.ts'
import {requireViewer,type Viewer} from './viewer.ts'
import {campaign,publicLink} from './campaign.ts'
import type {Campaign,DeliveryRecord} from './delivery/index.ts'
import {deliveryLinks} from './delivery/replacement.ts'
import {describe,read} from './library/index.ts'
import {renderCard,getCardLayout,type Card} from './creative/index.ts'
import {type Grant,type Use} from './rights/index.ts'
import {permissions,requireUse,useFor,decision} from './permissions.ts'
import {readVersion} from './product-version.ts'
import {field,hash,Refusal,Store,type Input,type Row} from './store.ts'

export interface Brief {
 brand:string;colour:string;product:string;audience:string;hook:string;cta:string;claimEvidence:string;channel:string;purpose:string;destination:string;font:string;logo?:string
 /** The product version that is out from now on. */
 currentVersion?:string
}
export interface Cut {
 provenance?:{status:'verified';planId:string;planSha256:string;outputSha256:string}
 mime?:string;editId?:string;manifest?:import('./media/types.ts').Manifest;sources?:Record<string,string>
 use:Use;briefId:string;format:string;hook:string;alt:string;cta:string;digest:string
 grantIds:string[];disclosure:string;origin:string;sourceDigest:string;crop?:Card["crop"];width?:number;height?:number
 /** Where the button on a recording's page leads. */
 href?:string
}
export interface Placement extends Campaign {
 url?:string|null
 /** The attachment name issued with a download. Earlier placements did not record it. */
 filename?:string
 /** The removed external copy this occurrence follows. */
 repostOf?:string
 /** Where the placement's own counted link leads. */
 href?:string
 deliveryId?:string;cutId:string;channel:string;destination:string;controller:string;use:Use;grantIds:string[]
 kind:'managed'|'external'|'download';digest:string
}

/** One dated reading of how an outside copy did, as another tool reported it. Null means not known. */
export interface PlacementResult {
 placementId:string;source:string;observedAt:string;counts:Record<string,number|null>
}

export async function saveBrief(store:Store,input:Input){
 const colour=field(input,'colour',7)
 if(!/^#[0-9a-f]{6}$/i.test(colour))throw new Refusal('Choose a six-digit brand colour')
 const currentVersion=readVersion(input,'currentVersion')
 const brief:Brief={brand:field(input,'brand'),colour,...(currentVersion&&{currentVersion}),product:field(input,'product'),audience:field(input,'audience'),
  hook:field(input,'hook',108),cta:field(input,'cta',48),claimEvidence:field(input,'claimEvidence',2000),
  purpose:field(input,'purpose'),channel:field(input,'channel'),destination:field(input,input.destination?'destination':'channel'),font:'Barlow SemiBold',
  ...(input.logo?{logo:field(input,'logo')}:{})}
 return store.save('brief',brief)
}
function notice(grants:Grant[],ids:string[],disclosures:string[]){
 return [...new Set([...disclosures,...grants.filter(g=>ids.includes(g.id)).map(g=>g.attribution).filter(Boolean)])].join(' · ')
}
export async function makeCut(store:Store,input:Input){
 const brief=await store.get<Brief>('brief',field(input,'briefId'))
 const assetId=field(input,'assetId'),revision=crypto.randomUUID()
 const use=useFor({...input,audience:brief.audience},[assetId],revision,['crop','text'])
 const grants=await permissions(store,assetId)
 const {grantIds,disclosures}=requireUse(grants,use)
 const {asset,bytes}=await read(store.db,assetId)
 if(!['image/png','image/jpeg'].includes(asset.mime))throw new Refusal('Select a PNG or JPEG for a static card')
 if(asset.origin==='unverified')throw new Refusal('Confirm the original source before rendering')
 const format=field(input,'format')
 if(format!=='portrait'&&format!=='landscape'&&format!=='square')throw new Refusal('Unknown format')
 const hook=input.hook?field(input,'hook',108):brief.hook
 const disclosure=notice(grants,grantIds,disclosures)
 const card:Card={crop:(input.crop??undefined) as Card['crop'],image:bytes,mime:asset.mime,format,hook,cta:brief.cta,brand:brief.brand,colour:brief.colour,disclosure}
 const output=await renderCard(card)
 const {width,height}=getCardLayout(format)
 const cut:Cut={use,briefId:brief.id,hook,format,width,height,alt:field(input,'alt',1000),cta:card.cta,disclosure,grantIds,
  crop:card.crop,origin:asset.origin,sourceDigest:asset.digest,digest:await hash(output)}
 requireUse(await permissions(store,assetId),use)
 return store.save('cut',cut,[assetId],output,revision)
}
// Releases stay bound to their recorded grants. A later grant cannot relight an old URL.
export function availability(grants:Grant[],cut:Cut,now?:string){
 if(cut.manifest&&(!cut.provenance||cut.provenance.outputSha256!==cut.digest))
  return {allowed:false,reasons:['Missing verified rendition'],disclosures:[],grantIds:[],bindings:[]}
 return decision(grants.filter(g=>cut.grantIds.includes(g.id)),cut.use,now)
}
export async function current(store:Store,cutId:string){
 const cut=await store.get<Cut>('cut',cutId)
 if(cut.manifest){
  const planId=cut.provenance?.planId
  if(!planId)throw new Refusal('Unverified render',410)
  const record=await store.get<{planSha256:string}>('render-plan',planId)
  if(record.actor!==cut.actor||record.planSha256!==cut.provenance?.planSha256)throw new Refusal('Render plan unavailable',410)
 }else if(!('custody' in cut)){
  // Each visitor of a recording's page gets the page alone. Its original beside it would fill the Worker's memory.
  const asset=cut.format==='recording'?await describe(store.db,cut.use.assetIds[0]):(await read(store.db,cut.use.assetIds[0])).asset
  if(asset.origin==='unverified'||asset.origin!==cut.origin||asset.digest!==cut.sourceDigest)throw new Refusal('Source unavailable',410)
 }
 // Strangers open public links. Check what this one shows, not every recording in the library.
 const status=availability(await permissions(store,cut.use.assetIds),cut)
 if(!status.allowed)throw new Refusal(status.reasons.join(' · ')||'Use withdrawn',410)
 return cut
}
// A copy that is already out stays a fact after permission ends, and has to be
// recorded to be taken down. Its status still comes from the current rights.
export async function copied(store:Store,cutId:string){
 const cut=await store.get<Cut>('cut',cutId)
 if(!cut.grantIds.length)throw new Refusal('The source was erased, so nothing more is recorded about its copies. Confirm a removal with placement.reconcile',410)
 return cut
}
export async function renderJob(store:Store,id:string){
 const handle=await store.db.prepare("SELECT 1 FROM studio_records WHERE kind='cut' AND id=? AND actor=?").bind(id,store.actor).first()
 if(!handle)throw new Refusal('Unknown cut',404)
 return current(store,id)
}
export function requireDestination(grants:Grant[],destination:string){
 if(grants.some(g=>g.placements&&!g.placements.includes(destination)))
  throw new Refusal('Placement outside the recorded evidence',403)
}
/** The counted link of a placement that leads somewhere, relative to this installation like a managed url. */
export const visitLink=(p:{id:string;href?:string})=>p.href?{visitUrl:'/share/'+p.id+'/go'}:{}
export async function preparePlacement(cut:Row<Cut>,attribution:Campaign & {url?:string;href?:string;repostOf?:string},kind:Placement['kind'],destination:string,controller:string,
 download?:{actor:string;key:string}){
 const record:Placement={cutId:cut.id,kind,destination,controller,channel:cut.use.channel,use:cut.use,grantIds:cut.grantIds,digest:cut.digest,...attribution}
 // Each download issues another file, even for the same desk. Only a retry by the same operator shares its ID.
 // Keep the original identities for managed links and logged copies.
 const identity=kind==='download'?[kind,download??crypto.randomUUID()]
  :[cut.id,kind,destination,controller,...(Object.keys(attribution).length?[attribution]:[])]
 const key=await hash(new TextEncoder().encode(JSON.stringify(identity)))
 const id=key.slice(0,40)
 if(kind==='download'){
  const type=cut.mime??'image/png'
  const extension=type==='video/mp4'?'mp4':type.startsWith('text/html')?'html':type==='image/png'?'png':null
  if(!extension)throw new Refusal('Unsupported download type')
  record.filename=cut.id+'-'+id+'.'+extension
 }
 return {id,record}
}
export async function place(store:Store,input:Input,kind:Placement['kind']){
 const target=kind==='managed'&&input.placementId!==undefined?await managedTarget(store,input):null
 const cut=kind==='external'?await copied(store,field(input,'cutId')):await current(store,field(input,'cutId'))
 const destination=target?.p.destination??field(input,'destination'),controller=target?.p.controller??field(input,'controller')
 const grants=(await permissions(store)).filter(g=>cut.grantIds.includes(g.id))
 if(kind==='managed')requireDestination(grants,destination)
 if(target){
  const old=await current(store,target.latest?.cutId??target.p.cutId)
  return changeLink(store,target,old,cut)
 }
 if(kind==='download'&&([destination,controller].some(s=>s.includes('/'))||!grants.length||grants.some(g=>!g.handoffs?.includes(destination+'/'+controller))))
  throw new Refusal('No permission for this destination and recipient',403)
 const tags=campaign(input)
 const attribution={...tags,...(kind==='external'&&input.url!==undefined&&{url:publicLink(input,'url')}),
  ...(kind!=='download'&&input.href!=null&&{href:publicLink(input,'href')}),
  ...(kind==='external'&&input.repostOf!=null&&{repostOf:field(input,'repostOf',40)})}
 // Only an explicit predecessor changes the ID. Retrying after another removal still finds this repost.
 if(attribution.repostOf){
  const prior=await store.get<Placement>('placement',attribution.repostOf)
  if(prior.kind!=='external'||prior.deliveryId||prior.href||attribution.href||!attribution.url||prior.url!==attribution.url||
   prior.cutId!==cut.id||prior.destination!==destination||prior.controller!==controller||JSON.stringify(campaign({...prior}))!==JSON.stringify(tags))
   throw new Refusal('Use repostOf for the same outside copy without a counted link. Match its cut, url, destination, controller and campaign')
  if(!(await linkState(store,prior.id)).removed)throw new Refusal('The earlier copy has no confirmed removal',409)
 }
 const download=kind==='download'&&input.key!==undefined?{actor:store.actor,key:field(input,'key',100)}:undefined
 const {id,record}=await preparePlacement(cut,attribution,kind,destination,controller,download)
 // A copy recorded before it had an address keeps its first ID, so the same copy with its address is that record.
 const statement=kind==='external'
  ?store.db.prepare("SELECT id FROM studio_records WHERE kind='placement' AND (id=? OR json(body)=json(?)) ORDER BY created_at,rowid LIMIT 1").bind(id,JSON.stringify(record))
  :store.db.prepare("SELECT id FROM studio_records WHERE kind='placement' AND id=?").bind(id)
 async function existing(saved=id){
  const p=await store.get<Placement>('placement',saved)
  if(kind==='download'){
   if(p.kind!==kind||p.actor!==store.actor||p.cutId!==cut.id||p.destination!==destination||p.controller!==controller||
    JSON.stringify(campaign({...p}))!==JSON.stringify(tags))
    throw new Refusal('This download was recorded with different details. Check Where it went before starting another download.',409)
   const stop=await store.db.prepare(`SELECT kind FROM studio_records WHERE kind IN ('removal-request','removal')
    AND json_extract(body,'$.placementId')=? ORDER BY kind='removal' DESC LIMIT 1`).bind(p.id).first<{kind:string}>()
   if(stop){
    const state=stop.kind==='removal'?'confirmed':'requested and still unconfirmed'
    throw new Refusal('Removal of placement '+p.id+' was '+state+'. Check Where it went before issuing another file.',409)
   }
   if(p.filename!==record.filename||p.digest!==cut.digest)
    throw new Refusal('Could not verify the original filename and digest. Check Where it went and the file with its custodian.',409)
  }
  if(kind!=='managed')return p
  const state=await linkState(store,id)
  if(state.removed)throw new Refusal('Managed link permanently removed',410)
  if(state.latest&&state.latest.cutId!==p.cutId)throw new LinkConflict(state.revision)
  return {...p,revision:state.revision,url:'/share/'+id,...visitLink(p)}
 }
 const known=await statement.first<{id:string}>()
 if(known)return existing(known.id)
 try{
  const saved=await store.save('placement',record,cut.use.assetIds,undefined,id)
  if(kind==='managed'||saved.href)await recordOrigin(store,id,1,'publish',saved.createdAt)
  return kind==='managed'?{...saved,revision:1,url:'/share/'+id,...visitLink(saved)}:saved
 }catch(error){
  const made=await statement.first<{id:string}>()
  if(made)return existing(made.id)
  throw error
 }
}
async function outsideCopy(store:Store,input:Input){
 const p=await store.get<Placement>('placement',field(input,'placementId'))
 if(p.kind==='managed'||p.deliveryId)throw new Refusal('Check the managed or provider receipt instead')
 await copied(store,p.cutId)
 return p
}
/** Give a copy recorded before it went out the address it now has. */
export async function locateCopy(store:Store,input:Input){
 const p=await outsideCopy(store,input),url=publicLink(input,'url')
 await store.commit([store.db.prepare(`UPDATE studio_records SET body=json_set(body,'$.url',?)
  WHERE id=? AND kind='placement' AND json_extract(body,'$.url') IS NULL`).bind(url,p.id)])
 const saved=await store.get<Placement>('placement',p.id)
 if(saved.url!==url)throw new Refusal('Placement '+p.id+' already has the address '+saved.url+'. It cannot be changed. Check with the custodian. Record a second copy only if one exists.',409)
 return p.id
}
/** Check a reading before anything is saved, so a refused call records nothing. */
export function readResult(result:unknown):Omit<PlacementResult,'placementId'>{
 if(!result||typeof result!=='object'||Array.isArray(result))throw new Refusal('Check result')
 const reading=result as Input,observed=field(reading,'observedAt'),counts=reading.counts
 if(!/(Z|[+-]\d\d:\d\d)$/.test(observed)||!Number.isFinite(Date.parse(observed)))throw new Refusal('Check result.observedAt. Use an ISO date with time zone, such as 2026-12-01T09:00:00Z')
 if(Date.parse(observed)>Date.now()+300000)throw new Refusal('Check result.observedAt. It is later than now')
 const entries=counts&&typeof counts==='object'&&!Array.isArray(counts)?Object.entries(counts):[]
 if(!entries.length||entries.length>20||entries.some(([name,value])=>!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name)||value!==null&&(typeof value!=='number'||!Number.isFinite(value)||value<0)))
  throw new Refusal('Check result.counts. Give 1 to 20 names, each with the number reported or null when it is not known')
 return {source:field(reading,'source'),observedAt:new Date(observed).toISOString(),
  counts:Object.fromEntries(entries.sort(([a],[b])=>a<b?-1:1)) as PlacementResult['counts']}
}
export async function recordResult(store:Store,placementId:string,reading:Omit<PlacementResult,'placementId'>){
 const p=await outsideCopy(store,{placementId}),record:PlacementResult={placementId:p.id,...reading}
 // The same reading sent twice is one record.
 const id=(await hash(new TextEncoder().encode(JSON.stringify(record)))).slice(0,40)
 const statement=store.db.prepare("SELECT id FROM studio_records WHERE kind='placement-result' AND id=?").bind(id)
 if(await statement.first())return
 try{await store.save('placement-result',record,p.use.assetIds,undefined,id)}
 catch(error){if(!await statement.first())throw error}
}
export async function trace(store:Store,assetId?:string,known?:Grant[]){
 const [grants,cuts,uses,removed,requests,changes,readings]=await Promise.all([known??permissions(store),store.all<Cut>('cut',assetId),store.all<Placement>('placement',assetId),
  store.all<{placementId:string;evidence:string}>('removal'),store.all<{placementId:string;request?:string;restoredFrom?:string}>('removal-request'),store.all<LinkChange>('managed-revision',assetId),
  store.all<PlacementResult>('placement-result',assetId)])
 const deliveryRows=await store.db.prepare('SELECT id,body FROM studio_delivery ORDER BY json_extract(body,\'$.preparedAt\') DESC,rowid DESC').all<{id:string;body:string}>()
 const deliveries=new Map(deliveryRows.results.map(r=>[r.id,JSON.parse(r.body) as DeliveryRecord]))
 const links=deliveryLinks(deliveries.values())
 const byId=new Map(cuts.map(c=>[c.id,c]))
 // Store.all is newest first. Keep the first removal even after repeated retirement.
 const removedAt=new Map(removed.map(r=>[r.placementId,r.createdAt]))
 const results=new Map<string,Row<PlacementResult>[]>()
 for(const reading of readings.sort((a,b)=>b.observedAt.localeCompare(a.observedAt)))results.set(reading.placementId,[...results.get(reading.placementId)??[],reading])
 // Use one instant for current status and every historical grant check in this read.
 const now=new Date().toISOString()
 const history=new Map<string,Row<LinkChange>[]>()
 for(const change of changes.sort((a,b)=>a.revision-b.revision)){
  const entries=history.get(change.placementId)??[]
  entries.push(change)
  history.set(change.placementId,entries)
 }
 return uses.map(original=>{
  const p=original.kind==='managed'?managedReceipt(original,history.get(original.id)??[],
   byId,grants,removedAt.get(original.id)??null,now):original
  const cut=byId.get(p.cutId)
  const check=cut&&availability(grants,cut,now)
  const evidence=removed.find(item=>item.placementId===p.id)
  const request=requests.find(item=>item.placementId===p.id)
  const delivery=p.deliveryId?deliveries.get(p.deliveryId):undefined
  // A custodian copy has only a logged request until their confirmation is reconciled.
  const custodian=p.kind!=='managed'&&!delivery?(evidence?'custodian_confirmed':request?'requested':undefined):undefined
  const removal=delivery?.removal?.status??custodian
  const confirmed=removal==='provider_confirmed'||removal==='custodian_confirmed'
  const status=evidence||confirmed?'removed'
   :custodian==='requested'||check?.allowed&&delivery?.removal?'removal requested'
   :check?.allowed?(p.kind==='managed'?'available':delivery?.handoff.status??(p.kind==='external'&&!p.url?'recorded':'delivered'))
   :p.kind==='managed'?'blocked':'removal required'
  const handoff=delivery?.handoff
  const url=p.kind==='managed'?'/share/'+p.id:handoff?.status==='placed'?handoff.receipt?.placement?.url:p.url
  return {...p,status,removal,receipt:handoff?.receipt,evidence:evidence?.evidence??delivery?.removal?.receipt?.receiptId,
   ...(delivery&&{...links(delivery),issue:delivery.issue,removalReceipt:delivery.removal?.receipt}),
   ...(request&&{request:{text:request.request,at:request.createdAt,restoredFrom:request.restoredFrom}}),
   ...(results.has(p.id)&&{results:results.get(p.id)!.map(({source,observedAt,counts,createdAt})=>({source,observedAt,counts,recordedAt:createdAt}))}),reasons:check?.reasons??[],url:url??null,...visitLink(p),
   ...(delivery?.manifest.campaignId&&{campaignId:delivery.manifest.campaignId}),
   ...(delivery?.manifest.utm&&{utm:delivery.manifest.utm}),
   ...(delivery?.manifest.cta&&{ctaUrl:delivery.manifest.cta.url})}
 })
}
/** Send a visitor on to where this placement leads and count the visit. It closes with the placement's permission. */
export async function follow(store:Store,id:string,who:Viewer,request:Request){
 const p=await store.get<Placement>('placement',id)
 if(!p.href)throw new Refusal('Unavailable',410)
 const state=await linkState(store,id)
 if(state.removed)throw new Refusal('Unavailable',410)
 const cut=await current(store,state.latest?.cutId??p.cutId)
 // An outside copy is published by whoever runs that place, so only a managed link answers for its viewer here.
 if(p.kind==='managed')requireViewer(cut.use,who)
 if(request.method==='GET'&&!who.editor)await recordVisit(store,id,state.revision)
 return new Response(null,{status:302,headers:{location:p.href,'cache-control':'private, no-store, max-age=0','cdn-cache-control':'no-store',
  'referrer-policy':'no-referrer','x-content-type-options':'nosniff'}})
}
export async function share(store:Store,id:string,who:Viewer,request?:Request){
 const p=await store.get<Placement>('placement',id)
 if(p.kind!=='managed')throw new Refusal('Unavailable',410)
 let state=await linkState(store,id)
 // Re-read once if a publication overtook the byte and rights checks.
 for(let attempt=0;attempt<2;attempt++){
  if(state.removed)throw new Refusal('Unavailable',410)
  const release=state.latest??p
  requireViewer(release.use,who)
  const etag='"'+release.digest+'"'
  const match=request?.headers.get('If-None-Match')?.split(',').some(tag=>tag.trim()==='*'||tag.trim().replace(/^W\//,'')===etag)
  // An answer without the file needs the permission, not the file.
  const bytes=match||request?.method==='HEAD'?null:await store.bytes(release.cutId,release.digest)
  const cut=await current(store,release.cutId)
  requireViewer(cut.use,who)
  const checked=await linkState(store,id)
  if(checked.removed)throw new Refusal('Unavailable',410)
  if(checked.revision!==state.revision){state=checked;continue}
  // A picture anyone may open can stand in the company's own page. One for signed-in editors stays here.
  const anyone=cut.use.audience.toLowerCase()==='public'
  const response=new Response(bytes,{status:match?304:200,headers:{
   etag,'content-type':cut.mime??'image/png','cache-control':'private, no-store, max-age=0','cdn-cache-control':'no-store',
   'cross-origin-resource-policy':anyone?'cross-origin':'same-origin','content-security-policy':"frame-ancestors 'self'; default-src 'none'; media-src data:; style-src 'unsafe-inline'; sandbox",
   'x-content-type-options':'nosniff','referrer-policy':'no-referrer'
  }})
  if(request?.method==='GET'&&!who.editor)await recordOrigin(store,id,checked.revision,match?304:200)
  return response
 }
 return new Response(null,{status:503,headers:{'cache-control':'no-store','retry-after':'1'}})
}
