// Keep the original controls mounted throughout. Only review exposes a submitter.
export function guide(form,subject,steps,make,button,confirm){
 const fields=form.querySelector('.fields'),submit=form.querySelector('[type=submit]')
 const path=make('ol','','path'),review=make('section','','review'),buttons=make('div','','navigation')
 const caption=make('p',subject,'subject'),error=form.querySelector('[role=alert]')
 let controls,labels,starts
 // A part that repeats has a legend, and its fields are named after it.
 function read(){
  controls=[...fields.querySelectorAll('input,select,textarea')]
  labels=controls.map(input=>[input.closest('fieldset')?.querySelector('legend').textContent,input.labels[0].firstChild.textContent].filter(Boolean).join(': '))
  // The first of the repeated parts can be the one that went. The next one takes its place.
  starts=steps.map(([,name],i)=>{const at=controls.findIndex(input=>input.name===name);return at<0&&starts?starts[i]:at})
 }
 read()
 const said=input=>input.type==='checkbox'?input.disabled?'Finished':input.checked?'Yes':'No':input.tagName==='SELECT'?input.selectedOptions[0].text:input.value
 const group=i=>starts.findLastIndex(start=>start<=i)
 const last=steps.length
 let current=0,reviewed=false
 const back=button('Back',()=>display(current-1))
 const next=button('Continue',()=>display(current+1),'primary')
 for(const [i,name] of [...steps.map(([label])=>label),'Review'].entries()){
  const part=make('li')
  part.append(make('b',name))
  part.append(make('span',(i+1)+' of '+(last+1)))
  path.append(part)
 }
 form.classList.add('guided')
 form.querySelector('.task-head').after(caption,path)
 fields.after(review)
 buttons.append(back,next,submit)
 form.append(buttons)
 form.noValidate=true

 function problem(input){
  if(!input.validity.valid)return input.validationMessage
  if(input.required&&!input.value.trim())return 'Enter a value.'
  if(['channels','publishers','purposes','territories','audiences','edits','placements','handoffs'].includes(input.name)&&input.value.trim()){
   const entries=input.value.split(',')
   if(entries.some(s=>!s.trim()))return 'Remove the extra comma or fill in the missing entry.'
   if(entries.length>60)return 'Use up to 60 entries.'
   if(entries.some(s=>s.trim().length>512))return 'Keep each entry to 512 characters or fewer.'
  }
  return ''
 }
 function feedback(input,i){
  const label=input.labels[0],issue=problem(input)
  label.querySelector('.issue')?.remove()
  if(!issue){
   input.removeAttribute('aria-label')
   input.removeAttribute('aria-invalid')
   if(input.dataset.note)input.setAttribute('aria-describedby',input.dataset.note)
   else input.removeAttribute('aria-describedby')
   return ''
  }
  const note=make('span',issue,'issue')
  note.id='field-error-'+input.name
  label.append(note)
  input.setAttribute('aria-label',labels[i])
  input.setAttribute('aria-invalid','true')
  input.setAttribute('aria-describedby',[note.id,input.dataset.note].filter(Boolean).join(' '))
  return issue
 }
 function summarize(){
  reviewed=true
  let firstError
  for(const [i,input] of controls.entries()){
   const issue=feedback(input,i)
   const row=make('div'),edit=button('Edit',()=>display(group(i),i))
   edit.setAttribute('aria-label','Edit '+labels[i])
   row.append(make('strong',labels[i]),edit)
   if(issue){
    firstError??=edit
    const note=make('p',issue,'issue')
    note.id='review-error-'+input.name
    edit.setAttribute('aria-describedby',note.id)
    row.append(note)
   }
   if(input.value||!issue)row.append(make('div',said(input)||input.dataset.empty||'No entry'))
   // Allowed, but not what most people want. This is the last look before it is saved.
   if(!issue&&input.dataset.warning)row.append(make('p',input.dataset.warning,'warned'))
   review.append(row)
  }
  submit.disabled=!!firstError||!!confirm
  if(confirm&&!firstError){
   const row=make('section','','shapes')
   const label=make('label',confirm),check=make('input')
   check.type='checkbox'
   check.onchange=()=>{submit.disabled=!check.checked}
   label.append(check)
   row.append(label)
   review.append(row)
  }
  review.scrollTop=0
  const target=firstError||review.querySelector('button')
  target.focus({preventScroll:true})
  if(firstError)firstError.parentElement.scrollIntoView({block:'start',container:'nearest'})
 }
 function display(step,index=starts[step]){
  current=step
  const final=step===last
  error.textContent=''
  for(const [i,item] of [...path.children].entries()){
   item.classList.toggle('reached',i<=step)
   if(i===step)item.setAttribute('aria-current','step')
   else item.removeAttribute('aria-current')
  }
  controls.forEach((input,i)=>{input.labels[0].hidden=group(i)!==step})
  for(const part of fields.querySelectorAll(':scope>div:has(label)'))part.hidden=!part.querySelector('label:not([hidden])')
  // Text without a field says itself which step it belongs to.
  for(const part of fields.querySelectorAll(':scope>[data-step]'))part.hidden=+part.dataset.step!==step
  fields.hidden=final
  // Each Edit button also names its field. Keep those buttons only on Review.
  review.replaceChildren()
  review.hidden=!final
  back.hidden=step===0
  next.hidden=final
  next.textContent=step===last-1?'Review':'Continue'
  submit.hidden=!final
  caption.scrollTop=caption.scrollHeight
  if(final)summarize()
  else{
   fields.scrollTop=0
   const input=controls[index]
   input.focus({preventScroll:true})
   input.labels[0].scrollIntoView({block:'nearest',container:'nearest'})
  }
 }
 form.onkeydown=e=>{
  if(e.key==='Enter'&&e.target.tagName==='INPUT')e.preventDefault()
 }
 form.oninput=({target})=>{
  if(reviewed&&controls.includes(target))feedback(target,controls.indexOf(target))
 }
 const show=()=>display(confirm?last:0)
 /** Fields came or went. `input` is where the person goes on. */
 const changed=input=>{
  // A late result can arrive after the form has opened for another task.
  if(!form.contains(review))return
  const top=fields.scrollTop
  read()
  display(current,input?controls.indexOf(input):undefined)
  fields.scrollTop=top
  input?.labels[0].scrollIntoView({block:'nearest',container:'nearest'})
 }
 const ready=event=>current===last&&event.submitter===submit&&!controls.some(problem)
 function done(){
  form.classList.remove('guided')
  fields.hidden=false
  form.noValidate=false
  form.onkeydown=form.oninput=null
  form.append(submit)
  caption.remove();path.remove();review.remove();buttons.remove()
 }
 return {show,ready,done,changed}
}
