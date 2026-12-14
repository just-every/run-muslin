import {cutLabel,cutTitle,format,link,showUses} from './placements.js'
import {ask,call,button,el,grantDialog,firstSource,sourceDialog,cutDialog,notice} from './forms.js'
import {record,tour} from './production.js'
const desk=document.querySelector('#desk')
const box=cls=>el('div','',cls)
function img(path,alt){
 const image=el('img')
 image.onerror=()=>image.replaceWith(el('span','Preview unavailable'))
 image.src=path
 image.alt=alt
 return image
}
function detail(label,text,key){
 const d=el('details')
 d.dataset.evidence=key
 d.append(el('summary',label),el('p',text,'sub'))
 return d
}
function sourceUrl(asset){return '/api/studio/source/'+encodeURIComponent(asset.id)}
function outputUrl(cut){return '/api/studio/preview/'+encodeURIComponent(cut.id)}
function privateBriefs(briefs,firstSourcePending){
 const section=el('section','','briefs')
 section.append(el('h2','Private briefs'))
 for(const brief of briefs){
  const item=el('details'),summary=el('summary'),fields=el('dl')
  item.dataset.evidence='brief:'+brief.id
  item.open=firstSourcePending&&brief===briefs[0]
  summary.append(el('strong',brief.product),el('span',brief.brand),el('small','Brief ID '+brief.id,'brief-id'))
  for(const [key,label] of [
   ['hook','Headline'],['cta','Call to action'],['colour','Brand colour'],
   ['audience','Audience'],['purpose','Purpose'],['channel','Channel'],
   ['destination','Destination'],['claimEvidence','Claim evidence']
  ]){
   const field=el('div','',key)
   field.append(el('dt',label),el('dd',brief[key]))
   fields.append(field)
  }
  item.append(summary,fields)
  section.append(item)
 }
 return section
}
function recordedLimits(grant){
 const limits=el('dl')
 const period=grant.startsAt||grant.endsAt?'boundary':''
 const boundary=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)?value+' 00:00 UTC':value
 for(const [label,value,style] of [
  ['Publisher',grant.publishers],['Audience',grant.audiences],['Purpose',grant.purposes],
  ['Territory',grant.territories],['Permitted edits',grant.edits],['Revision',grant.revision],
  ['Managed placements',grant.placements],['Copies to destination/recipient',grant.handoffs],
  ['Starts (inclusive)',boundary(grant.startsAt),period],['Expires (exclusive)',boundary(grant.endsAt),period],
  ['Disclosure',grant.disclosure],['Attribution',grant.attribution]
 ]){
  const entry=el('div','',style)
  entry.append(el('dt',label))
  if(Array.isArray(value)){
   for(const item of value)entry.append(el('dd',item))
   if(!value.length)entry.append(el('dd','None'))
  }else entry.append(el('dd',value||'Not recorded'))
  limits.append(entry)
 }
 return limits
}
function showGrant(grant,asset){
 const panel=box('grant')
 const active=grant.channels.filter(ch=>!grant.withdrawals.some(w=>w.channel===ch||w.channel==='*'))
 const reference=box('grant-reference')
 reference.id='grant-'+grant.id
 reference.append(el('p','Evidence · '+grant.evidence),el('p','Grant · '+grant.id,'sub'))
 panel.append(el('strong',grant.holder),el('p',active.join(' · ')||'Withdrawn'),el('div',grant.terms,'terms'),
  el('p','Recorded · '+grant.recordedAt,'sub'),recordedLimits(grant))
 for(const w of grant.withdrawals)panel.append(el('p',w.channel+' withdrawn · '+w.at+' · '+w.reason,'sub'))
 panel.append(reference)
 if(!active.length)return panel
 const restrict=button('Restrict use',()=>ask('Restrict use',[
  ['channel','Channel','',active],['reason','Reason and evidence','','textarea']
 ],'Apply restriction',async input=>{
  const result=await call('rights.record_withdrawal',{...input,grantId:grant.id})
  await refresh(asset.id)
  notice.textContent=result.affected.length+' affected placements. Check the status of each copy below.'
 },{title:asset.name,detail:grant.holder,reference,opener:restrict}))
 restrict.setAttribute('aria-describedby',reference.id)
 panel.append(restrict)
 return panel
}
function preview(asset,cut){
 if(cut?.allowed&&cut.mime?.startsWith('text/html')){
  const frame=el('iframe')
  frame.title='Participant contribution'
  frame.setAttribute('sandbox','')
  frame.src=outputUrl(cut)
  return frame
 }
 if(!cut&&asset.source.startsWith('proof:'))return el('span','Inspect the original in Customer stories.')
 if(cut?.allowed&&cut.mime==='video/mp4'){
  const video=el('video')
  video.controls=true;video.src=outputUrl(cut)
  return video
 }
 if(cut&&cut.allowed)return img(outputUrl(cut),cut.alt)
 if(cut)return el('span','This use is restricted.')
 if(asset.mime.startsWith('image/'))return img(sourceUrl(asset),asset.name)
 if(/^(video|audio)\//.test(asset.mime)){
  const player=el(asset.mime.split('/')[0])
  player.controls=true
  player.src=sourceUrl(asset)
  return player
 }
 return el('span',asset.name)
}
const disclosures=new Map()
let request=0
async function refresh(assetId,cutId,selecting=false){
 const turn=++request
 try{
  const data=await call('studio')
  if(turn!==request)return
  const focus=document.activeElement.dataset.choice
  const scroll=window.scrollY
  for(const d of document.querySelectorAll('[data-evidence]'))disclosures.set(d.dataset.evidence,d.open)
  stories(data.requests,refresh)
  const asset=data.assets.find(a=>a.id===assetId)||data.assets[0]
  notice.textContent=''
  document.querySelector('#upload').hidden=!asset
  desk.classList.toggle('starting',!asset)
  if(!asset){
   const form=desk.querySelector('.first-source')||firstSource(refresh)
   desk.replaceChildren()
   if(data.briefs.length)desk.append(privateBriefs(data.briefs,true))
   desk.append(form)
   return
  }
  const cuts=data.cuts.filter(c=>c.use.assetIds.includes(asset.id)),cut=cuts.find(c=>c.id===cutId)
  const grants=data.grants.filter(g=>g.assetId===asset.id)
  const placements=data.placements.filter(p=>p.use.assetIds.includes(asset.id))
  const layout=box('workbench'),sources=box('sources'),center=box('center')
  const original=button('',()=>refresh(asset.id,undefined,true),'original')
  original.dataset.choice='original:'+asset.id
  original.setAttribute('aria-pressed',String(!cut))
  original.append(el('strong','Private original'),el('span',asset.name),el('strong','All placements · '+placements.length))
  if(cut)sources.append(original)
  else{
   const heading=el('h1')
   heading.setAttribute('aria-label',asset.name)
   heading.append(original)
   sources.append(heading)
  }
  if(data.assets.length>1){
   const select=el('select')
   select.setAttribute('aria-label','Switch source')
   select.dataset.choice='sources'
   for(const a of data.assets)select.add(new Option(a.name,a.id))
   select.value=asset.id
   select.onchange=()=>refresh(select.value,undefined,true)
   sources.append(select)
  }
  const rights=el('details','','rights')
  rights.dataset.evidence='terms:'+asset.id
  rights.append(el('summary','Recorded terms'),el('p',asset.rightsRef,'sub'))
  if(!grants.length)rights.append(el('p',asset.source.startsWith('proof:')?'The contribution has no current permission.':'Private until you record permission.'))
  for(const grant of grants)rights.append(showGrant(grant,asset))
  const description=el('p',cut?format(cut)+' · '+cut.cta:asset.origin+' · '+asset.mime)
  if(cut)center.append(cutLabel('h1',cut,cuts))
  center.append(description)
  if(cut&&!cut.allowed)for(const reason of cut.reasons)center.append(el('p',reason,'sub'))
  const stage=box('stage')
  stage.append(preview(asset,cut))
  center.append(stage)
  const actions=el('details','','actions')
  actions.dataset.evidence='tools:'+asset.id
  actions.append(el('summary',cut?.allowed?'Version and source tools':'Source tools'))
  const tools=box('tools'),sourceTools=box('tools')
  if(grants.length&&asset.mime.startsWith('image/'))sourceTools.append(button('Create variant',()=>cutDialog(asset,grants[0],refresh,data.briefs.find(b=>b.id===(cut||cuts[0])?.briefId))))
  if(cut?.allowed){
   if(!cut.mime?.startsWith('text/html'))tools.append(button('Walkthrough',()=>tour(cut,cuts,refresh)))
   for(const [label,action] of [['Share link','placement.publish'],['Log external copy','placement.record'],['Download','download']]){
    tools.append(button(label,()=>ask(label,[['destination','Destination'],['controller','Recipient or custodian']],label,async input=>{
     if(action==='download'){
      const r=await fetch('/api/studio/download',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...input,cutId})})
      if(!r.ok)throw Error((await r.json()).error)
      const a=link('Save',URL.createObjectURL(await r.blob()))
      a.download=cut.id+(cut.mime==='video/mp4'?'.mp4':cut.mime?.startsWith('text/html')?'.html':'.png')
      a.click()
      setTimeout(()=>URL.revokeObjectURL(a.href),30000)
     }else await call(action,{...input,cutId})
     await refresh(asset.id,cutId)
    },{title:cutTitle(cut,cuts),detail:format(cut)})))
   }
  }
  if(cuts.length)center.append(el('h2','Choose a version'))
  const strip=box('filmstrip')
  for(const c of cuts){
   const select=button('',()=>refresh(asset.id,c.id,true),'variant')
   select.dataset.choice='cut:'+c.id
   select.append(cutLabel('strong',c,cuts),el('small',format(c)+(c.allowed?'':' · restricted')))
   select.setAttribute('aria-pressed',String(c.id===cutId))
   strip.append(select)
  }
  center.append(strip)
  if(tools.childElementCount)actions.append(cutLabel('h3',cut,cuts),tools)
  if(!asset.source.startsWith('proof:'))sourceTools.append(button('Record permission',()=>grantDialog(asset,refresh)))
  actions.append(el('h3',asset.name),detail('Source details',asset.source+' · '+asset.createdAt+' · SHA-256 '+asset.digest,'source:'+asset.id),sourceTools)
  const uses=el('section','','uses')
  const count=showUses(uses,placements,cuts,cut,()=>refresh(asset.id,cut?.id))
  if(cut)description.append(el('strong',' · '+count+(count===1?' placement':' placements'),'cut-count'))
  layout.append(sources,rights,center,uses)
  desk.replaceChildren(layout)
  if(data.briefs.length)desk.append(privateBriefs(data.briefs,false))
  desk.append(actions)
  for(const d of document.querySelectorAll('[data-evidence]'))d.open=disclosures.get(d.dataset.evidence)??false
  if(focus){
   const button=[...desk.querySelectorAll('[data-choice]')].find(b=>b.dataset.choice===focus)
   button?.focus({preventScroll:true})
   window.scrollTo(0,scroll)
   button?.scrollIntoView({block:'nearest'})
  }
  if(selecting)document.querySelector('#selection').textContent=(cut?cutTitle(cut,cuts):asset.name)+'. '+uses.querySelector('h2').textContent
 }catch(e){notice.textContent=e.message}
}
document.querySelector('#upload').onclick=()=>sourceDialog(refresh)
document.querySelector('#capture').onclick=()=>record(refresh)
import {collect,stories} from './contributions.js'
document.querySelector('#story').onclick=()=>collect(refresh)
const ready=refresh()
import {moveIn,archive,restore,findHistory} from './transfer.js'
document.querySelector('#import').onclick=()=>moveIn(refresh)
document.querySelector('#history').onclick=findHistory
document.querySelector('#archive').onclick=archive
document.querySelector('#restore').onclick=restore
if(location.pathname==='/app/import')ready.then(()=>{document.querySelector('#import').focus();moveIn(refresh)})
