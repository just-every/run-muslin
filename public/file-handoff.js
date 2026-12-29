import {where} from './dates.js'
import {call,button,el} from './forms.js'
import {plain} from './reasons.js'

export const format=cut=>where(cut.use.channel)+' · '+(cut.format==='contribution'?'page':cut.format)
// Check the name on the response or placement. Neither an ID nor a matching digest tells us what an older file was called.
export function issuedFilename(cut,{id,filename}){
 if(!cut||typeof filename!=='string')return
 const parts=/^([a-zA-Z0-9_.-]+)-([a-f0-9]{40})\.(png|mp4|html)$/.exec(filename)
 if(!parts||parts[1]!==cut.id||parts[2]!==id)return
 const type=cut.mime??'image/png'
 if(parts[3]==='png'&&type==='image/png')return filename
 if(parts[3]==='mp4'&&type==='video/mp4')return filename
 if(parts[3]==='html'&&typeof type==='string'&&type.startsWith('text/html'))return filename
}

// Treat ambiguous records like missing records. Two downloads of one cut are separate choices.
function byUniqueId(rows){
 const found=new Map()
 for(const row of rows)found.set(row.id,found.has(row.id)?null:row)
 return found
}
// Studio decides the current status and permitted use. Also match the specific copy the editor saw.
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
function downloadIssue(p,version,grants,choice){
 if(p?.kind!=='download'||p.deliveryId||!p.id||!p.cutId)return 'Could not match this download.'
 if(!p.status)return 'Check the placement status.'
 if(p.status!=='delivered')return ['Delivered → '+p.status,...plain(p.reasons??[])].join(' · ')
 if(p.removal||p.request)return 'Check the removal record.'
 if(!version?.use||version.id!==p.cutId)return 'Could not match the cut.'
 if(version.allowed!==true)return plain(version.reasons??[]).join(' ')||'This use is restricted.'
 if(!/^[a-f0-9]{64}$/i.test(p.digest)||p.digest!==version.digest)return 'The file digest does not match the cut.'
 if(!issuedFilename(version,p))return 'Could not verify the issued filename. Check the file with its custodian.'
 if(choice){
  const {p:before,version:cut}=choice
  if(p.destination!==before.destination||p.controller!==before.controller)return 'The destination or custodian changed.'
  if(p.filename!==before.filename||p.digest!==before.digest||version.format!==cut.format||version.mime!==cut.mime)return 'The file changed.'
  if(!same(p.use,before.use)||!same(p.grantIds,before.grantIds))return 'The use or recorded permissions changed.'
 }
 if(p.channel!==version.use.channel||!same(p.use,version.use)||
  !p.grantIds?.length||!same(p.grantIds,version.recordedGrants))
  return 'The recorded use or permissions do not match the cut.'
 if(!p.destination||!p.controller||!p.grantIds.every(id=>{
  const pairs=grants.get(id)?.handoffs
  return Array.isArray(pairs)&&pairs.includes(p.destination+'/'+p.controller)
 }))
  return 'Check permission for this destination and custodian.'
}
function checkDownloads({placements,cuts,grants},selection){
 const places=byUniqueId(placements),versions=byUniqueId(cuts),terms=byUniqueId(grants)
 return selection.map(choice=>{
  const p=places.get(choice.p.id),version=versions.get(choice.p.cutId)
  return {p,version,choice,issue:downloadIssue(p,version,terms,choice)}
 })
}

// List only the facts needed to match a file. Keep private notes and removal evidence in Studio.
function fileList(checked){
 const line=value=>value.replace(/[\r\n\u2028\u2029]+/g,' ')
 const entries=checked.map(({p,version})=>[
  line(format(version))+' · Cut '+p.cutId,p.filename,'Placement '+p.id,
  'Destination '+line(p.destination)+' · Custodian '+line(p.controller),'SHA-256 '+p.digest
 ].join('\n'))
 return 'File handoff snapshot · '+new Date().toISOString()+'\nRecheck each placement and permission in Studio. Match each file to its SHA-256 before use. This list proves neither approval nor delivery.\n\n'+entries.join('\n\n')
}

// Only show the controls if this view has a download that can be selected.
export function fileHandoff(panel,cut,grants=[]){
 const terms=byUniqueId(grants)
 let include
 return (row,p,version,update)=>{
  if(downloadIssue(p,version,terms))return
  include??=selectionPanel(panel,cut)
  row.append(include(p,version,update))
 }
}

function selectionPanel(panel,cut){
 const chosen=new Map(),review=el('ol','','handoff-review'),changes=el('div','','handoff-changes')
 const list=el('textarea','','handoff-files'),tools=el('div','','tools'),message=el('span','','sub')
 let active
 function clear(){
  active?.abort()
  list.oncopy=null
  list.value=''
  list.hidden=true
  copy.disabled=!chosen.size
 }
 function showSelection(){
  clear()
  changes.replaceChildren()
  review.replaceChildren(...[...chosen.values()].map(({item})=>item))
  message.textContent=chosen.size+' selected'
 }
 function stopHandoff(blocked){
  const warnings=[]
  for(const {choice,p,issue} of blocked){
   choice.update(p,issue)
   chosen.delete(choice.p.id)
   const warning=el('div')
   warning.append(el('strong','Left out · '+choice.title),el('p',choice.ids,'sub'),el('p',issue))
   warnings.push(warning)
  }
  showSelection()
  changes.append(...warnings)
  message.textContent='Nothing copied. Discard any earlier list. '+(chosen.size?
   'Review the remaining selection before copying again.':'No downloads remain selected.')
 }
 const copy=button('Copy handoff',async()=>{
  if(copy.disabled||!panel.isConnected)return
  clear()
  active=new AbortController()
  const {signal}=active,selection=[...chosen.values()]
  const current=()=>!signal.aborted&&panel.isConnected
  // Another window can take focus while Studio stays visible. Drop late replies and manual text on either exit.
  function leave(){
   clear()
   message.textContent='Check the selection again with Copy handoff.'
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden)leave()},{signal})
  document.defaultView.addEventListener('blur',leave,{signal})
  copy.disabled=true
  message.textContent='Checking '+chosen.size+' with Studio…'
  let text
  try{
   const fresh=await call('studio')
   if(!current())return
   const checked=checkDownloads(fresh,selection),blocked=checked.filter(file=>file.issue)
   if(blocked.length)return stopHandoff(blocked)
   text=fileList(checked)
  }catch{
   if(current()){
    clear()
    message.textContent='Nothing copied. Could not check Studio. Check your connection and access, then try again. Discard any earlier list.'
   }
   return
  }
  try{
   await navigator.clipboard.writeText(text)
   if(current()){
    clear()
    message.textContent='File list copied. Check current permission and file hashes before use.'
   }
  }catch{
   if(!current())return
   copy.disabled=false
   list.value=text
   list.hidden=false
   list.focus()
   list.select()
   // Let the browser finish a manual copy before clearing the field. Hiding on blur can move a checkbox mid-click.
   list.oncopy=()=>setTimeout(()=>{
    if(!current())return
    clear()
    message.textContent='Use Copy handoff to check the selection again.'
   },0)
   message.textContent='Clipboard unavailable. Copy the selected list by hand now.'
  }
 })
 copy.disabled=list.hidden=true
 list.readOnly=true
 list.setAttribute('aria-label','Files for handoff')
 message.setAttribute('role','status')
 changes.setAttribute('role','alert')
 tools.append(copy,message)
 panel.className='card'
 panel.append(el('h3','File handoff'),el('p',(cut?'For several cuts, open Everywhere it went first. ':'')+
  'Tick only the approved downloads. Copy handoff checks every selection, including hidden rows. It copies text only. Verify current permission and file hashes before use.'),review,tools,changes,list)
 return (p,version,update)=>{
  const label=el('label','Include in handoff','tick'),check=el('input')
  const title=format(version)+' · '+p.destination+' · '+p.controller
  const ids='Cut '+p.cutId+' · Placement '+p.id
  check.type='checkbox'
  check.setAttribute('aria-label','Include in handoff · '+title+' · '+ids)
  check.onchange=()=>{
   if(check.checked){
    const item=el('li'),omit=button('Leave out',()=>{check.checked=false;check.onchange()})
    omit.setAttribute('aria-label','Leave out · '+title+' · '+ids)
    item.append(omit,el('strong',title),el('p',ids,'sub'))
    chosen.set(p.id,{p,version,update,item,title,ids})
   }else chosen.delete(p.id)
   showSelection()
  }
  label.append(check)
  return label
 }
}
