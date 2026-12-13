import {edit,attachRender} from './films.ts'
import {ingest,search,read,erase} from './library/index.ts'
import {Store,field,Refusal,type Input} from './store.ts'
import {recordGrant,restrict,permissions,decision,useFor} from './permissions.ts'
import {saveBrief,makeCut,place,trace,current,availability,type Cut,type Brief,type Placement} from './cuts.ts'

async function view(store:Store){
 const [assets,briefs,cuts,grants,placements]=await Promise.all([
  search(store.db),store.all<Brief>('brief'),store.all<Cut>('cut'),permissions(store),trace(store)
 ])
 const requests=await store.db.prepare(`SELECT id,json_extract(specification,'$.participant.name') AS name,
  (SELECT outcome FROM proof_answers a WHERE a.request_id=r.id AND review_id IS NULL) AS outcome
  FROM proof_requests r WHERE owner=? ORDER BY created_at DESC`).bind(store.actor).all()
 return {requests:requests.results,assets,briefs,grants,placements,cuts:cuts.map(c=>({...c,...availability(grants,c)}))}
}

export async function run(store:Store,action:string,input:Input){
 switch(action){
  case 'studio': return view(store)
  case 'brand.get': return store.all<Brief>('brief')
  case 'brief.save': return saveBrief(store,input)
  case 'asset.search': return search(store.db)
  case 'asset.ingest': return ingest(store.db,store.actor,input)
  case 'rights.record_evidence': {
   const {asset}=await read(store.db,field(input,'assetId'))
   if(asset.origin==='unverified')throw new Refusal('Verify source identity first')
   return recordGrant(store,input)
  }
  case 'rights.check': {
   if(input.cutId)return availability(await permissions(store),await store.get<Cut>('cut',field(input,'cutId')))
   const id=field(input,'assetId')
   return decision(await permissions(store,id),useFor(input,[id],'prospective',['crop','text']))
  }
  case 'rights.record_withdrawal': {
   const event=await restrict(store,input)
   const grant=await store.get<{assetId:string}>('grant',event.grantId)
   const placements=await trace(store,grant.assetId)
   return {event,affected:placements.filter(p=>p.grantIds.includes(event.grantId)&&(event.channel==='*'||event.channel===p.channel)),placements}
  }
  case 'render.start':return input.editId?attachRender(store,input):makeCut(store,input)
  case 'variant.make':return makeCut(store,input)
  case 'project.edit':{
   if(input.timeline)return edit(store,input)
   const old=await store.get<Cut>('cut',field(input,'cutId'))
   return makeCut(store,{...old.use,briefId:old.briefId,assetId:old.use.assetIds[0],format:old.format,hook:old.hook,alt:old.alt,crop:old.crop,...input})
  }
  case 'placement.publish':return place(store,input,'managed')
  case 'placement.record':return place(store,input,'external')
  case 'placement.find':return trace(store,input.assetId?field(input,'assetId'):undefined)
  case 'placement.reconcile':{
   const p=await store.get<Placement>('placement',field(input,'placementId'))
   if(p.kind==='managed'||p.deliveryId)throw new Refusal('Check the managed or provider receipt instead')
   return store.save('removal',{placementId:p.id,evidence:field(input,'custodianReceipt',2000),controller:p.controller},p.use.assetIds)
  }
  case 'placement.remove': {
   const p=await store.get<Placement>('placement',field(input,'placementId'))
   if(p.kind!=='managed')throw new Refusal('Reconcile removal with '+p.controller+' at '+p.destination)
   return store.save('removal',{placementId:p.id,evidence:'Managed access disabled'},p.use.assetIds)
  }
  case 'proof.erase':{
   const id=field(input,'assetId')
   await read(store.db,id)
   if((await trace(store,id)).some(p=>p.kind!=='managed'&&p.status!=='removed'))throw new Refusal('Reconcile external copies before erasing placement details',409)
   await store.db.batch([
    store.db.prepare('INSERT OR IGNORE INTO studio_erased VALUES(?,?)').bind(id,new Date().toISOString()),
    store.db.prepare('DELETE FROM studio_records WHERE id IN (SELECT record_id FROM studio_ingredients WHERE asset_id=?)').bind(id)
   ])
   await erase(store.db,id)
   return {erased:true}
  }
  default:throw new Refusal('Unknown studio action',404)
 }
}
