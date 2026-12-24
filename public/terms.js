import {el,ask,call,button,grantDialog,notice} from './forms.js'
import {box,menu,go,status} from './controls.js'
import {about} from './customers.js'
import {choices,edits,lastDay,when,where} from './dates.js'
export function privateBriefs(briefs){
 const section=el('section','','briefs')
 section.append(el('h2','Private briefs'))
 for(const brief of briefs){
  const item=el('details'),summary=el('summary'),fields=el('dl')
  item.dataset.evidence='brief:'+brief.id
  summary.append(el('strong',brief.product),el('span',brief.brand),el('small','Brief ID '+brief.id,'brief-id'))
  for(const [key,label] of [
   ['hook','Headline'],['cta','Call to action'],['colour','Brand colour'],
   ['audience','Audience'],['purpose','Purpose'],['channel','Channel'],
   ['destination','Destination'],['claimEvidence','Claim evidence']
  ]){
   const field=el('div','',key)
   field.append(el('dt',label),el('dd',key==='channel'?where(brief[key]):brief[key]))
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
 const last=grant.endsAt?lastDay(new Date(grant.endsAt).toISOString()):grant.custody&&'No end date'
 for(const [label,value,style] of [
  ['Publisher',grant.publishers],['Audience',grant.audiences],['Purpose',grant.purposes],
  ['Territory',grant.territories],['Permitted edits',grant.edits.map(edit=>edits[edit]??edit)],
  // A customer is never asked for these two.
  ...grant.custody?[]:[['Revision',grant.revision],['Managed placements',grant.placements]],
  ['Copies to destination/recipient',grant.handoffs],
  ['Starts',grant.startsAt&&when(grant.startsAt),period],['Last day',last,period],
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
function showGrant(grant,asset,refresh){
 const panel=box('grant')
 const active=grant.channels.filter(ch=>!grant.withdrawals.some(w=>w.channel===ch||w.channel==='*'))
 const reference=box('grant-reference')
 reference.id='grant-'+grant.id
 const ids=el('details')
 ids.append(el('summary','IDs to compare'),el('p','Grant · '+grant.id,'sub'))
 if(grant.custody){
  const story=go('Open their story','stories')
  story.href+='&request='+encodeURIComponent(grant.custody.requestId)
  ids.append(el('p','Evidence · '+grant.evidence,'sub'))
  reference.append(el('p','Evidence · What they answered or wrote to you'),story,ids)
 }else reference.append(el('p','Evidence · '+grant.evidence),ids)
 panel.append(el('strong',grant.holder),el('p',active.length?'Recorded channels · '+active.map(where).join(' · '):'Withdrawn'),el('div',grant.terms,'terms'),
  el('p','Recorded · '+when(grant.recordedAt),'sub'),recordedLimits(grant))
 for(const w of grant.withdrawals)panel.append(el('p',where(w.channel)+' withdrawn · '+when(w.at)+' · '+(w.reason.startsWith('Participant withdrew')?'The customer took this back':w.reason),'sub'))
 panel.append(reference)
 if(!active.length)return panel
 const restrict=button('Restrict use',()=>ask('Restrict use',[
  ['channel','Channel','',choices(active)],['reason','Reason and evidence','','textarea']
 ],'Apply restriction',async input=>{
  const result=await call('rights.record_withdrawal',{...input,grantId:grant.id})
  await refresh(asset.id)
  notice.textContent=result.affected.length+' affected placements. Check Known placements for each copy.'
 },{title:asset.name,detail:grant.holder,reference,opener:restrict}))
 restrict.setAttribute('aria-describedby',reference.id)
 const options=menu('Permission options',[restrict])
 options.firstChild.setAttribute('aria-describedby',reference.id)
 panel.append(options)
 return panel
}
export function rights({asset,cut,data,refresh}){
 const layout=box('rights split'),list=box('card'),terms=box('card')
 list.append(el('h2','Use rights'))
 const sources=cut?data.assets.filter(a=>cut.use.assetIds.includes(a.id)):[asset]
 const grants=data.grants.filter(g=>g.assetId===asset.id)
 for(const source of sources){
  const a=go(source.name,'rights',source,cut,'row')
  if(source.id===asset.id)a.setAttribute('aria-current','true')
  a.append(el('small',about(source)));list.append(a)
 }
 list.append(el('h3','Known placements'))
 const places=data.placements.filter(p=>p.use.assetIds.includes(asset.id))
 if(!places.length)list.append(el('p','No placements recorded for this source.'))
 for(const p of places){
  const row=go(where(p.channel)+' · '+p.destination,'placements',asset,data.cuts.find(c=>c.id===p.cutId),'row')
  row.append(status(p.status))
  if(places.some(q=>q.destination===p.destination&&q.cutId!==p.cutId))row.append(el('small','Cut '+p.cutId.slice(0,8)))
  list.append(row)
 }
 const title=box('line')
 title.append(el('h2','Recorded terms'))
 if(asset.origin!=='customer'&&!asset.source.startsWith('proof:'))title.append(menu('Rights options',[button('Record permission',()=>grantDialog(asset,refresh))]))
 terms.append(title,...asset.customer?[]:[el('p',asset.rightsRef)])
 if(!grants.length)terms.append(el('p',asset.origin==='customer'||asset.source.startsWith('proof:')?'Check participant permission in Stories.':'Private until you record permission.'))
 for(const grant of grants)terms.append(showGrant(grant,asset,refresh))
 layout.append(list,terms)
 return layout
}
