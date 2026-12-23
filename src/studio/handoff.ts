import {DeliveryError,DeliveryService,type DeliveryRecord,type DeliveryPersistence,type HttpDestination,type DeliverySource} from './delivery/index.ts'
import {predecessorOf,supersededBy} from './delivery/replacement.ts'
import {missingPair} from './refused-copy.ts'
import {Store,field,hash,Refusal,type Input} from './store.ts'
import {active,paused} from './admission.ts'
import {current,trace,type Cut,type Placement} from './cuts.ts'
import {permissions} from './permissions.ts'
import {campaign,publicLink} from './campaign.ts'
import {getCardLayout,type CardFormat} from './creative/index.ts'
import type {Bindings} from '../auth.server.ts'

async function readDelivery(store:Store,id:string){
 const row=await store.db.prepare('SELECT body FROM studio_delivery WHERE id=?').bind(id).first<{body:string}>()
 return row?JSON.parse(row.body) as DeliveryRecord:null
}

// The predecessor lock serializes proposals and removal. A standalone takedown
// must not accidentally retire either side of an unresolved switch.
async function checkReplacement(store:Store,record:DeliveryRecord,preparing:boolean){
 const predecessor=record.manifest.predecessor?.deliveryId
 const id=preparing?predecessor:record.manifest.deliveryId
 if(!id)return
 if(!preparing&&predecessor){
  const old=await readDelivery(store,predecessor)
  if(old?.removal?.replacement?.deliveryId===id&&!supersededBy(old))throw new DeliveryError('retirement_pending')
 }
 const open=await store.db.prepare(`SELECT 1 FROM studio_delivery WHERE json_extract(body,'$.manifest.predecessor.deliveryId')=?
  AND coalesce(json_extract(body,'$.removal.status'),'') NOT IN ('closed_locally','provider_confirmed','custodian_confirmed') LIMIT 1`).bind(id).first()
 if(open)throw new DeliveryError('replacement_pending')
}

function persistence(store:Store):DeliveryPersistence{
 const db=store.db
 return {
  async withDelivery(id,work){
   const holder=crypto.randomUUID(),now=Date.now()
   const lock=await db.prepare(`INSERT INTO studio_locks VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET holder=excluded.holder,until_at=excluded.until_at WHERE until_at<? RETURNING id`).bind(id,holder,now+120000,now).first()
   if(!lock)throw new DeliveryError('in_flight')
   try{
    return await work({
     load:()=>readDelivery(store,id),
     async save(record,event){
      if(event.action==='prepare'||event.action==='remove'&&record.removal?.reason==='requested'&&
       record.removal.status==='pending'&&!record.removal.replacement)await checkReplacement(store,record,event.action==='prepare')
      const cut=await store.get<Cut>('cut',record.manifest.revisionId)
      const commands=[
       db.prepare(`INSERT INTO studio_delivery SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM studio_locks WHERE id=? AND holder=? AND until_at>?)
        ON CONFLICT(id) DO UPDATE SET body=excluded.body`).bind(id,JSON.stringify(record),cut.id,id,holder,Date.now()),
       db.prepare('INSERT INTO studio_delivery_events VALUES((SELECT id FROM studio_locks WHERE id=? AND holder=? AND until_at>?),?)').bind(id,holder,Date.now(),JSON.stringify(event))
      ]
      if(record.handoff.status!=='prepared'&&record.destination){
       const p:Placement={deliveryId:id,cutId:cut.id,kind:'external',channel:cut.use.channel,use:cut.use,grantIds:cut.grantIds,digest:cut.digest,
        destination:record.destination.id,controller:record.destination.controllerId}
       const placementId='delivery_'+id
       commands.push(db.prepare("INSERT OR IGNORE INTO studio_records VALUES(?,'placement',?,?,?)").bind(placementId,store.actor,new Date().toISOString(),JSON.stringify(p)))
       for(const asset of cut.use.assetIds)commands.push(db.prepare('INSERT OR IGNORE INTO studio_ingredients VALUES(?,?)').bind(placementId,asset))
      }
      await db.batch(commands)
     }
    })
   }finally{await db.prepare('DELETE FROM studio_locks WHERE id=? AND holder=?').bind(id,holder).run()}
  },
  async readFile(id,name){
   if(name!==id+'.png')return null
   const cut=await current(store,id)
   return new Uint8Array(await store.bytes(id,cut.digest))
  }
 }
}
// Record a known loss of rights without assuming a transport identity or
// treating Pause as loss of rights. A sent copy waits for the authorized agent
// to remove it by delivery ID with provider readback. A queued packet that never
// left closes here, so a later send cannot release it; a downloaded packet stays
// an unconfirmed outside copy.
export async function containWithdrawn(store:Store){
 const sent=(await trace(store)).filter(p=>p.deliveryId&&p.status==='removal required'&&!p.removal).map(p=>p.deliveryId!)
 const prepared=await store.db.prepare(`SELECT id FROM studio_delivery
  WHERE json_extract(body,'$.handoff.status')='prepared' AND json_extract(body,'$.removal') IS NULL ORDER BY id`).all<{id:string}>()
 const queued:{deliveryId:string;cutId:string;destination:string;status:string}[]=[]
 for(const id of [...sent,...prepared.results.map(row=>row.id)]){
  await persistence(store).withDelivery(id,async ledger=>{
   const record=await ledger.load()
   if(!record||record.removal)return
   try{await current(store,record.manifest.revisionId);return}
   catch(error){if(!(error instanceof Refusal)||error.status!==410)throw error}
   const status=record.handoff.status!=='prepared'?'pending':record.exportedAt===null?'closed_locally':'unconfirmed_copy'
   const removal={reason:'authority_changed',status,receipt:null} as const
   await ledger.save({...record,removal,issue:'rights'},{action:'remove',actorId:store.actor,at:Date.now(),issue:'rights',handoff:record.handoff,removal})
   if(status!=='pending')queued.push({deliveryId:id,cutId:record.manifest.revisionId,destination:record.manifest.destination.id,status})
  }).catch(error=>{
   // Whoever holds this delivery checks the permission again before and after it sends. The scheduled job closes the rest.
   if(!(error instanceof DeliveryError)||error.code!=='in_flight')throw error
  })
 }
 return queued
}

const origins:Record<string,DeliverySource['kind']>={product:'product_capture',company:'company_media',customer:'customer_evidence',generated:'generated','third-party':'third_party'}
type DeliveryBindings=Bindings&{MUSLIN_DELIVERY?:string}
export async function handoff(store:Store,env:DeliveryBindings,action:string,input:Input){
 const destinations:(HttpDestination & {permissionOrigin?:string})[]=env.MUSLIN_DELIVERY?JSON.parse(env.MUSLIN_DELIVERY):[]
 if(!destinations.every(d=>d.mode==='provider'))throw new Refusal('Invalid destination configuration')
 const service=new DeliveryService({
  actorId:store.actor,persistence:persistence(store),destinations,allowedOrigins:destinations.map(d=>new URL(d.baseUrl).origin),
  authority:{
   async access(){await active(store);return true},
   async control(){return await paused(store)?{allowed:false,reason:'paused'}:{allowed:true}},
   async content({manifest,action,recipientId}){
    if(action!=='verify_live'&&await paused(store))return {allowed:false,reason:'paused'}
    let cut
    try{cut=await current(store,manifest.revisionId)}catch{return {allowed:false,reason:'rights'}}
    const grants=(await permissions(store)).filter(g=>cut.grantIds.includes(g.id))
    if(!grants.length||!grants.every(g=>g.handoffs?.includes(manifest.destination.id+'/'+recipientId)))return {allowed:false,reason:'rights'}
    const ends=grants.flatMap(g=>g.endsAt?[Date.parse(g.endsAt)]:[])
    return {allowed:true,permission:{version:await hash(new TextEncoder().encode(JSON.stringify(grants.map(g=>g.id).sort()))),
     validUntil:ends.length?Math.min(...ends):null,bindings:grants.map(g=>({assetId:g.assetId,assetRevision:cut.sourceDigest,grantId:g.id,grantRevision:g.id}))}}
   }
  }
 })
 if(action==='delivery.prepare'){
  const cut=await current(store,field(input,'cutId'))
  if(cut.manifest||cut.mime?.startsWith('text/html'))throw new Refusal('Use the rendered timeline bundle and record its external delivery')
  const id=input.deliveryId===undefined?crypto.randomUUID():field(input,'deliveryId')
  const {width,height}=getCardLayout(cut.format as CardFormat)
  const grants=(await permissions(store)).filter(g=>cut.grantIds.includes(g.id))
  const bytes=await store.bytes(cut.id,cut.digest)
  const destination=field(input,'destination')
  const previous=input.predecessorDeliveryId===undefined?undefined:await readDelivery(store,field(input,'predecessorDeliveryId'))
  const predecessor=previous===undefined?undefined:predecessorOf(previous)
  if(id===predecessor?.deliveryId)throw new DeliveryError('conflict')
  if(predecessor&&(input.provider!==true||cut.id===predecessor.revisionId))
   throw new DeliveryError('predecessor_mismatch')
  const controller=input.provider?destinations.find(item=>item.id===destination):undefined
  const permissionOrigin=controller?.permissionOrigin??env.AUTH_ORIGIN
  if(new URL(permissionOrigin).origin!==permissionOrigin)throw new Refusal('Invalid permission origin')
  const attribution={campaignId:previous?.manifest.campaignId,utm:previous?.manifest.utm,ctaUrl:previous?.manifest.cta?.url,...input}
  return service.prepare({recipientId:field(input,'recipientId'),manifest:{
   deliveryId:id,revisionId:cut.id,predecessor,destination:{kind:input.provider?'http':'files',id:destination},use:cut.use,
   ...campaign(attribution),
   files:[{type:'image/png',name:cut.id+'.png',width,height,alt:cut.alt,bytes:bytes.byteLength,sha256:cut.digest}],
   sources:[{kind:origins[cut.origin],reference:cut.use.assetIds[0],revision:cut.sourceDigest}],
   cta:{text:cut.cta,url:publicLink(attribution,'ctaUrl')},disclosures:cut.disclosure?[cut.disclosure]:[],
   grant:{reference:cut.grantIds[0],statusUrl:permissionOrigin+'/permission/'+id,terms:grants.map(g=>g.terms)}
  }}).catch(async error=>{
   if(!(error instanceof DeliveryError)||error.code!=='rights')throw error
   const missing=await missingPair(store,cut,destination+'/'+field(input,'recipientId'))
   throw missing?new DeliveryError('rights',missing.reason,missing.field):error
  })
 }
 const id=field(input,'deliveryId')
 if(input.placementId!==undefined&&input.placementId!=='delivery_'+id)throw new Refusal('Check the placement ID against the delivery ID')
 let record:DeliveryRecord
 if(action==='placement.remove')record=await service.remove(id,input.replacementDeliveryId===undefined?undefined:field(input,'replacementDeliveryId'))
 else if(action==='placement.reconcile')record=await service.reconcile(id)
 else if(action==='delivery.send')record=await service.send(id)
 else throw new Refusal('Unknown handoff operation')
 return {...record,supersededBy:supersededBy(record)}
}
