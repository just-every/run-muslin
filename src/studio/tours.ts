import { type Tour,walkthrough } from './walkthrough/index.ts'
import { requireManagedScope,requireViewer,type Viewer } from './viewer.ts'
import { campaign } from './campaign.ts'
import { recordOrigin } from './origin.ts'
import { permissions,requireUse } from './permissions.ts'
import { current,preparePlacement,requireDestination,share,trace } from './cuts.ts'
import { type Input,Store,Refusal,field } from './store.ts'

interface Sequence {title:string;cta:string;href:string;frameOrigins:string[];cuts:string[]}
interface Release extends Sequence {parts:string[];sequenceId:string;destination:string;controller:string}
// Bound concurrent D1 reads independently of the number of steps.
async function frames(store:Store,ids:string[]){
 const unique=[...new Set(ids)]
 const checked=new Map<string,Awaited<ReturnType<typeof current>>>()
 for(let i=0;i<unique.length;i+=8){
  const batch=await Promise.all(unique.slice(i,i+8).map(id=>current(store,id)))
  for(const cut of batch)checked.set(cut.id,cut)
 }
 return ids.map(id=>checked.get(id)!)
}
export async function saveSequence(store:Store,input:Input){
 if(!Array.isArray(input.cuts)||!input.cuts.length)throw new Refusal('Select at least one cut')
 const cuts=await frames(store,input.cuts.map(id=>field({id},'id')))
 if(cuts.some(c=>c.mime&&!c.mime.startsWith('image/')))throw new Refusal('Select still frames for walkthrough steps')
 if(!cuts.every(c=>JSON.stringify({...c.use,assetIds:[],revision:''})===JSON.stringify({...cuts[0].use,assetIds:[],revision:''})))throw new Refusal('Choose cuts covered for the same use')
 const sequence:Sequence={title:field(input,'title'),cta:field(input,'cta'),href:field(input,'href'),cuts:cuts.map(c=>c.id),
  frameOrigins:Array.isArray(input.frameOrigins)?input.frameOrigins.map(origin=>field({origin},'origin')):[]}
 return store.save('sequence',sequence,cuts.flatMap(c=>c.use.assetIds))
}
function content(id:string,tour:Sequence,cuts:Awaited<ReturnType<typeof current>>[]):Tour{
 return {...tour,steps:cuts.map((c,i)=>({media:'/share/'+id+'/media/'+i,caption:[c.hook,c.disclosure].filter(Boolean).join(' · '),alt:c.alt}))}
}
// A page has no placement of its own. Only the published record fixes which
// picture links belong together and in what order, even for repeated cuts.
export async function studioTours(store:Store){
 return (await store.all<Release>('tour')).map(({id,sequenceId,title,cta,href,frameOrigins,parts,cuts,destination,controller,actor,createdAt})=>({
  sequenceId,url:'/share/'+id.slice(5),title,cta,href,frameOrigins,parts,cuts,destination,controller,actor,createdAt
 }))
}
export async function publishedTours(store:Store,sequenceId:string){
 return (await studioTours(store)).filter(r=>r.sequenceId===sequenceId)
  .map(({url,parts,destination,controller,actor,createdAt})=>({
   sequenceId,url,parts,destination,controller,actor,createdAt
  }))
}

// Participant decisions are appended outside studio_records. Detect changes
// for these requests between evaluating permission and committing the batch.
const proofRevision=`WITH requests AS (
 SELECT c.request_id FROM studio_ingredients i JOIN studio_custody_assets c USING(asset_id)
 WHERE i.record_id=?
), answers AS (SELECT id FROM proof_answers WHERE request_id IN requests)
SELECT (SELECT count(*) FROM answers)
 + (SELECT count(*) FROM proof_withdrawals WHERE answer_id IN answers)
 + (SELECT count(*) FROM proof_grants WHERE request_id IN requests) AS revision`

export async function publishSequence(store:Store,input:Input,origin:string,publisher:string|string[]){
 const tour=await store.get<Sequence>('sequence',field(input,'sequenceId'))
 const destination=field(input,'destination'),controller=field(input,'controller')
 const cuts=await frames(store,tour.cuts)
 for(const cut of cuts)requireManagedScope(cut.use,publisher,origin)
 const tags=campaign(input)
 const matches=(await publishedTours(store,tour.id)).filter(r=>r.destination===destination&&r.controller===controller)
 const revision=cuts.some(c=>'custody' in c)
  ?await store.db.prepare(proofRevision).bind(tour.id).first<number>('revision'):null
 const grants=await permissions(store)
 const active=cuts.flatMap(cut=>{
  const bound=grants.filter(g=>cut.grantIds.includes(g.id))
  requireDestination(bound,destination)
  return requireUse(bound,cut.use).grantIds
 })
 if(matches.length){
  // A previous call may have committed before the agent received its answer.
  const [release]=matches
  const records=new Map((await trace(store)).map(p=>[p.id,p]))
  const complete=release.parts.length===cuts.length&&new Set(release.parts).size===cuts.length
  if(matches.length!==1||!complete||cuts.some((cut,i)=>{
   const p=records.get(release.parts[i])
   return !p||p.kind!=='managed'||p.status!=='available'||p.cutId!==cut.id||p.digest!==cut.digest||
    JSON.stringify(p.grantIds)!==JSON.stringify(cut.grantIds)||p.controller!==controller||
    p.campaignId!==tags.campaignId||JSON.stringify(p.utm)!==JSON.stringify(tags.utm)
  }))throw new Refusal('Check the existing walkthrough and each placement with placement.find before continuing',409)
  return {sequenceId:tour.id,url:release.url,parts:release.parts,created:false}
 }

 const id=crypto.randomUUID()
 const valid=walkthrough(new Request(origin+'/share/'+id,{method:'HEAD'}),content(id,tour,cuts))
 if(!valid.ok)throw new Refusal('Check the CTA and permitted embed origins')
 const steps=await Promise.all(cuts.map((cut,i)=>{
  const label=field({destination:destination+' · '+id+' · '+(i+1)},'destination')
  return preparePlacement(cut,tags,'managed',label,controller)
 }))
 const parts=steps.map(step=>step.id)
 const release:Release={sequenceId:tour.id,destination,controller,title:tour.title,cta:tour.cta,href:tour.href,
  frameOrigins:tour.frameOrigins,cuts:tour.cuts,parts}
 await commitTour(store,'tour_'+id,release,steps,active,revision)
 return {sequenceId:tour.id,url:'/share/'+id,parts,created:true}
}

async function commitTour(store:Store,releaseId:string,release:Release,
 steps:Awaited<ReturnType<typeof preparePlacement>>[],active:string[],revision:number|null){
 const {sequenceId,destination,controller}=release
 const at=new Date().toISOString()
 // One transaction owns the release and all its links. A competing publication
 // or withdrawal leaves no steps, ingredient references or outbox events behind.
 const insert=store.db.prepare(`INSERT INTO studio_records(id,kind,actor,created_at,body)
  SELECT ?,'tour',?,?,? FROM studio_records WHERE kind='sequence' AND id=?
   AND (? IS NULL OR (${proofRevision})=?)
   AND NOT EXISTS (SELECT 1 FROM studio_records WHERE kind='tour' AND json_extract(body,'$.sequenceId')=?
    AND json_extract(body,'$.destination')=? AND json_extract(body,'$.controller')=?)
   AND NOT EXISTS (SELECT 1 FROM studio_records WHERE kind='withdrawal' AND json_extract(body,'$.channel') IN ('*',?)
    AND json_extract(body,'$.grantId') IN (SELECT value FROM json_each(?)))`)
  .bind(releaseId,store.actor,at,JSON.stringify(release),sequenceId,revision,sequenceId,revision,sequenceId,destination,controller,
   steps[0].record.channel,JSON.stringify([...new Set(active)]))
 // The custody trigger also indexes each participant asset by proof request.
 // Copying both references must preserve that index exactly once.
 const ingredients=(target:string,source:string)=>store.db.prepare(`INSERT INTO studio_ingredients(record_id,asset_id)
  SELECT ?,asset_id FROM studio_ingredients WHERE record_id=? AND EXISTS(SELECT 1 FROM studio_records WHERE id=?)
  ON CONFLICT(record_id,asset_id) DO NOTHING`)
  .bind(target,source,releaseId)
 const commands=[insert,ingredients(releaseId,sequenceId)]
 for(const step of steps){
  commands.push(store.db.prepare(`INSERT INTO studio_records(id,kind,actor,created_at,body)
   SELECT ?,'placement',actor,created_at,? FROM studio_records WHERE id=?`).bind(step.id,JSON.stringify(step.record),releaseId))
  const event=store.transition?.('placement',step.id,step.record,at,true)
  if(event)commands.push(event)
  commands.push(ingredients(step.id,step.record.cutId))
 }
 const [written]=await store.commit(commands)
 if(!written.meta.changes)throw new Refusal('Walkthrough or rights changed. Check placement.find before retrying.',409)
 for(const part of release.parts)await recordOrigin(store,part,1,'publish',at)
}
export async function tourResponse(store:Store,request:Request,id:string,who:Viewer,index?:string){
 const tour=await store.get<Release>('tour','tour_'+id)
 // Checking every step reads every original. Not for a step that does not exist.
 if(index!==undefined&&!tour.parts[Number(index)])throw new Refusal('Unknown step',404)
 const cuts=await frames(store,tour.cuts)
 for(const cut of cuts)requireViewer(cut.use,who)
 const removed=await store.all<{placementId:string}>('removal')
 if(removed.some(r=>tour.parts.includes(r.placementId)))throw new Refusal('Walkthrough removed',410)
 if(index!==undefined)return share(store,tour.parts[Number(index)],who)
 return walkthrough(request,content(id,tour,cuts))
}
