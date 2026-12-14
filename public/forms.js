import {guide} from './steps.js'
export function el(tag, text='', cls=''){
 const element=document.createElement(tag)
 if(text)element.textContent=text
 if(cls)element.className=cls
 return element
}
export function button(label,click,cls=''){
 const b=el('button',label,cls)
 b.type='button'
 b.onclick=click
 return b
}
export async function call(action,input={}){
 const response=await fetch('/api/studio/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)})
 const data=await response.json()
 if(!response.ok)throw Error(data.error||'Studio request failed')
 return data
}
export const modal=document.querySelector('dialog')
export const notice=document.querySelector('#notice')
const form=modal.querySelector('form'),fields=form.querySelector('.fields'),submit=form.querySelector('[type=submit]'),error=form.querySelector('[role=alert]')
form.querySelector('.close').onclick=()=>modal.close()
function inputs(fields,definitions){
 for(const [key,label,initial='',type='text',optional=false] of definitions){
  const wrap=el('label',label+(optional?' (optional)':''))
  const input=el(Array.isArray(type)?'select':type==='textarea'?'textarea':'input')
  if(input.tagName==='SELECT')for(const item of type)input.add(new Option(item,item))
  else if(input.tagName==='INPUT')input.type=type
  input.name=key
  if(initial)input.value=initial
  input.required=!optional
  wrap.append(input)
  fields.append(wrap)
 }
}
export function ask(title,definitions,verb,handle,context){
 form.querySelector('h2').textContent=title
 fields.replaceChildren()
 if(context?.title)fields.append(el('strong',context.title),el('p',context.detail,'sub'))
 if(context?.reference){
  const reference=context.reference.cloneNode(true)
  reference.id='task-reference'
  fields.append(reference)
  modal.setAttribute('aria-describedby',reference.id)
 }else modal.removeAttribute('aria-describedby')
 inputs(fields,definitions)
 submit.textContent=verb
 submit.hidden=false
 error.textContent=''
 const steps=context?.steps&&guide(form,context.subject,context.steps,el,button)
 form.onsubmit=async event=>{
  event.preventDefault()
  if(submit.disabled||submit.hidden||steps&&!steps.ready(event))return
  submit.disabled=true
  error.textContent=''
  try{
   const result=await handle(Object.fromEntries(new FormData(form)))
   steps?.done()
   if(typeof result==='string'){
    fields.replaceChildren(el('pre',result))
    submit.hidden=true
   }else if(!(result instanceof Element)) modal.close()
  }catch(e){error.textContent=e.message}
  finally{submit.disabled=false}
 }
 // Some browsers leave focus on the previous control after a pointer click.
 context?.opener?.focus({preventScroll:true})
 const opener=document.activeElement
 modal.addEventListener('close',()=>{
  steps?.done()
  submit.disabled=false
  // Native focus return precedes the queued close event. Respect the next Tab or selection.
  if(document.activeElement!==document.body)return
  if(opener.isConnected&&opener!==document.body)opener.focus({preventScroll:true})
  else document.querySelector('#desk [aria-pressed=true],#import')?.focus()
 },{once:true})
 modal.showModal()
 if(steps)steps.show()
 else fields.querySelector('input,textarea,select')?.focus()
 modal.scrollTop=0
}
export const channels=['website','organic','paid']
const sourceFields=[
  ['file','Original file','','file'],['origin','Origin','unverified',['company','product','customer','third-party','generated','unverified']],
  ['source','Source URL, capture or file reference'],['rightsRef','Rights reference or outstanding question']
]
async function saveSource(refresh,{file,...input}){
  const bytesBase64=await new Promise((resolve,reject)=>{
   const reader=new FileReader()
   reader.onload=()=>resolve(reader.result.split(',')[1])
   reader.onerror=()=>reject(reader.error)
   reader.readAsDataURL(file)
  })
  const asset=await call('asset.ingest',{...input,bytesBase64,name:file.name,mime:file.type})
  await refresh(asset.id)
}
export function sourceDialog(refresh){
 ask('Add source',sourceFields,'Save privately',values=>saveSource(refresh,values))
}
export function firstSource(refresh){
 const form=el('form','','first-source')
 form.append(el('h1','Add source'),el('p','The original stays private. Record permission before creating a variant.'))
 inputs(form,sourceFields)
 const save=el('button','Save privately','primary'),message=el('p')
 message.setAttribute('role','alert')
 form.append(save,message)
 form.onsubmit=async event=>{
  event.preventDefault()
  if(save.disabled)return
  save.disabled=true
  message.textContent=''
  try{await saveSource(refresh,Object.fromEntries(new FormData(form)))}
  catch(e){message.textContent=e.message}
  finally{save.disabled=false}
 }
 return form
}
export function grantDialog({id:assetId,name},refresh){
 ask('Record permission',[
  ['holder','Rights holder'],['terms','Exact terms','','textarea'],['evidence','Document or evidence reference'],
  ['channels','Channels, such as website, organic'],['publishers','Publisher'],['audiences','Audience'],['purposes','Purpose'],['territories','Territory'],
  ['edits','Permitted edits, such as crop, text'],
  ['placements','Limit managed placements to these names, comma separated','','text',true],
  ['handoffs','Allow copies for destination/recipient pairs, comma separated','','text',true],
  ['endsAt','Expires at 00:00 UTC','','date',true],['disclosure','Disclosure','','text',true],['attribution','Attribution','','text',true]
 ],'Record evidence',async input=>{
  for(const key of ['channels','publishers','audiences','purposes','territories','edits'])input[key]=input[key].split(',').map(s=>s.trim())
  for(const key of ['placements','handoffs']){
   if(input[key].trim()) input[key]=input[key].split(',').map(s=>s.trim())
   else delete input[key]
  }
  await call('rights.record_evidence',{assetId,...input})
  await refresh(assetId)
 },{subject:name,steps:[['Evidence','holder'],['Allowed use','channels'],['Limits and credit','placements']]})
}
export function cutDialog({id:assetId,name},grant,refresh,brief){
 const one=key=>grant[key].find(v=>v!=='*')||''
 ask('Create a channel asset',[
  ['brand','Brand',brief?.brand||one('publishers')],['product','Product',brief?.product],['colour','Brand colour',brief?.colour||'#691948','color'],
  ['hook','Headline',brief?.hook],['cta','Call to action',brief?.cta],['claimEvidence','Claim source',brief?.claimEvidence,'textarea'],
  ['alt','Accessible description'],['format','Shape','landscape',['landscape','square','portrait']],
  ['channel','Channel',one('channels'),[...new Set([...grant.channels.filter(v=>v!=='*'),...channels])]],
  ['publisher','Publisher',one('publishers')],['purpose','Purpose',one('purposes')],['territory','Territory',one('territories')],['audience','Audience',one('audiences')]
 ],'Render PNG',async values=>{
  await call('rights.check',{...values,assetId}).then(result=>{if(!result.allowed)throw Error(result.reasons.join(' · '))})
  const saved=await call('brief.save',values)
  const cut=await call('variant.make',{...values,assetId,briefId:saved.id})
  await refresh(assetId,cut.id)
 },{subject:name,steps:[['Creative','brand'],['Claim and format','claimEvidence'],['Allowed use','publisher']]})
}
