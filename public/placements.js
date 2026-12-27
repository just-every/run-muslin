import {go,status} from './controls.js'
import {when,where} from './dates.js'
import {ask,call,button,el,notice} from './forms.js'
import {canRemove,removalSteps} from './removal.js'
import {plain} from './reasons.js'
import {placeVersion,versionSummary} from './product-version.js'
import {pictureSummary} from './picture-framing.js'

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
export const downloadDetails=cut=>format(cut)+(cut.width&&cut.height?' · '+pictureSummary(cut):'')
export const downloadName=(cut,id)=>cut.id+'-'+id+(cut.mime==='video/mp4'?'.mp4':cut.mime?.startsWith('text/html')?'.html':'.png')

// Choose individual downloads. A correction to one shape says nothing about the others.
function fileHandoff(panel,cut){
 const chosen=new Map(),list=el('textarea','','handoff-files'),tools=el('div','','tools'),message=el('span','','sub')
 const copy=button('Copy handoff',async()=>{
  const text=list.value
  try{
   await navigator.clipboard.writeText(text)
   if(list.value===text)message.textContent='File list copied.'
  }catch{
   if(list.value!==text)return
   list.focus()
   list.select()
   message.textContent='Copy the selected file list by hand.'
  }
 })
 copy.disabled=list.hidden=true
 list.readOnly=true
 list.setAttribute('aria-label','Files for handoff')
 message.setAttribute('role','status')
 tools.append(copy,message)
 panel.className='card'
 panel.append(el('h3','File handoff'),el('p',(cut?'For several cuts, open Everywhere it went first. ':'')+
  'Tick the downloads your team approved. Match each cut ID to the start of the file name. Only the list is copied.'),list,tools)
 return (p,version)=>{
  const label=el('label','Include in handoff','tick'),check=el('input')
  const title=format(version)+' · Cut '+p.cutId
  check.type='checkbox'
  check.setAttribute('aria-label','Include in handoff · '+title+' · Placement '+p.id)
  check.onchange=()=>{
   if(check.checked)chosen.set(p.id,title+'\n'+downloadName(version,p.id))
   else chosen.delete(p.id)
   list.value=[...chosen.values()].join('\n\n')
   copy.disabled=list.hidden=!chosen.size
   message.textContent=chosen.size+' selected'
  }
  label.append(check)
  return label
 }
}
export function link(text,href){
 const a=el('a',text,'link')
 a.href=href
 a.target='_blank'
 a.rel='noopener'
 return a
}
export function copyLink(url,label='Copy link'){
 const copy=button(label,async()=>{
  try{await navigator.clipboard.writeText(new URL(url,location.href).href);copy.textContent='Link copied'}
  catch{notice.textContent='Your browser did not let Muslin copy. Open the link and copy its address.'}
 })
 return copy
}
export function copyDetails(p){
 const file=p.kind==='download'
 if(!file&&(p.kind!=='external'||p.deliveryId||p.href))return
 const tags=Object.entries(p.utm??{}).map(([key,value])=>key+'='+value).join(' · ')
 const fields=[['URL',p.url],['Campaign',p.campaignId],['UTM',tags]]
 const details=[...fields,['Cut',p.cutId]].filter(([,value])=>value).map(([key,value])=>key+' '+value).join(' · ')
 const label=[file&&'Download recorded '+when(p.createdAt),details,'Placement '+p.id,p.repostOf&&'Repost of '+p.repostOf].filter(Boolean).join(' · ')
 return {fields,tags,details,label,canRepost:!file&&!!p.url}
}
function logRepost({id,cutId,destination,controller,url,campaignId,utm},refresh,copy){
 const action=button('Log repost',()=>ask('Log repost',[],'Log repost',async()=>{
  const saved=await call('placement.record',{cutId,destination,controller,url,campaignId,utm,repostOf:id})
  if(saved?.repostOf!==id||!saved.id||saved.id===id||!saved.status)
   throw Error('No repost confirmed. Check the placement history and studio version.')
  const message=saved.status==='removed'
   ?'Repost '+saved.id+' was already removed. Nothing was reopened. For a later appearance, choose Log repost on the latest matching removed copy.'
   :'Repost saved · '+saved.id+' · '+saved.status
  const receipt=el('p',message,'sub')
  receipt.setAttribute('role','status')
  action.disabled=true
  action.replaceWith(receipt)
  // Studio can report a refresh error in its notice and leave this row in place.
  let stale
  try{await refresh();stale=receipt.isConnected}catch{stale=true}
  if(stale)receipt.textContent+=' Reload Where it went to check the latest placements.'
  return receipt.textContent+'\nRepost of '+id+'\n\n'+destination+' · '+controller+'\n'+copy.details
 },{title:destination+' · '+controller,detail:'Log only if this cut appeared here again. The earlier removal stays on record. This sends nothing. '+copy.label}))
 return action
}
function trace(p,cut,copy,step){
 const details=el('section','','trace')
 details.dataset.evidence='placement:'+p.id
 details.append(el('h3',step?step.page.destination+' · Step '+step.number+' picture':p.destination),el('p',p.status))
 for(const [label,value] of [
  ['Placement',p.id],['Cut',p.cutId],['Destination',p.destination],['Custodian',p.controller],['Channel',where(p.channel)],['Publisher',p.use.publisher],['Territory',p.use.territory],['Kind',p.kind],['Source',p.use.assetIds.join(', ')],['File',p.digest],['Purpose',p.use.purpose],['Audience',p.use.audience],['Grant',p.grantIds.join(', ')],['Recorded',when(p.createdAt)],['Product version',p.shows?.state==='no product'?'':p.shows?.versions.join(', ')||'Not noted'],
  ...(step?[['Walkthrough',step.page.url],['Sequence',step.page.sequenceId],['Picture link',p.url]]:[]),
  ...(copy?.fields??[]),['Repost of',p.repostOf],['Delivery',p.deliveryId],['Controller placement',p.receipt?.placement?.id],['Version',p.receipt?.placement?.version],
  ['Why it is closed',p.reasons.join(' · ')],['Delivery issue',p.issue],['Predecessor delivery',p.predecessor?.deliveryId],['Superseded by',p.supersededBy],
  ...(p.replacements??[]).map(r=>['Replacement delivery',r.deliveryId+' · '+(r.removal??r.issue??r.status)]),
  ['Link closed',p.removedAt&&when(p.removedAt)],['Evidence',p.evidence],['Receipt',p.receipt?.receiptId]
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
function removePicture(p,step,row,refresh){
 const input={placementId:p.id}
 let uncertain=false
 async function closed(){
  const matches=await call('placement.find',input).catch(()=>null)
  const saved=Array.isArray(matches)&&matches.length===1&&matches[0]
  if(saved?.id!==p.id||saved.kind!=='managed'||saved.cutId!==p.cutId||saved.digest!==p.digest||!['available','removed'].includes(saved.status))
   throw Error('Could not confirm removal. Check Where it went for placement '+p.id+'. Trying again checks the link first.')
  return saved.status==='removed'
 }
 return ask('Remove picture link',[],'Remove picture link',async(_,current)=>{
  // A lost reply can follow a permanent closure. Read the original ID before another attempt.
  if(!uncertain||!await closed()){
   if(!current())return
   try{await call('placement.remove',input)}
   catch(error){
    uncertain=true
    if(!await closed())throw Error(error.message+' Placement '+p.id+' is still marked available.')
   }
  }
  await refresh()
  if(row.isConnected)return 'Picture link closed. Reload Where it went to see placement '+p.id+'.'
 },{
  title:step.page.title+' · Step '+step.number,
  detail:'This closes the picture link and the whole walkthrough at '+step.page.url+'. Other picture links and outside copies stay as they are. Placement '+p.id
 })
}
export function showUses(uses,placements,cuts,{asset,cut,data},refresh,pictures){
 const byId=new Map(cuts.map(c=>[c.id,c]))
 const here=cut?placements.filter(p=>p.cutId===cut.id):placements
 const reposted=new Set(here.map(p=>p.repostOf))
 uses.replaceChildren(el('h2',(cut?'Where this version went':'Everywhere it went')+' · '+here.length))
 if(!here.length)uses.append(el('p',cut?'No place is on record for this version.':asset?'No place is on record for this source.':'Nothing made here is on record in any place yet.'))
 if(!cut&&(asset?[asset]:data.assets).some(({source})=>source.startsWith('import:')))
  uses.append(el('p','Places from before you moved here are kept with what you imported. Ask your agent for the list.','sub'))
 uses.append(versionSummary(here,state=>{for(const row of uses.querySelectorAll('.placement'))row.hidden=!!state&&row.dataset.shows!==state},refresh))
 const handoff=el('div')
 uses.append(handoff)
 let include
 for(const p of here){
  const row=el('div','','placement'),info=el('div'),version=byId.get(p.cutId)
  row.id='placement-'+p.id
  row.tabIndex=-1
  row.dataset.shows=p.shows?.state??''
  const step=pictures?.get(p.id)
  const file=p.kind==='download'&&version
  const description=file?downloadDetails(version):where(p.channel)
  info.append(el('strong',step?step.page.destination+' · Step '+step.number+' picture':p.destination),el('p',p.controller+' · '+description,'sub'))
  if(step){
   const page=el('a','Walkthrough details · '+step.page.title+' · '+step.page.url,'sub')
   page.href=step.anchor
   info.append(page)
  }
  const logged=copyDetails(p)
  if(!cut){
   const name=version?cutLabel('strong',version,cuts):el('strong','Version unresolved')
   name.className='version-name'
   info.append(name)
   if(version)info.append(go('Open cut','edit',{id:version.use.assetIds[0]},version))
  }
  row.append(info,status(p.status),placeVersion(p,refresh))
  if(logged)row.append(el('p',logged.label,'sub'))
  if(file&&version.allowed&&p.status==='delivered'&&version.digest===p.digest){
   include??=fileHandoff(handoff,cut)
   row.append(include(p,version))
  }
  for(const reason of plain(p.reasons))row.append(el('p',reason,'sub'))
  if(p.removal)row.append(el('p','Removal · '+p.removal,'sub'))
  if(p.request&&p.status!=='removed')row.append(el('p','Asked '+p.controller+' · '+p.request.text,'sub'))
  const choice=control=>{
   if(logged)control.setAttribute('aria-label',[control.textContent,p.destination,logged.tags,'Placement '+p.id].filter(Boolean).join(' · '))
   return control
  }
  row.append(choice(trace(p,version,logged,step)))
  if(p.status==='available'){
   const links=el('div','','tools')
   links.append(link(step?'View picture':'View link',p.url),copyLink(p.url,step?'Copy picture link':'Copy link'),button('Remove',async()=>{
    if(step)return removePicture(p,step,row,refresh)
    try{await call('placement.remove',{placementId:p.id});await refresh()}
    catch(e){notice.textContent=e.message}
   }))
   row.append(links)
  }else if(logged?.canRepost&&p.status==='removed'&&!reposted.has(p.id)){
   row.append(choice(logRepost(p,refresh,logged)))
  }else if(canRemove(p)||logged&&p.status==='delivered'){
   const links=el('div','','tools')
   links.append(...removalSteps(p,refresh,logged?.label).map(choice))
   row.append(links)
  }
  uses.append(row)
 }
 return here.length
}
