import {el,button} from './forms.js'
import {cutDialog} from './create-version.js'
import {pictureSummary} from './picture-framing.js'
import {box,go,menu,status,count} from './controls.js'
import {showUses,format,cutLabel} from './placements.js'
import {canBeStep,tour,walkthroughs} from './production.js'
import {recordingDialog} from './recording.js'
import {preview} from './player.js'
import {plain} from './reasons.js'
import {about} from './customers.js'
import {when,where} from './dates.js'
import {deliveryMenu,pending,fixes} from './release.js'

function changeCut(ctx,c){
 const {asset,data,refresh}=ctx
 const grant=data.grants.find(g=>g.assetId===asset.id&&(!c||c.recordedGrants.includes(g.id)))
 const dialog={'image/png':cutDialog,'image/jpeg':cutDialog,'video/webm':recordingDialog,'video/mp4':recordingDialog}[asset.mime]
 if(!grant||['customer','unverified'].includes(asset.origin)||!dialog||asset.source.startsWith('proof:')||c?.manifest)return null
 return button(c?'Edit as new version':'Create version',()=>dialog(asset,grant,refresh,data.briefs.find(b=>b.id===(c||ctx.cut||ctx.cuts[0])?.briefId),c,data))
}
export function versions({asset,cuts,cut,placements}){
 const items=[go('Private original','edit',asset)]
 for(const c of cuts){
  const item=go('','edit',asset,c)
  item.append(cutLabel('strong',c,cuts),el('small',format(c)+' · '+count(placements.filter(p=>p.cutId===c.id).length)))
  if(c.id===cut?.id)item.setAttribute('aria-current','true')
  items.push(item)
 }
 const choose=menu('Choose a version',items,(cut?'Cut '+cut.id.slice(0,8):'Versions · '+cuts.length)+' ▾')
 choose.classList.add('versions')
 return choose
}
function sources({cut,asset,data}){
 const card=box('card')
 if(data.assets.length>1){
  const label=el('label','Switch source'),select=el('select')
  for(const a of data.assets)select.add(new Option(a.name,a.id))
  select.value=asset.id
  select.onchange=()=>location.assign(go('','edit',{id:select.value}).href)
  label.append(select);card.append(label)
 }
 card.append(el('h2',cut?'Sources in this cut':'Sources'))
 for(const id of cut?.use.assetIds||[asset.id]){
  const a=data.assets.find(a=>a.id===id)
  if(!a){card.append(el('p','Source unavailable'));continue}
  const item=go('','edit',a,null,'row')
  item.append(el('strong',a.name),el('small',about(a)))
  const more=el('details')
  more.append(el('summary','Source details'),el('p',a.source),el('p',when(a.createdAt)+' · SHA-256 '+a.digest))
  const proof=a.provenance
  if(proof.kind==='product-capture')more.append(el('p','Verified take '+proof.takeId+' · Step '+proof.stepId))
  if(proof.kind==='generation')more.append(el('p','Verified generation · Job '+proof.jobId))
  if(a.capturedAt)more.append(el('p','Captured · '+when(a.capturedAt)))
  card.append(item,more)
 }
 card.append(go('Use rights','rights',asset,cut,'row'))
 return card
}
function restriction(data,cut){
 const details=el('details')
 const reasons=data.grants.filter(g=>cut.recordedGrants.includes(g.id)).flatMap(g=>
  g.withdrawals.filter(w=>['*',cut.use.channel].includes(w.channel)&&Date.parse(w.at)<=Date.now()).map(w=>w.reason.startsWith('Participant withdrew')?'The customer took this back':w.reason))
 const summary=[...new Set(reasons)].join(' · ')||'Why this use is restricted'
 details.append(el('summary',summary))
 for(const reason of plain(cut.reasons))details.append(el('p',reason,'sub'))
 return details
}
function destinations(ctx){
 const {asset,cuts,placements,targets}=ctx
 const card=box('card')
 card.append(el('h2','Destinations'))
 if(!cuts.length)card.append(el('p','No versions yet.'),go('Versions','variants',asset))
 for(const c of cuts){
  const group=box('destination'),d=el('details'),summary=el('summary')
  const rows=placements.filter(p=>p.cutId===c.id)
  const label=el('span')
  label.append(cutLabel('strong',c,cuts),el('small',format(c)+' · '+count(rows.length)))
  summary.append(label)
  if(!c.allowed)summary.append(status('blocked'))
  else if(!rows.length)summary.append(status(c.managedIssue?'check scope':'unplaced'))
  else if(rows.every(p=>p.status===rows[0].status))summary.append(status(rows[0].status))
  else summary.append(status('mixed'))
  d.append(summary,go('Open cut','edit',asset,c))
  if(c.managedIssue)d.append(el('p',c.managedIssue))
  if(c===ctx.cut)group.setAttribute('aria-current','true')
  for(const p of rows){
   const a=go(p.destination,'placements',asset,c,'row')
   a.append(status(p.status));d.append(a)
  }
  group.append(d)
  if(c.allowed)group.append(deliveryMenu(ctx,c))
  else{
   d.open=true
   d.append(restriction(ctx.data,c),fixes({...ctx,cut:c}))
  }
  card.append(group)
 }
 if(targets.length)card.append(el('h3','New links'),pending(ctx))
 return card
}
export function edit(ctx){
 const {asset,cut,placements}=ctx
 const layout=box('edit'),left=box('canvas'),right=box('stack')
 left.append(preview(asset,cut))
 if(cut){
  const details=el('details','','caption')
  details.append(el('summary',[format(cut),cut.cta].filter(Boolean).join(' · ')),el('p','Cut '+cut.id),
   el('p','Grant · '+cut.recordedGrants.join(', ')),el('p','SHA-256 '+cut.digest))
  if(cut.disclosure)details.append(el('p',cut.disclosure))
  left.append(details)
  if(!cut.allowed)left.append(restriction(ctx.data,cut))
 }
 const card=box('card')
 const rows=placements.filter(p=>!cut||p.cutId===cut.id)
 card.append(el('h2',(cut?'Where this version went':'Everywhere it went')+' · '+rows.length))
 for(const p of rows){
  const a=go(p.destination,'placements',asset,cut,'row')
  a.append(status(p.status),el('small',p.controller+' · '+where(p.channel)));card.append(a)
 }
 if(!rows.length)card.append(el('p','No placements recorded.'))
 right.append(destinations(ctx),sources(ctx),card)
 layout.append(left,right)
 return layout
}
export function variants(ctx){
 const {asset,cuts,data,placements}=ctx
 const list=box('stack'),grid=box('comparison'),actions=box('tools')
 const make=changeCut(ctx)
 if(make)actions.append(make)
 else actions.append(go('Check recorded terms','rights',asset,ctx.cut))
 for(const c of cuts){
  const card=box('card'),head=box('line')
  head.append(go(format(c),'edit',asset,c))
  if(c.allowed)head.append(deliveryMenu(ctx,c))
  card.append(head,preview(asset,c,true),el('h2',c.hook),...c.cta?[el('p',c.cta)]:[],el('small','Cut '+c.id))
  if(!c.manifest&&asset.mime.startsWith('image/'))card.append(el('p',pictureSummary(c),'sub'))
  const edit=changeCut(ctx,c)
  if(edit)card.append(edit)
  card.append(el('h3','Sources'))
  for(const id of c.use.assetIds)card.append(el('p',data.assets.find(a=>a.id===id)?.name||'Source unavailable'))
  for(const p of placements.filter(p=>p.cutId===c.id)){
   const row=go(p.destination,'placements',asset,c,'row')
   row.append(status(p.status));card.append(row)
  }
  if(canBeStep(c))card.append(button('Walkthrough',()=>tour(c,ctx)))
  if(!c.allowed)card.append(restriction(data,c),fixes({...ctx,cut:c}))
  grid.append(card)
 }
 if(!cuts.length)grid.append(el('p',make?'Create your first channel asset.':'A version needs a picture or video your company made, and a recorded permission for it.'))
 list.append(actions,grid)
 return list
}
export function ledger(ctx){
 const {placements,cuts,cut,asset,refresh}=ctx
 const list=box('uses'),section=el('section')
 if(cut)list.append(go('Everywhere it went · '+placements.length,'placements',asset))
 if(ctx.targets.length)list.append(el('h2','New links'),pending(ctx))
 const pictures=walkthroughs(list,ctx)
 showUses(section,placements,cuts,ctx,()=>refresh(asset?.id,cut?.id),pictures)
 list.append(section)
 // The studio reads placements after the browser first looks for the fragment.
 if(location.hash.startsWith('#placement-'))queueMicrotask(()=>{
  const row=document.getElementById(location.hash.slice(1))
  if(!row)return
  row.focus({preventScroll:true})
  row.scrollIntoView()
 })
 return list
}
