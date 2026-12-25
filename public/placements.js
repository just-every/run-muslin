import {go,status} from './controls.js'
import {when,where} from './dates.js'
import {call,button,el,notice} from './forms.js'
import {canRemove,removalSteps} from './removal.js'
import {plain} from './reasons.js'
import {placeVersion,versionSummary} from './product-version.js'

const duplicate=(cut,cuts)=>cuts.some(c=>c.id!==cut.id&&c.hook===cut.hook)
export function cutTitle(cut,cuts){
 return duplicate(cut,cuts)?cut.hook+' · Cut '+cut.id:cut.hook
}
export function cutLabel(tag,cut,cuts){
 const label=el(tag,cut.hook)
 if(duplicate(cut,cuts))label.append(el('small','Cut '+cut.id,'cut-id'))
 return label
}
export const format=cut=>where(cut.use.channel)+' · '+(cut.format==='contribution'?'page':cut.format)
export function link(text,href){
 const a=el('a',text,'link')
 a.href=href
 a.target='_blank'
 a.rel='noopener'
 return a
}
function copyLink(url){
 const copy=button('Copy link',async()=>{
  try{await navigator.clipboard.writeText(new URL(url,location.href).href);copy.textContent='Link copied'}
  catch{notice.textContent='Your browser did not let Muslin copy. Open the link and copy its address.'}
 })
 return copy
}
function trace(p,cut){
 const details=el('section','','trace')
 details.dataset.evidence='placement:'+p.id
 details.append(el('h3',p.destination),el('p',p.status))
 for(const [label,value] of [
  ['Placement',p.id],['Cut',p.cutId],['Destination',p.destination],['Custodian',p.controller],['Channel',where(p.channel)],['Publisher',p.use.publisher],['Territory',p.use.territory],['Kind',p.kind],['Source',p.use.assetIds.join(', ')],['File',p.digest],['Purpose',p.use.purpose],['Audience',p.use.audience],['Grant',p.grantIds.join(', ')],['Recorded',when(p.createdAt)],['Product version',p.shows?.state==='no product'?'':p.shows?.versions.join(', ')||'Not noted'],
  ['Delivery',p.deliveryId],['Controller placement',p.receipt?.placement?.id],['Version',p.receipt?.placement?.version],
  ['Why it is closed',p.reasons.join(' · ')],['Delivery issue',p.issue],['Predecessor delivery',p.predecessor?.deliveryId],['Superseded by',p.supersededBy],
  ...(p.replacements??[]).map(r=>['Replacement delivery',r.deliveryId+' · '+(r.removal??r.issue??r.status)]),
  ['Evidence',p.evidence],['Receipt',p.receipt?.receiptId]
 ]){
  if(!value)continue
  const line=el('p','','sub')
  line.append(el('strong',label+' '),value)
  details.append(line)
 }
 if(cut)details.append(go('Check recorded terms','rights',{id:cut.use.assetIds[0]},cut))
 return button('Trace placement',()=>{
  const drawer=el('dialog','','drawer'),close=button('Close',()=>drawer.close())
  drawer.setAttribute('aria-label','Trace placement')
  drawer.append(close,details)
  document.body.append(drawer)
  drawer.addEventListener('close',()=>drawer.remove(),{once:true})
  drawer.showModal()
 },'trace-open')
}
export function showUses(uses,placements,cuts,{asset,cut,data},refresh){
 const byId=new Map(cuts.map(c=>[c.id,c]))
 const here=cut?placements.filter(p=>p.cutId===cut.id):placements
 uses.replaceChildren(el('h2',(cut?'Where this version went':'Everywhere it went')+' · '+here.length))
 if(!here.length)uses.append(el('p',cut?'No place is on record for this version.':asset?'No place is on record for this source.':'Nothing made here is on record in any place yet.'))
 if(!cut&&(asset?[asset]:data.assets).some(({source})=>source.startsWith('import:')))
  uses.append(el('p','Places from before you moved here are kept with what you imported. Ask your agent for the list.','sub'))
 uses.append(versionSummary(here,state=>{for(const row of uses.querySelectorAll('.placement'))row.hidden=!!state&&row.dataset.shows!==state},refresh))
 for(const p of here){
  const row=el('div','','placement'),info=el('div'),version=byId.get(p.cutId)
  row.dataset.shows=p.shows?.state??''
  info.append(el('strong',p.destination.replace(/ · [a-f0-9-]{36} · /,' · Step ')),el('p',p.controller+' · '+where(p.channel),'sub'))
  if(!cut){
   const name=version?cutLabel('strong',version,cuts):el('strong','Version unresolved')
   name.className='version-name'
   info.append(name)
   if(version)info.append(go('Open cut','edit',{id:version.use.assetIds[0]},version))
  }
  row.append(info,status(p.status),placeVersion(p,refresh))
  for(const reason of plain(p.reasons))row.append(el('p',reason,'sub'))
  if(p.removal)row.append(el('p','Removal · '+p.removal,'sub'))
  if(p.request&&p.status!=='removed')row.append(el('p','Asked '+p.controller+' · '+p.request.text,'sub'))
  row.append(trace(p,version))
  if(p.status==='available'){
   const links=el('div','','tools')
   links.append(link('View link',p.url),copyLink(p.url),button('Remove',async()=>{
    try{await call('placement.remove',{placementId:p.id});await refresh()}
    catch(e){notice.textContent=e.message}
   }))
   row.append(links)
  }else if(canRemove(p)){
   const links=el('div','','tools')
   links.append(...removalSteps(p,refresh))
   row.append(links)
  }
  uses.append(row)
 }
 return here.length
}
