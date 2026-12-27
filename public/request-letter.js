import {el,button,call,modal,inDialog} from './forms.js'
import {when} from './dates.js'
import {copyRequest} from './story-request.js'

const area=()=>modal.querySelector('.fields')
const fail=error=>{modal.querySelector('[role=alert]').textContent=error.message}
const left={sent:'Mailed',not_sent:'Not sent',uncertain:'Unknown whether it left',pending:'Being sent'}

const named=uses=>uses.map(({id})=>'“'+id+'”').join(', ')

/** The private link, to give to the customer by hand. */
function copyLink(url){
 const row=el('div','','copy'),input=el('input'),said=el('span','','sub')
 input.readOnly=true
 input.value=url
 input.setAttribute('aria-label','Private link')
 said.setAttribute('role','status')
 input.onfocus=()=>input.select()
 row.append(input,button('Copy the link',async()=>{
  // A browser can refuse the clipboard. The selected link can still be copied by hand.
  try{await navigator.clipboard.writeText(url);said.textContent='Copied.'}
  catch{input.focus();said.textContent='Press Ctrl+C or ⌘C to copy it.'}
 }),said)
 return row
}

/** Every word of a mail of this link that left, or may have. */
export function sentMail({to,text}){
 const box=el('details')
 box.append(el('summary','Read this mail again'),el('p','To '+to+'. Their private link was in the mail and is left out here.','sub'),el('pre',text))
 return box
}

/** What became of a mail with no clear answer. A person looks in the mail service and says so here. */
function settle(letter,refresh){
 const box=el('div','','settle'),label=el('label','What does your mail service say?'),found=el('select'),where=el('label','Where did you see it?'),note=el('input')
 for(const [value,text] of [['','Choose what you found'],['sent','It was sent'],['not_sent','It was never sent']])found.add(new Option(text,value))
 note.placeholder='For example: the list of sent mail in our mail service'
 note.maxLength=400
 label.append(found);where.append(note)
 const save=button('Save what I found',async()=>{
  if(!found.value||!note.value.trim()){fail(Error('Choose what you found and say where you saw it.'));return}
  save.disabled=true
  try{
   const {state}=await call('proof.request.reconcile',{requestId:letter.requestId,attemptId:letter.stop.attemptId,key:'found-'+letter.stop.attemptId.slice(0,40),
    observation:found.value,...found.value==='sent'&&{actualSender:letter.from??'Mail service'},reference:letter.stop.attemptId,evidence:note.value.trim()})
   if(state==='pending')throw Error('This mail is still on its way. Look again in ten minutes.')
   await refresh()
   await show(box.closest('.mailing'),letter,refresh)
  }catch(error){fail(error);save.disabled=false}
 })
 box.append(label,where,save)
 return box
}

/** Every word of the mail, whom it goes to and the one button that sends it once. */
async function show(place,{requestId,linkId},refresh){
 const letter=await call('proof.request.letter',{requestId,linkId}),{stop}=letter
 if(!inDialog(place))return
 place.replaceChildren(el('h3',letter.intent==='initial'?'Send it by mail':stop?'Sent by mail':'Remind them by mail'))
 for(const mail of letter.sent)place.append(el('p',left[mail.state]+' · '+when(mail.at)+(mail.state==='not_sent'&&mail.evidence?'. '+mail.evidence:''),mail.state==='sent'?'done':'sub'))
 // Cancelling does something else once a mail left, so the words beside it change.
 if(letter.sent.some(mail=>mail.state!=='not_sent'))area().querySelector('.cancel')?.replaceWith(cancelBox(requestId,refresh,true))
 unusable(letter.managedIssues)
 if(letter.anew)place.append(el('p','This request was written under another name. Writing it anew makes a new link. If you gave somebody the old one yourself, it stops working. Give them the new one.'),replace('Write it as '+letter.anew,letter,refresh,true))
 if(stop){
  place.append(el('p',stop.says+(stop.until?' From '+when(stop.until)+'.':'')))
  if(letter.intent==='follow_up'||stop.code==='unclear')place.append(sentMail(letter))
  if(stop.code==='unclear')place.append(settle(letter,refresh))
  return
 }
 place.append(el('p','From '+letter.from+' to '+letter.to+'. Their private link is in the mail and is left out here.','sub'))
 if(letter.again)place.append(el('strong',letter.again+'.'))
 const send=button(letter.intent==='follow_up'?'Send this reminder':'Send this mail',async()=>{
  send.disabled=true
  modal.querySelector('[role=alert]').textContent=''
  try{
   await call('proof.request.send',{requestId,linkId,key:letter.key,intent:letter.intent,packetSha256:letter.packetSha256,kind:letter.kind})
   await refresh()
   await show(place,letter,refresh)
  }catch(error){
   fail(error)
   await show(place,letter,refresh).catch(fail)
  }
 },'primary')
 place.append(el('pre',letter.text))
 if(letter.kind==='muslin.request.after-no'){
  const sure=el('label','They said no the last time they were asked here. I want to ask them again.','check'),box=el('input')
  box.type='checkbox'
  sure.prepend(box)
  send.disabled=true
  box.onchange=()=>{send.disabled=!box.checked}
  place.append(sure)
 }
 // The whole of it stands above the link, and a long letter pushes that out of sight.
 if(letter.managedIssues.length)place.append(el('strong','Before you send this: no link of Muslin could show '+named(letter.managedIssues)+', even after a yes. The top of this window says how to change that.'))
 place.append(send)
}

/** Which uses no link of Muslin could show even after a yes. The terms cannot change once the customer answered, so the owner hears of it for as long as they can still ask anew. */
function unusable(issues){
 const place=area().querySelector('.unusable'),again=area().querySelector('.again')
 if(!issues.length||!place)return
 place.replaceChildren(...[...new Set(issues.map(({issue})=>issue))].map(issue=>{
  const said=el('p')
  said.append(el('strong','Even after a yes, no link of Muslin could show '+named(issues.filter(use=>use.issue===issue))+'.'),' '+issue)
  return said
 }),el('p','To change that, copy this into a new request and correct it there.'+(area().querySelector('.cancel')?' Then cancel this one.':'')),again)
}

/** Calls off a request that nobody answered, so that it cannot be answered or sent any more. `mailed` holds when a mail left or may have. */
export function cancelBox(requestId,refresh,mailed=false){
 const box=el('div','','cancel'),note=el('p',mailed?'You cannot take back the mail. If you cancel, whoever opens the link in it reads that the question was called off. It takes no answer, and Muslin sends no reminder.'
  :'Nothing was mailed. If you gave somebody the link yourself, cancelling closes it for them too.','sub')
 const cancel=button('Cancel this request',async()=>{
  cancel.disabled=true
  try{
   const {outcome}=await call('proof.request.cancel',{requestId})
   await refresh()
   if(!inDialog(cancel))return
   if(outcome!=='already_answered'){modal.close();return}
   area().replaceChildren(el('h3','They answered first'),el('p','Nothing was cancelled. Their answer is kept, and you can read it under Stories.'))
  }catch(error){
   if(!inDialog(cancel))return
   cancel.disabled=false
   fail(error)
  }
 })
 box.append(note,cancel)
 return box
}

/** A request as the owner passes it on: the link to copy, and the mail that carries it where a mail service is set up.
 *  `cancel` says that it can still be called off. */
export async function showPacket(result,refresh,{answered=false,cancel=false}={}){
 const {requestId,packet,expiresAt,saidStop,erasedHere,saidNo,possibleNo}=result
 const warnings=saidStop?['This person said on '+saidStop.at.slice(0,10)+' that the company should not write to them'+(saidStop.said_to?' ('+saidStop.said_to+')':'')+'. Muslin sends them nothing. Do not send this from another mail tool either.']
  :erasedHere?['This person was erased here before. Muslin sends them nothing. Hand this link over yourself only if they came back to you.']
  :saidNo?['This person said no before, in '+saidNo.length+' imported record'+(saidNo.length>1?'s':'')+'. Muslin does not write to them. Pass the link on yourself only if you have a reason to ask again.']
  :possibleNo?['Somebody of this name said no before. Check that this is another person before you send it.']:[]
 const link=el('a','Open the page as they see it')
 link.href=packet.url
 link.target='_blank'
 link.rel='noopener noreferrer'
 area().replaceChildren(...warnings.map(text=>el('strong',text)),el('div','','unusable'),el('strong',packet.subject),
  el('p','For '+packet.to+' alone: whoever has the link can answer. '+(answered?'It stays open for as long as they can withdraw.':'They can answer until '+when(expiresAt)+'.')),
  copyLink(packet.url),link)
 modal.querySelector('[type=submit]').hidden=true
 modal.scrollTop=0
 if(!answered){
  const mailing=el('section','','mailing')
  area().append(mailing,...cancel?[cancelBox(requestId,refresh)]:[],copyRequest(requestId,refresh))
  await show(mailing,result,refresh)
 }else{
  // Only a mail that carried this link can be read again. Without one there is nothing to show.
  const letter=await call('proof.request.letter',{requestId,linkId:result.linkId})
  if(inDialog(link)&&letter.intent==='follow_up')area().append(sentMail(letter))
 }
 return link
}

/** A link that ran out before they answered. A new one takes its place, and the mail can go again. */
export function newLink(requestId,linkId,refresh){
 const box=el('div','','expired')
 box.append(el('p','Their private link has run out, and they did not answer.'),replace('Make a new link',{requestId,linkId},refresh,true))
 return box
}
/** Closes the link for good and writes the same request again with a new one. */
function replace(label,{requestId,linkId},refresh,cancel){
 const make=button(label,async()=>{
  make.disabled=true
  try{await showPacket(await call('proof.request.reissue',{requestId,linkId}),refresh,{cancel})}
  catch(error){fail(error);make.disabled=false}
 })
 return make
}
