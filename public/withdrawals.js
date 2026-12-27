import {el,ask,call,button} from './forms.js'
import {box,go,status} from './controls.js'
import {copyDetails,link} from './placements.js'
import {canRemove,removalSteps} from './removal.js'
import {when,where} from './dates.js'

export const mail={
 sent:({at})=>'Muslin wrote to the owner on '+when(at)+'.',
 sending:()=>'Muslin is writing to the owner.',
 unknown:()=>'The mail to the owner may not have arrived. Tell them yourself.',
}
/** One place that still shows it. `soon` tells of a use whose last day is still to come. */
export function copy(use,{data,refresh},soon=false){
 const row=box('placement'),info=el('div')
 const managed=use.kind==='managed',place=data.placements.find(p=>p.id===use.placementId),cut=data.cuts.find(c=>c.id===place?.cutId)
 info.append(el('strong',use.destination),el('p',soon
  ?managed?'The picture stops loading by itself. The code around it, with any description or caption, stays until '+use.controller+' takes it out.'
   :'Looked after by '+use.controller+', who has to take it down when the last day is over.'
  :managed
  ?'The picture no longer loads. The code around it, with any description or caption, stays until '+use.controller+' takes it out.'
  :use.status==='removal requested'?use.controller+' was asked and has not confirmed. Treat it as still up.'
  :'Still up until '+use.controller+' takes it down.','sub'))
 row.append(info,status(use.status))
 const tools=box('tools')
 if(managed&&soon)tools.append(link('Look at it',use.url))
 else if(managed)tools.append(button('The code is out',()=>ask('Confirm that the code is out',[],'It is out',async()=>{
  await call('placement.remove',{placementId:use.placementId});await refresh()
 },{title:use.destination,detail:'Look at the page first. This closes the link for good and ends this reminder.'})))
 else{
  const details=place&&copyDetails(place)
  if(details){
   row.append(el('p',details.label,'sub'))
   tools.setAttribute('role','group')
   tools.setAttribute('aria-label',use.destination+' · '+use.controller+' · Placement '+place.id)
  }
  if(use.url)tools.append(link('Look at it',use.url))
  if(!soon&&place&&canRemove(place))tools.append(...removalSteps(place,refresh,details?.label))
  else if(cut&&!soon)tools.append(go('Where this version went','placements',{id:cut.use.assetIds[0]},cut,'link'))
 }
 row.append(tools)
 return row
}
/** What customers took back and somebody still has to act on, above every view. */
export function withdrawn(place,{data,refresh}){
 const {says,open}=data.withdrawals
 const unsent=data.withdrawals.mail?'The owner has not been written to about this.':says
 place.replaceChildren(...open.map(w=>{
  const card=box('card'),name=data.requests.find(r=>r.id===w.requestId)?.name||'A customer'
  card.append(el('h2',name+(w.type==='narrow'?' asked for a narrower use':' withdrew their permission')),
   el('p',when(w.withdrawnAt)+' · '+(w.channel==='*'?'Everything they gave you':where(w.channel))),
   el('p',mail[w.ownerMail.state]?.(w.ownerMail)??unsent),...w.left.map(use=>copy(use,{data,refresh})))
  if(w.movedIn)card.append(el('p','From before you moved to Muslin, and it can show something of theirs: '+w.movedIn.places.join(', ')+'. Look there and have it taken down.'))
  else if(!w.left.length)card.append(el('p','Nothing recorded here shows it. If you know of another copy, have it taken down.'))
  return card
 }))
}
