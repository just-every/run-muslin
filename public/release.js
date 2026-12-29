import {el,ask,call,button,modal} from './forms.js'
import {box,menu,count,status,go} from './controls.js'
import {cutTitle,downloadDetails,issuedFilename,format,link} from './placements.js'
import {plain} from './reasons.js'
import {collect} from './story-request.js'

export function deliveryMenu({asset,cuts,refresh},cut){
 const actions=[['Share link','placement.publish'],['Download','download'],['Log external copy','placement.record']]
 // A lost reply can be retried in this dialog. Opening Download again issues another copy.
 const open=(label,action,key=action==='download'?crypto.randomUUID():undefined)=>ask(label,[
  ['destination',cut.custody?'Destination (the customer reads it on their page)':'Destination'],['controller','Recipient or custodian'],
  ...action==='placement.record'?[
   ['url','Its web address, starting with https://','','url',true],
   ['campaignId','Public campaign ID','','text',true],
   ['','','',el('p','A log cannot prove publication. Check Where it went before retrying. The same details find the original record. Changing or omitting an address can create another ID and cannot correct the first. For a new appearance after removal, choose Log repost.','sub')]
  ]:action==='download'?[
   ['','','',el('p','Each new download records a separate copy. Keep the cut ID at the start of the file name and the placement ID at the end. If the reply is lost, retry in this dialog.','sub')]
  ]:[]
 ],label,async({url,campaignId,...values})=>{
  const input={...values,cutId:cut.id,...url&&{url},...campaignId&&{campaignId}}
  if(action==='download'){
   const r=await fetch('/api/studio/download',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...input,key})})
   if(!r.ok)throw Error((await r.json()).error)
   const id=r.headers.get('X-Muslin-Placement-Id')
   if(!id)throw Error('Missing download ID. Check Where it went before trying again.')
   const filename=r.headers.get('Content-Disposition')?.match(/^attachment; filename="([^"]+)"$/)?.[1]
   if(!issuedFilename(cut,{id,filename}))throw Error('Could not verify the issued filename. Check Where it went before trying again.')
   const a=link('Save',URL.createObjectURL(await r.blob()))
   a.download=filename
   a.click()
   setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  }else await call(action,input)
  await refresh(asset.id,cut.id,'placements')
 },action==='download'?{title:cut.hook,detail:downloadDetails(cut)+' · Cut '+cut.id}:
  {title:cutTitle(cut,cuts),detail:format(cut)+' · Cut '+cut.id})
 return menu('Destination options',actions.map(([label,action])=>button(label,()=>open(label,action))))
}

// A new link never changes the bytes served by an earlier one. Only propose
// existing managed destinations for the same use. Exclude walkthrough steps.
export function candidates({cut,placements,data}){
 if(!cut)return []
 const found=new Map()
 // The placement endpoint enforces destination limits on every grant
 // recorded at render time, even when another grant still covers the use.
 const bound=data.grants.filter(g=>cut.recordedGrants.includes(g.id))
 for(const p of placements){
  const key=JSON.stringify([p.destination,p.controller])
  if(p.kind!=='managed'||p.status==='removed'||p.cutId===cut.id||found.has(key)||
    / · [a-f0-9-]{36} · /.test(p.destination))continue
  if(['channel','publisher','purpose','audience','territory'].some(k=>p.use[k]!==cut.use[k]))continue
  if(placements.some(q=>q.cutId===cut.id&&q.kind==='managed'&&q.destination===p.destination&&q.controller===p.controller))continue
  const reason=!cut.allowed?plain(cut.reasons).join(' · ')||'This use is restricted.':cut.managedIssue||
   (bound.some(g=>g.placements&&!g.placements.includes(p.destination))?'Placement outside the recorded evidence':'')
  found.set(key,{...p,reason})
 }
 return [...found.values()]
}
const change=(p,cut)=>p.cutId.slice(0,8)+' → '+cut.id.slice(0,8)
export function releaseButton(ctx){
 const {cut,targets,asset,refresh}=ctx
 const ready=targets.filter(t=>!t.reason)
 const launch=button(ready.length?'Release to '+count(ready.length):'Release',()=>{
  const rows=[]
  ask('Release managed links',[],'Create links',async()=>{
   const selected=rows.filter(r=>r.input.checked)
   if(!selected.length)throw Error('Select a placement.')
   const submit=modal.querySelector('[type=submit]')
   submit.hidden=true
   for(const {input,p,result} of rows){
    input.disabled=true
    if(p.reason)continue
    result.className='pill off'
    result.textContent=input.checked?'Waiting':'Skipped'
   }
   const progress=el('p','Creating 1 of '+selected.length)
   progress.setAttribute('role','status')
   modal.querySelector('.fields').prepend(progress)
   modal.scrollTop=0
   const stop=e=>e.preventDefault()
   modal.addEventListener('cancel',stop)
   const close=modal.querySelector('.close');close.disabled=true
   try{
    let created=0
    for(const [index,{p,result}] of selected.entries()){
     progress.textContent='Creating '+(index+1)+' of '+selected.length+' · '+p.destination
     result.textContent='Creating link…'
     try{
      const saved=await call('placement.publish',{cutId:cut.id,destination:p.destination,controller:p.controller})
      const latest=await call('studio')
      const recorded=latest.placements.find(x=>x.id===saved.id)
      if(!recorded)throw Error('Link status unknown.')
      const now=status(recorded.status)
      result.textContent=now.textContent
      result.className=now.className
      if(recorded.status==='available')created++
     }catch(e){
      result.className='pill blocked'
      result.textContent='Check history'
      const details=el('details')
      details.append(el('summary','Why release stopped'),el('p',e.message))
      result.parentElement.after(details)
      for(const next of selected.slice(index+1)){
       next.result.textContent='Not attempted'
      }
      break
     }
    }
    progress.textContent=created+' of '+selected.length+' links confirmed available.'+(created<selected.length?' Check placement history before continuing.':'')
    await refresh(asset.id,cut.id,'placements')
   }finally{close.disabled=false;modal.removeEventListener('cancel',stop)}
   return close
  },{title:cut.hook,detail:'Create additional links for this version. Earlier links stay unchanged. Update each destination with its new link.'})
  for(const p of targets){
   const label=el('label','','target'),input=el('input'),result=status(p.reason?'blocked':'ready')
   input.type='checkbox';input.checked=!p.reason;input.disabled=!!p.reason
   result.setAttribute('role','status')
   label.append(input,el('strong',p.destination+' · '+p.controller),result,el('small',change(p,cut)+' · '+(p.reason||format(cut))))
   modal.querySelector('.fields').append(label);rows.push({input,p,result})
  }
 },'primary')
 launch.disabled=!ready.length
 return launch
}
export function pending(ctx){
 const {targets,cut}=ctx
 const list=box('pending')
 const blocked=targets.filter(t=>t.reason).length
 list.append(el('p',count(targets.length)+' · '+(targets.length-blocked)+' ready · '+blocked+' blocked'))
 if(!cut.allowed)list.append(go('Check recorded terms','rights',ctx.asset,cut))
 for(const t of targets){
  const row=box('row')
  row.append(el('strong',t.destination),status(t.reason?'blocked':'ready'),el('small',t.controller+' · '+change(t,cut)))
  if(t.reason&&cut.allowed)row.append(el('p',t.reason))
  list.append(row)
 }
 return list
}
export function fixes({data,asset,cut,refresh}){
 const area=box('tools')
 const people=data.grants.filter(g=>cut.recordedGrants.includes(g.id))
 const another=data.cuts.filter(c=>c.allowed&&c.id!==cut.id&&c.use.assetIds.every(id=>cut.use.assetIds.includes(id))&&
  ['channel','publisher','purpose','audience','territory'].every(k=>c.use[k]===cut.use[k]))
 for(const g of people){
  const alt=another.find(c=>!data.grants.some(p=>p.holder===g.holder&&c.use.assetIds.includes(p.assetId)))
  if(alt)area.append(button('Use cut without '+g.holder,()=>{
   const clips=cut.manifest?.uses.filter(u=>cut.manifest.sources[u.source]?.revision===g.assetId&&u.role!=='font')||[]
   const timing=clips.map(u=>u.timeline.startMs/1000+'–'+u.timeline.endMs/1000+'s').join(', ')
   ask('Compare cuts',[],'Open alternate cut',()=>{
    location.assign(go('','edit',{id:alt.use.assetIds[0]},alt).href)
   },{title:alt.hook,detail:'This version omits '+g.holder+' · '+(data.assets.find(a=>a.id===g.assetId)?.name||g.assetId)+(timing?' ('+timing+')':'')+'. Compare the full preview before sharing. Existing links stay unchanged.'})
  }))
  if(g.custody)area.append(el('p','Ask '+g.holder+' to widen the permitted use. The existing grant stays unchanged.'),
   button('Prepare new permission request',()=>collect(refresh,g.holder)))
 }
 if(!area.childElementCount)area.append(go('Check recorded terms','rights',asset,cut))
 return area
}
