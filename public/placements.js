import {go,status} from './controls.js'
import {when,where} from './dates.js'
import {ask,call,button,el,notice} from './forms.js'
import {canRemove,removalSteps} from './removal.js'
import {plain} from './reasons.js'
import {placeVersion,versionSummary} from './product-version.js'
import {fileHandoff,format,issuedFilename} from './file-handoff.js'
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
export {format,issuedFilename}
export const downloadDetails=cut=>format(cut)+(cut.width&&cut.height?' · '+pictureSummary(cut):'')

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
function publicationNote(p){
 if(p.status==='recorded')return 'No address recorded. Publication unconfirmed.'
 if(p.status==='delivered')return p.kind==='download'?'File issued. Receipt and publication unconfirmed.':'Address logged. Publication unconfirmed.'
 if(p.status==='acknowledged')return 'Controller acknowledged the handoff. Publication unconfirmed.'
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
   throw Error('Could not verify the repost record. Check the placement history and studio version.')
  const message=saved.status==='removed'
   ?'Repost '+saved.id+' was already removed. Nothing was reopened. For a later appearance, choose Log repost on the latest matching removed copy.'
   :['Repost saved',saved.id,saved.status,publicationNote(saved)].filter(Boolean).join(' · ')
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
 const note=publicationNote(p)
 if(note)details.append(el('p',note))
 for(const [label,value] of [
  ['Issued filename',p.kind==='download'&&(issuedFilename(cut,p)??'Unknown. Check the original handoff with the custodian.')],
  ['Placement',p.id],['Cut',p.cutId],['Destination',p.destination],['Custodian',p.controller],['Channel',where(p.channel)],['Publisher',p.use.publisher],['Territory',p.use.territory],['Kind',p.kind],['Source',p.use.assetIds.join(', ')],['File',p.digest],['Purpose',p.use.purpose],['Audience',p.use.audience],['Grant',p.grantIds.join(', ')],['Recorded',when(p.createdAt)],['Product version',p.shows?.state==='no product'?'':p.shows?.versions.join(', ')||'Not noted'],
  ...(step?[['Walkthrough',step.page.url],['Sequence',step.page.sequenceId],['Picture link',p.url]]:[]),
  ...(copy?.fields??[]),['Repost of',p.repostOf],['Delivery',p.deliveryId],['Controller placement',p.receipt?.placement?.id],['Version',p.receipt?.placement?.version],
  [p.kind==='managed'?'Why it is closed':'Use restrictions',p.reasons.join(' · ')],['Delivery issue',p.issue],['Predecessor delivery',p.predecessor?.deliveryId],['Superseded by',p.supersededBy],
  ...(p.replacements??[]).map(r=>['Replacement delivery',r.deliveryId+' · '+(r.removal??r.issue??r.status)]),
  ['Removal requested',p.request?.at&&when(p.request.at)],['Link closed',p.removedAt&&when(p.removedAt)],['Evidence',p.evidence],['Receipt',p.receipt?.receiptId]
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
 const handoff=el('div'),include=fileHandoff(handoff,cut,data?.grants)
 uses.append(handoff)
 function placementRow(p){
  const row=el('div','','placement'),info=el('div'),version=byId.get(p.cutId)
  row.id='placement-'+p.id
  row.tabIndex=-1
  row.dataset.shows=p.shows?.state??''
  const step=pictures?.get(p.id)
  const file=p.kind==='download'&&version
  const description=file?downloadDetails(version):where(p.channel)
  info.append(el('strong',step?step.page.destination+' · Step '+step.number+' picture':p.destination),el('p',p.controller+' · '+description,'sub'))
  const note=publicationNote(p)
  if(note)info.append(el('p',note,'sub'))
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
  if(file&&!issuedFilename(version,p))row.append(el('p','Filename unverified. Check the original handoff and file digest with the custodian. This copy cannot go in a file list.','sub'))
  if(file)include(row,p,version,(latest,issue)=>{
   if(latest?.kind==='download'&&latest.cutId===p.cutId&&['removal requested','removal required','removed'].includes(latest.status)
    &&Array.isArray(latest.use?.assetIds)&&Array.isArray(latest.grantIds)&&Array.isArray(latest.reasons)){
    const updated=placementRow(latest)
    updated.hidden=row.hidden
    row.replaceWith(updated)
   }else row.replaceChildren(el('p','Placement '+p.id+' · '+issue),go('Reload Where it went','all'))
  })
  for(const reason of plain(p.reasons))row.append(el('p',reason,'sub'))
  if(p.removal)row.append(el('p','Removal · '+p.removal,'sub'))
  if(p.request&&p.status!=='removed')row.append(el('p','Asked '+p.controller+' · '+(p.request.text??'Restored from a stop list. The original wording is unavailable.'),'sub'))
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
  return row
 }
 for(const p of here)uses.append(placementRow(p))
 return here.length
}
