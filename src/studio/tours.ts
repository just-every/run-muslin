import { type Tour,walkthrough } from './walkthrough/index.ts'
import { requireManagedScope,requireViewer,type Viewer } from './viewer.ts'
import { current,place,share } from './cuts.ts'
import { type Input,Store,Refusal,field } from './store.ts'

interface Sequence {title:string;cta:string;href:string;frameOrigins:string[];cuts:string[]}
interface Release extends Sequence {parts:string[];sequenceId:string;destination:string;controller:string}
export async function saveSequence(store:Store,input:Input){
 if(!Array.isArray(input.cuts)||!input.cuts.length||input.cuts.length>20)throw new Refusal('Select between one and twenty cuts')
 const cuts=await Promise.all(input.cuts.map(id=>current(store,field({id},'id'))))
 if(cuts.some(c=>c.mime&&!c.mime.startsWith('image/')))throw new Refusal('Select still frames for walkthrough steps')
 if(!cuts.every(c=>JSON.stringify({...c.use,assetIds:[],revision:''})===JSON.stringify({...cuts[0].use,assetIds:[],revision:''})))throw new Refusal('Choose cuts covered for the same use')
 const sequence:Sequence={title:field(input,'title'),cta:field(input,'cta'),href:field(input,'href'),cuts:cuts.map(c=>c.id),
  frameOrigins:Array.isArray(input.frameOrigins)?input.frameOrigins.map(origin=>field({origin},'origin')):[]}
 return store.save('sequence',sequence,cuts.flatMap(c=>c.use.assetIds))
}
function content(id:string,tour:Sequence,cuts:Awaited<ReturnType<typeof current>>[]):Tour{
 return {...tour,steps:cuts.map((c,i)=>({media:'/share/'+id+'/media/'+i,caption:[c.hook,c.disclosure].filter(Boolean).join(' · '),alt:c.alt}))}
}
export async function publishSequence(store:Store,input:Input,origin:string,publisher:string){
 const tour=await store.get<Sequence>('sequence',field(input,'sequenceId'))
 const cuts=await Promise.all(tour.cuts.map(id=>current(store,id)))
 for(const cut of cuts)requireManagedScope(cut.use,publisher,origin)
 const id=crypto.randomUUID()
 const previous=await store.all<Release & {sequenceId:string}>('tour')
 const existing=previous.find(r=>r.sequenceId===tour.id&&r.destination===input.destination&&r.controller===input.controller)
 if(existing)return {url:'/share/'+existing.id.slice(5),parts:existing.parts}
 const valid=walkthrough(new Request(origin+'/share/'+id,{method:'HEAD'}),content(id,tour,cuts))
 if(!valid.ok)throw new Refusal('Check the CTA and permitted embed origins')
 const parts=[]
 for(const [i,cut] of cuts.entries()){
  const record=await place(store,{...input,destination:field(input,'destination')+' · '+id+' · '+(i+1),cutId:cut.id},'managed',field(input,'destination'))
  parts.push(record.id)
 }
 const releaseId='tour_'+id
 if(!(await store.db.prepare('SELECT id FROM studio_records WHERE id=?').bind(releaseId).first())){
  const release:Release={sequenceId:tour.id,destination:field(input,'destination'),controller:field(input,'controller'),title:tour.title,cta:tour.cta,href:tour.href,frameOrigins:tour.frameOrigins,cuts:tour.cuts,parts}
  await store.save('tour',release,cuts.flatMap(c=>c.use.assetIds),undefined,releaseId)
 }
 return {url:'/share/'+id,parts}
}
export async function tourResponse(store:Store,request:Request,id:string,who:Viewer,index?:string){
 const tour=await store.get<Release>('tour','tour_'+id)
 const cuts=await Promise.all(tour.cuts.map(c=>current(store,c)))
 for(const cut of cuts)requireViewer(cut.use,who)
 const removed=await store.all<{placementId:string}>('removal')
 if(removed.some(r=>tour.parts.includes(r.placementId)))throw new Refusal('Walkthrough removed',410)
 if(index!==undefined){
  const part=tour.parts[Number(index)]
  if(!part)throw new Refusal('Unknown step',404)
  return share(store,part,who)
 }
 return walkthrough(request,content(id,tour,cuts))
}
