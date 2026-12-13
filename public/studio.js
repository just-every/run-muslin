import {ask,call,button,el,grantDialog,sourceDialog,cutDialog,notice} from './forms.js'
import {record,tour} from './production.js'
const desk=document.querySelector('#desk'),uses=document.querySelector('#uses')
const box=cls=>el('div','',cls)
function img(path,alt){
 const image=el('img')
 image.src=path
 image.alt=alt
 return image
}
function link(text,href){
 const a=el('a',text,'link')
 a.href=href
 a.target='_blank'
 a.rel='noopener'
 return a
}
function detail(label,text){
 const d=el('details')
 d.append(el('summary',label),el('p',text,'sub'))
 return d
}
function sourceUrl(asset){return '/api/studio/source/'+encodeURIComponent(asset.id)}
function outputUrl(cut){return '/api/studio/preview/'+encodeURIComponent(cut.id)}
function privateBriefs(briefs,firstSourcePending){
 const section=el('section','','briefs')
 section.append(el(firstSourcePending?'h1':'h2','Private briefs'))
 for(const brief of briefs){
  const item=el('details'),summary=el('summary'),fields=el('dl')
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
function showUses(placements,asset){
 const here=placements.filter(p=>p.use.assetIds.includes(asset.id))
 uses.replaceChildren(el('h2','Known placements · '+here.length))
 if(!here.length)uses.append(el('p','Published links and file deliveries will appear here.'))
 for(const p of here){
  const row=box('placement'),info=box()
  info.append(el('strong',p.destination.replace(/ · [a-f0-9-]{36} · /,' · Step ')),el('p',p.controller,'sub'),detail('Trace placement',p.id+' · Cut '+p.cutId+' · Grants '+p.grantIds.join(', ')+' · '+p.reasons.join(' ')))
  row.append(info,el('span',p.channel),el('span',p.status,'pill'+(['blocked','removal required'].includes(p.status)?' blocked':'')))
  if(p.status==='available'){
   const links=box('tools')
   links.append(link('View link',p.url),button('Remove',async()=>{
    try{await call('placement.remove',{placementId:p.id});await refresh(asset.id)}
    catch(e){notice.textContent=e.message}
   }))
   row.append(links)
  }else if(p.status==='removal required'&&!p.deliveryId){
   row.append(button('Record removal',()=>ask('Record removal',[
    ['custodianReceipt','Confirmation from '+p.controller,'','textarea']
   ],'Record evidence',async values=>{await call('placement.reconcile',{...values,placementId:p.id});await refresh(asset.id)})))
  }
  uses.append(row)
 }
}
function showGrant(grant,asset){
 const panel=box('grant')
 const active=grant.channels.filter(ch=>!grant.withdrawals.some(w=>w.channel===ch||w.channel==='*'))
 panel.append(el('strong',grant.holder),el('p',active.join(' · ')||'Withdrawn'),detail('Recorded terms',grant.terms+' · '+grant.evidence+' · '+grant.recordedAt+' · '+grant.id))
 for(const w of grant.withdrawals)panel.append(el('p',w.channel+' withdrawn · '+w.reason,'sub'))
 if(active.length)panel.append(button('Restrict use',()=>ask('Restrict use',[
  ['channel','Channel','',active],['reason','Reason and evidence','','textarea']
 ],'Apply restriction',async input=>{
  const result=await call('rights.record_withdrawal',{...input,grantId:grant.id})
  await refresh(asset.id)
  notice.textContent=result.affected.length+' affected placements. Check the status of each copy below.'
 })))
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
async function refresh(assetId,cutId){
 try{
  const data=await call('studio')
  stories(data.requests,refresh)
  const asset=data.assets.find(a=>a.id===assetId)||data.assets[0]
  notice.textContent=''
  if(!asset){
   uses.replaceChildren()
   if(data.briefs.length){
    desk.replaceChildren(privateBriefs(data.briefs,true))
    return
   }
   const empty=box('empty')
   empty.append(img('/brand/mark.svg',''),el('h1','One real story, in every cut.'),el('p','Start with a capture or a customer contribution. Keep the source private and record its terms before creating a channel asset.'),button('Add your first source',()=>sourceDialog(refresh),'primary'))
   desk.replaceChildren(empty)
   return
  }
  const cuts=data.cuts.filter(c=>c.use.assetIds.includes(asset.id)),cut=cuts.find(c=>c.id===cutId)
  const grants=data.grants.filter(g=>g.assetId===asset.id)
  const layout=box('workbench'),sources=el('aside','','sources'),center=box('center'),rights=el('aside')
  sources.append(el('h2','Sources'))
  for(const a of data.assets){
   const select=button(a.name,()=>refresh(a.id),'source')
   select.setAttribute('aria-pressed',String(a.id===asset.id))
   if(a.mime.startsWith('image/'))select.prepend(img(sourceUrl(a),''))
   sources.append(select)
  }
  center.append(el('h1',cut?cut.hook:asset.name),el('p',cut?cut.use.channel+' · '+cut.format+' · '+cut.cta:'Private original · '+asset.origin+' · '+asset.mime))
  const stage=box('stage')
  stage.append(preview(asset,cut))
  center.append(stage)
  const tools=box('tools')
  if(grants.length&&asset.mime.startsWith('image/'))tools.append(button('Create variant',()=>cutDialog(asset.id,grants[0],refresh,data.briefs.find(b=>b.id===(cut||cuts[0])?.briefId)),'primary'))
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
    })))
   }
  }
  center.append(tools,el('h3','Versions · '+cuts.length))
  const strip=box('filmstrip')
  for(const c of cuts){
   const select=button(c.use.channel+' · '+c.format+(c.allowed?'':' · restricted'),()=>refresh(asset.id,c.id),'variant')
   if(c.allowed&&(!c.mime||c.mime.startsWith('image/')))select.prepend(img(outputUrl(c),''))
   select.setAttribute('aria-pressed',String(c.id===cutId))
   strip.append(select)
  }
  center.append(strip)
  rights.append(el('h2','Use rights'),el('p',asset.rightsRef,'sub'),detail('Source details',asset.source+' · '+asset.createdAt+' · SHA-256 '+asset.digest))
  if(!grants.length)rights.append(el('p',asset.source.startsWith('proof:')?'The contribution has no current permission.':'Private until you record permission.'))
  for(const grant of grants)rights.append(showGrant(grant,asset))
  if(!asset.source.startsWith('proof:'))rights.append(button('Record permission',()=>grantDialog(asset.id,refresh)))
  layout.append(sources,center,rights)
  desk.replaceChildren(layout)
  showUses(data.placements,asset)
  if(data.briefs.length)desk.append(privateBriefs(data.briefs,false))
 }catch(e){notice.textContent=e.message}
}
document.querySelector('#upload').onclick=()=>sourceDialog(refresh)
document.querySelector('#capture').onclick=()=>record(refresh)
import {collect,stories} from './contributions.js'
document.querySelector('#story').onclick=()=>collect(refresh)
refresh()
import {moveIn,archive,restore,findHistory} from './transfer.js'
document.querySelector('#import').onclick=()=>moveIn(refresh)
document.querySelector('#history').onclick=findHistory
document.querySelector('#archive').onclick=archive
document.querySelector('#restore').onclick=restore
if(location.pathname==='/app/import')moveIn(refresh)
