import assert from 'node:assert/strict'

// Only the DOM used by showUses and the studio form. Keep the real buttons,
// dialog submit handler and JSON calls, with the latter going to local SQLite.
class Element {
 constructor(tag){this.tagName=tag.toUpperCase()}
 dataset={}
 children=[]
 get firstChild(){return this.children[0]}
 get lastChild(){return this.children.at(-1)}
 append(...items){
  for(const item of items)if(item instanceof Element)item.parentElement=this
  this.children.push(...items)
 }
 replaceChildren(...items){
  for(const c of this.children)if(c instanceof Element)c.parentElement=null
  this.children=[]
  this.append(...items)
 }
 replaceWith(item){
  const parent=this.parentElement
  parent.replaceChildren(...parent.children.map(c=>c===this?item:c))
 }
 get isConnected(){return this.tagName==='BODY'||!!this.parentElement?.isConnected}
 set textContent(text){this.replaceChildren(text)}
 get textContent(){return this.children.map(c=>c.textContent??c).join('')}
 setAttribute(name,value){this[name]=value}
 removeAttribute(name){delete this[name]}
 addEventListener(){}
 showModal(){this.open=true}
 close(){this.open=false}
 focus(){}
 querySelectorAll(tags){
  const matches=tags.split(',')
  return this.children.filter(c=>c instanceof Element).flatMap(c=>{
   const nested=c.querySelectorAll(tags)
   return matches.includes(c.tagName.toLowerCase())?[c,...nested]:nested
  })
 }
 querySelector(tags){return this.querySelectorAll(tags)[0]}
}
const action=(row,name)=>row.querySelectorAll('button').find(b=>b.textContent===name)
function checkCopy(element,p){
 for(const value of [p.destination,p.controller,p.url,p.campaignId,'utm_source=desk','utm_content='+p.utm.utm_content,p.id,p.cutId])
  assert.ok(element.textContent.includes(value),'Missing '+value+' in '+element.textContent)
}
function open(row,name,p){
 const button=action(row,name)
 assert.ok(button['aria-label'].includes(p.id)&&button['aria-label'].includes(p.utm.utm_content))
 button.onclick()
}
async function ledgerPage(t,studio,reads){
 const [body,modal,form,fields,submit,error]=['body','dialog','form','div','button','p'].map(tag=>new Element(tag))
 const nodes={h2:new Element('h2'),dialog:modal,form,'.fields':fields,'[type=submit]':submit,'[role=alert]':error}
 form.querySelector=modal.querySelector=key=>nodes[key]??new Element('div')
 const document={body,defaultView:new EventTarget(),createElement:tag=>new Element(tag),querySelector:form.querySelector,addEventListener(){}}
 const writes=[]
 for(const [key,value] of Object.entries({document,Element,
  FormData:class {constructor(){return fields.querySelectorAll('textarea').map(input=>[input.name,input.value])}},
  fetch:async(path,{body})=>{
   const input=JSON.parse(body)
   if(reads&&path==='/api/studio/studio'){
    reads.push(input)
    return Response.json(await studio('studio',input))
   }
   assert.match(path,/^\/api\/studio\/placement\.(record|reconcile)$/)
   writes.push(input)
   return Response.json(await studio(path.split('/').at(-1),input))
  }})){
  const original=globalThis[key]
  globalThis[key]=value
  t.after(()=>{if(original===undefined)delete globalThis[key];else globalThis[key]=original})
 }
 const {showUses}=await import('../public/placements.js')
 const list=new Element('section')
 body.append(list)
 return {body,modal,form,fields,submit,error,nodes,writes,showUses,list}
}
export async function checkFileHandoff(t,data,first,corrected,portrait,studio){
 const reads=[]
 const {list,showUses,writes,fields,modal}=await ledgerPage(t,studio,reads)
 const {deliveryMenu}=await import('../public/release.js')
 const cropFacts=element=>assert.deepEqual(element.textContent.match(/[\d.]+%/g),
  ['x','y','width','height'].map(key=>corrected.cut.crop[key]*100+'%'))
 const menu=deliveryMenu({cuts:data.cuts},data.cuts.find(c=>c.id===corrected.cut.id))
 action(menu,'Download').onclick()
 for(const fact of [corrected.cut.id,corrected.cut.format,corrected.cut.width+' × '+corrected.cut.height])
  assert.ok(fields.textContent.includes(fact))
 cropFacts(fields)
 modal.close()

 showUses(list,data.placements,data.cuts,{data})
 const row=file=>list.children.find(item=>item.id==='placement-'+file.id)
 for(const file of [first,corrected,portrait]){
  const item=row(file)
  assert.ok(item.textContent.includes(file.cut.format))
  assert.ok(item.textContent.includes(file.cut.width+' × '+file.cut.height))
  for(const id of [file.cut.id,file.id]){
   assert.ok(item.textContent.includes(id))
   assert.ok(item.querySelector('input')['aria-label'].includes(id))
  }
  assert.ok(!item.querySelector('input').checked)
 }
 cropFacts(row(corrected))
 const toggle=file=>{
  const box=row(file).querySelector('input')
  box.checked=!box.checked
  box.onchange()
 }
 const copy=action(list,'Copy handoff'),preview=list.querySelector('textarea')
 assert.ok(copy.disabled)
 toggle(portrait)
 toggle(first)
 toggle(first)
 toggle(corrected)
 assert.ok(preview.hidden&&!preview.value)
 assert.deepEqual(reads,[])
 function checkList(text){
  const taken=Date.parse(/\d{4}-\d\d-\d\dT[\d:.]+Z/.exec(text)?.[0])
  assert.ok(Math.abs(Date.now()-taken)<60_000)
  // Each chosen copy has its own entry, in the order chosen, with what the recipient needs to match the file.
  const entries=text.split('\n\n').filter(entry=>entry.includes('.png'))
  assert.equal(entries.length,2)
  for(const [i,{cut,id,name}] of [portrait,corrected].entries())
   for(const fact of [cut.format,cut.id,name,id,'Home','Desk',cut.digest])assert.ok(entries[i].includes(fact),fact)
  for(const other of [first.id,first.cut.id,first.cut.digest])assert.ok(!text.includes(other))
 }
 let copied,selected
 preview.select=()=>{selected=preview.value}
 await copy.onclick()
 assert.deepEqual(reads,[{}])
 assert.ok(!preview.hidden)
 assert.equal(selected,preview.value)
 checkList(selected)
 document.defaultView.dispatchEvent(new Event('blur'))
 assert.ok(preview.hidden&&!preview.value&&!copy.disabled)
 navigator.clipboard={writeText:text=>{copied=text}}
 t.after(()=>{delete navigator.clipboard})
 await copy.onclick()
 assert.deepEqual(reads,[{},{}])
 checkList(copied)
 assert.ok(preview.hidden&&!preview.value)
 // Even ticking the same copy again starts a new selection while Studio is reading.
 copied=undefined
 const pending=copy.onclick()
 assert.ok(copy.disabled)
 toggle(corrected)
 toggle(corrected)
 await pending
 assert.deepEqual(reads,[{},{},{}])
 assert.equal(copied,undefined)
 assert.ok(!copy.disabled&&preview.hidden&&!preview.value)
 toggle(portrait)
 toggle(corrected)
 assert.ok(copy.disabled&&preview.hidden&&!preview.value)
 assert.deepEqual(writes,[])
}
export async function checkLedger(t,studio,cut,feed){
 const {body,modal,form,fields,submit,error,nodes,writes,showUses,list}=await ledgerPage(t,studio)
 const render=(places,refresh=async()=>{})=>{
  showUses(list,places.map(p=>({...p,createdAt:'2026-12-02T12:00:00Z'})),[cut],{cut},refresh)
  return list.children.filter(c=>c.className==='placement')
 }
 async function confirm(){
  await form.onsubmit({preventDefault(){}})
  assert.equal(error.textContent,'')
 }
 const card=colour=>({...feed,utm:{...feed.utm,utm_content:'card-'+colour}})
 const blue=card('blue'),red=card('red')
 const copies=[await studio('placement.record',blue),await studio('placement.record',red)]
 assert.notEqual(copies[0].id,copies[1].id)
 const rows=render(copies)
 for(const [i,p] of copies.entries()){
  const row=rows[i]
  checkCopy(row,p)
  open(row,'Trace placement',p)
  checkCopy(body.children.at(-1),p)
  body.children.at(-1).close()
  open(row,'Record removal',p)
  checkCopy(fields,p)
  const custodianReceipt='Exhibit '+i+' down 2026-12-02'
  fields.querySelector('textarea').value=custodianReceipt
  await confirm()
  assert.deepEqual(writes.at(-1),{placementId:p.id,custodianReceipt})
 }
 const history=()=>studio('placement.find',{url:feed.url})
 const removed=await history()
 const [oldBlue,oldRed]=copies.map(p=>removed.find(r=>r.id===p.id))
 await assert.rejects(studio('placement.record',{...red,repostOf:oldBlue.id}),{status:422})
 // Both a thrown refresh error and one handled inside studio.js leave the row in place.
 let attempts=0
 const rowsDown=render([oldBlue,oldRed],async()=>{if(++attempts===1)throw Error('Offline')})
 for(const [i,p] of [oldBlue,oldRed].entries()){
  const row=rowsDown[i]
  checkCopy(row,p)
  open(row,'Log repost',p)
  checkCopy(fields,p)
  assert.equal(writes.length,2+i)
  await confirm()
  assert.deepEqual(writes.at(-1),{...[blue,red][i],repostOf:p.id})
  const saved=(await history()).find(item=>item.repostOf===p.id)
  assert.equal(saved.status,'delivered')
  assert.ok(!action(row,'Log repost')||action(row,'Log repost').disabled)
  assert.ok(modal.open&&submit.hidden)
  assert.ok(fields.textContent.includes(saved.status))
  checkCopy(fields,saved)
  assert.ok(fields.textContent.includes('Repost of '+p.id))
  assert.ok(row.textContent.includes(saved.id))
  modal.close()
 }
 assert.equal(attempts,2)
 const posted=(await history()).find(p=>p.repostOf===oldBlue.id)

 // Another editor has already retired the repost. Submit a stale view of its parent.
 await studio('placement.reconcile',{placementId:posted.id,custodianReceipt:'Exhibit down 2026-12-03'})
 const [stale]=render([oldBlue],async()=>render(await history()))
 action(stale,'Log repost').onclick()
 await confirm()
 assert.ok(modal.open&&submit.hidden)
 // The receipt gives the state the copy has now, not the one it was logged with.
 assert.ok(fields.textContent.includes('removed')&&!fields.textContent.includes('delivered'))
 checkCopy(fields,posted)
 modal.close()
 assert.deepEqual(writes.at(-1),{...blue,repostOf:oldBlue.id})
 const places=await history()
 assert.equal(places.length,4)
 assert.deepEqual(places.filter(p=>p.status!=='removed').map(p=>p.repostOf),[oldRed.id])
 const [latest,parent]=render([places.find(p=>p.id===posted.id),oldBlue])
 assert.equal(action(parent,'Log repost'),undefined)
 open(latest,'Trace placement',posted)
 checkCopy(body.children.at(-1),posted)
 assert.ok(body.children.at(-1).textContent.includes('Repost of '+oldBlue.id))
 body.children.at(-1).close()
 open(latest,'Log repost',posted)
 checkCopy(fields,posted)
 modal.close()
 assert.equal(writes.length,5)

 // A stale blue repost finishes (including the ledger refresh) while red is being edited.
 const liveRed=places.find(p=>p.repostOf===oldRed.id)
 const [retry,live]=render([oldBlue,liveRed],async()=>render(await history()))
 open(retry,'Log repost',oldBlue)
 const pending=confirm()
 modal.close()
 open(live,'Record removal',liveRed)
 const draft=fields.querySelector('textarea')
 const custodianReceipt='Red down 2026-12-04'
 draft.value=custodianReceipt
 await pending
 assert.ok(retry.textContent.includes(posted.id))
 assert.equal(nodes.h2.textContent,'Record removal')
 assert.equal(fields.querySelector('textarea'),draft)
 assert.equal(draft.value,custodianReceipt)
 checkCopy(fields,liveRed)
 assert.ok(modal.open&&!submit.hidden&&!submit.disabled)
 await confirm()
 assert.deepEqual(writes.at(-1),{placementId:liveRed.id,custodianReceipt})
 assert.equal((await history()).find(p=>p.id===liveRed.id).evidence,custodianReceipt)
 assert.ok(!modal.open)

 // Even reopening the very same action starts a separate submission.
 const {ask}=await import('../public/forms.js')
 const first=Promise.withResolvers(),second=Promise.withResolvers(),current=Promise.withResolvers()
 const start=request=>{
  ask('Record removal',[['note','Confirmation','','textarea']],'Record removal',()=>request.promise)
  return confirm()
 }
 const success=start(first)
 modal.close()
 const failure=start(second)
 modal.close()
 const saving=start(current)
 // Native close events can be delivered after the next dialog opens.
 modal.onclose?.()
 assert.ok(submit.disabled)
 second.reject(Error('Previous request failed'))
 await failure
 assert.ok(modal.open&&submit.disabled)
 first.resolve()
 await success
 assert.ok(modal.open&&submit.disabled)
 current.resolve('Removal recorded')
 await saving
 assert.ok(modal.open&&submit.hidden)
 assert.equal(fields.textContent,'Removal recorded')
 modal.close()
}
