import {cutTitle,link,copyLink} from './placements.js'
import {ask,button,call,el} from './forms.js'
import {box,go,status} from './controls.js'
import {when,where} from './dates.js'

export const canBeStep=c=>c.allowed&&!c.managedIssue&&(!c.mime||c.mime.startsWith('image/'))
// Match the use checked by walkthrough.edit. The original and revision may differ.
const useOf=c=>JSON.stringify({...c.use,assetIds:[],revision:''})
const byId=rows=>new Map(rows.map(row=>[row.id,row]))

// A cut can occur more than once. Check the ordered placements, never their
// display names or the order in which placement.find happens to return them.
function stepsOf(page,cuts,places){
 if(!page.cuts.length||page.cuts.length!==page.parts.length||new Set(page.parts).size!==page.parts.length)return
 const steps=page.cuts.map((id,i)=>({cut:cuts.get(id),place:places.get(page.parts[i]),number:i+1}))
 if(steps.some(({cut,place})=>!cut||place?.kind!=='managed'||place.controller!==page.controller||
  place.cutId!==cut.id||place.digest!==cut.digest||JSON.stringify(place.grantIds)!==JSON.stringify(cut.recordedGrants)))return
 return steps
}
const openStep=({cut,place})=>place.status==='available'&&canBeStep(cut)
function placementLink(label,cut,id){
 const link=go(label,'placements',{id:cut.use.assetIds[0]},cut)
 link.hash='placement-'+id
 return link
}

// An agent can have published the original with named embed sites or campaign
// tags. Show those settings before a correction and carry them over unchanged.
function settings({frameOrigins,campaignId,utm}){
 return [frameOrigins.length&&'Sites allowed to embed this page · '+frameOrigins.join(', '),
  campaignId&&'Campaign · '+campaignId,
  ...Object.entries(utm??{}).map(([name,value])=>name+'='+value)].filter(Boolean).join(' · ')
}

async function recover(target,selected){
 const check='Check Where it went before trying again. Sequence '+target.sequenceId
 let found
 try{found=await call('placement.find',{sequenceId:target.sequenceId})}
 catch(error){throw Error(error.message+' '+check)}
 const {tours,items}=found
 const matches=tours.filter(t=>t.sequenceId===target.sequenceId&&t.destination===target.destination&&t.controller===target.controller)
 if(!matches.length)return
 const steps=stepsOf({...matches[0],cuts:selected.map(c=>c.id)},byId(selected),byId(items))
 if(matches.length!==1||!steps?.every(step=>openStep(step)&&step.place.campaignId===target.campaignId&&
  JSON.stringify(step.place.utm)===JSON.stringify(target.utm)))throw Error('Could not confirm one active page and all its pictures. '+check)
 return matches[0]
}

export function tour(cut,{data,refresh},previous){
 const use=useOf(cut),choices=data.cuts.filter(c=>canBeStep(c)&&useOf(c)===use)
 const order=el('ol','','tour-choices'),sources=byId(data.assets)
 order.setAttribute('aria-label','Pictures for the walkthrough')
 for(const c of choices){
  const item=el('li',cutTitle(c,choices))
  item.append(el('small',sources.get(c.use.assetIds[0]).name+' · '+c.format))
  order.append(item)
 }
 const numbers=(previous?.cuts??[cut.id]).map(id=>choices.findIndex(c=>c.id===id)+1)
 const help=el('p',previous?'Change the step numbers for a new link. The earlier page stays at '+previous.url+'.':
  'Choose pictures from any original with the same use. A number can appear more than once.','sub')
 const kept=previous&&settings(previous),relative=previous?.href.startsWith('/')
 let saved
 ask(previous?'New walkthrough version':'Share a walkthrough',[
  ['','','',help],['','','',order],
  // The title goes public. The name a customer's card goes by here may not be the one they allowed.
  ['title','Title',previous?.title??(cut.custody?'':cut.hook)],['steps','Step numbers in order',numbers.join(', ')],
  ['cta','Call to action',previous?.cta??cut.cta],
  ['href',relative?'Button destination (site path or HTTPS address)':'HTTPS destination',previous?.href,relative?'text':'url'],
  ['destination','Placement',previous?.destination],['controller','Custodian',previous?.controller],
  ...(kept?[['','','',el('p','The new page keeps these settings. '+kept,'sub')]]:[])
 ],'Create link',async({steps,destination,controller,...words},current)=>{
  const selected=steps.split(',').map(n=>/^[1-9]\d*$/.test(n.trim())&&choices[Number(n)-1])
  if(!selected.every(Boolean))throw Error('Use the displayed step numbers, separated by commas.')
  const draft={...words,cuts:selected.map(c=>c.id),frameOrigins:previous?.frameOrigins}
  const content=JSON.stringify(draft)
  const retry=saved?.content===content
  if(!retry)saved={content,id:(await call('walkthrough.edit',draft)).id}
  if(!current())return
  const target={sequenceId:saved.id,destination:destination.trim(),controller:controller.trim(),
   campaignId:previous?.campaignId,utm:previous?.utm}
  // A lost reply can follow a committed release. If the lookup was also
  // interrupted, read it again before issuing any further publication.
  let release=retry&&await recover(target,selected),recovered=!!release
  if(!current())return
  if(!release){
   try{release=await call('placement.publish',target)}
   catch(error){
    release=await recover(target,selected)
    if(!release)throw Error(error.message+' No matching page found. Sequence '+saved.id)
    recovered=true
   }
  }
  if(!current())return
  await refresh(selected[0].use.assetIds[0],selected[0].id,'placements')
  return (recovered?'Found the saved walkthrough after an interrupted reply.\n':'')+
   new URL(release.url,location.origin).href+'\n\nSequence '+saved.id+'\nCheck the page and its pictures in Where it went.'
 })
}

// A filtered view may show just one picture. The page still depends on *all*
// its placements, including those made from other originals.
export function walkthroughs(list,{data,placements,cut,refresh}){
 const here=new Set(placements.filter(p=>!cut||p.cutId===cut.id).map(p=>p.id))
 const pages=data.tours.filter(t=>t.parts.some(id=>here.has(id)))
 const pictures=new Map()
 if(!pages.length)return pictures
 const cuts=byId(data.cuts),places=byId(data.placements),cards=box('stack')
 const outside=data.placements.filter(p=>p.kind!=='managed'&&['removal required','removal requested'].includes(p.status))
 list.append(el('h2','Walkthroughs · '+pages.length),cards)
 for(const page of pages){
  const steps=stepsOf(page,cuts,places)
  const closed=steps?.filter(step=>!openStep(step))
  const card=el('article','','card walkthrough'),head=box('line')
  card.id='walkthrough-'+page.parts[0]
  const state=steps&&!closed.length?el('span','Page active','pill ok'):status(steps?'page closed':'check records')
  head.append(el('h3',page.title),state)
  card.append(head,el('p',page.destination+' · '+page.controller+' · '+when(page.createdAt),'sub'),el('p',page.url,'sub'))
  cards.append(card)
  if(!steps){
   card.append(el('p','The recorded pictures do not match this walkthrough. Check the placements before sharing.'))
   continue
  }
  const first=steps[0],{channel,audience,territory}=first.cut.use
  const previous={...page,campaignId:first.place.campaignId,utm:first.place.utm}
  card.append(el('p',[where(channel),audience,territory].join(' · '),'sub'))
  if(closed.length)card.append(el('p',closed.map(s=>'Step '+s.number+' is '+(s.place.status==='removed'?'removed':'blocked')+'.').join(' ')+' The page and all its steps are closed. Other picture links can still work.'))
  else{
   const actions=box('tools')
   actions.append(link('View walkthrough',page.url),copyLink(page.url,'Copy walkthrough link'),
    button('New walkthrough version',()=>tour(first.cut,{data,refresh},previous)))
   card.append(actions)
  }
  // These copies share the cut. Their custodians still have to confirm removal.
  for(const copy of outside){
   const step=steps.find(s=>s.cut.id===copy.cutId)
   if(!step)continue
   const follow=placementLink('Step '+step.number+' picture elsewhere · '+copy.destination+' · '+copy.controller+' · '+copy.status,
    step.cut,copy.id)
   follow.append(el('small',' · Placement '+copy.id))
   card.append(follow)
  }
  const details=el('details'),order=el('ol')
  details.append(el('summary',steps.length+(steps.length===1?' step':' steps')+' and placement IDs'),
   el('p','Sequence '+page.sequenceId,'sub'),el('p','Button · '+page.cta+' · '+page.href,'sub'))
  const kept=settings(previous)
  if(kept)details.append(el('p',kept,'sub'))
  details.append(order)
  for(const {number,cut,place} of steps){
   pictures.set(place.id,{page,number,anchor:'#'+card.id})
   const item=el('li')
   item.append(placementLink(cut.hook,cut,place.id),
    el('p','Picture link '+place.status+' · Cut '+cut.id+' · Placement '+place.id,'sub'))
   order.append(item)
  }
  card.append(details)
 }
 return pictures
}
