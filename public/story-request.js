import {el,ask,button,call,modal,inDialog} from './forms.js'
import {showPacket} from './request-letter.js'
import {named} from './company-name.js'
import {uses,nameLabel,besideLabel} from './uses.js'

/** What the owner cannot see in the fields of a copy: what stays with the old request, and what goes along only under a condition. */
function carried({choices,disclosure,nameAs},apart){
 const box=el('div','','carried'),say=text=>box.append(el('p',text,'sub'))
 box.dataset.step=0
 say('This is a new request with a new link, which takes an answer for seven days. What they answered or allowed before stays with the old request.')
 if(nameAs&&choices.some(({scope})=>scope.attribution!==nameAs))say('They asked to be named as “'+nameAs+'”. The copy starts with the name you proposed.')
 if(apart)say('The uses differ in the name or in what is said beside the words. You find both with each use.')
 if(disclosure)say('The old request also holds why something is said beside their words: “'+disclosure.connection+'” The evidence for it: “'+disclosure.evidence+'” Both go along only while that sentence stays exactly as it is in every use.')
 if(!choices.length)say('The old request asked for no use. This one asks for the use you fill in.')
 if(choices.some(({id,scope})=>!id.startsWith(scope.channel)))say('Your agent gave the uses IDs of its own. They get new IDs here.')
 return box
}

/** `from` is what an earlier request asked, to start with the same answers. */
export const collect=(refresh,participant='',from)=>named(refresh,()=>request(refresh,participant,from))
function request(refresh,participant,from){
 const key=crypto.randomUUID(),shared=from?.choices[0]?.scope
 let steps
 const asked=uses(input=>steps.changed(input),from?.choices)
 steps=ask('Collect a story',[
  ...from?[['','','',carried(from,asked.apart)]]:[],
  ['name','Participant name',from?.participant.name??participant],['contact','Participant email',from?.participant.contact,'email'],
  ...asked.apart?[]:[['attribution',nameLabel,shared?.attribution],['disclosure',besideLabel,shared?.disclosure,'text',true]],
  ['question','Open question',from?.prompts.join('\n\n')??'What did you try, and what changed?','textarea'],
  ['recordingTerms','Terms for recording and private review',from?.recordingTerms,'textarea']
 ],'Prepare private packet',async({name,contact,question,recordingTerms,attribution,disclosure},current)=>{
  const choices=asked.choices({attribution,disclosure})
  const result=await call('proof.request.prepare',{key,participant:{name,contact},recordingTerms,choices,
   // An agent can have asked several questions and said more. They stand in the mail, so the owner reads them before it goes.
   prompts:from?.prompts.length>1?question.split(/\n\s*\n/).filter(part=>part.trim()):[question],
   ...from&&{filmingNotes:from.filmingNotes},...from?.disclosure&&choices.every(({scope})=>scope.disclosure===from.disclosure.wording)&&{disclosure:{...from.disclosure,condition:'unconditional'}}})
  await refresh()
  if(current())return showPacket(result,refresh,{cancel:true})
 },{subject:'Private packet',part:asked.list,steps:[['Participant','name'],['Private review','question'],['Uses',asked.first]]})
}

/** Terms never change once they are asked. The same request again, filled in, is where the owner mends them. */
export function copyRequest(requestId,refresh){
 const copy=button('Copy into a new request',async()=>{
  copy.disabled=true
  try{
   const [{specification},{response}]=await Promise.all([call('proof.request.status',{requestId}),call('proof.response.read',{requestId})])
   if(!inDialog(copy))return
   // The dialog tells its listeners that it closed a moment later. Only then can the next one open in it.
   modal.addEventListener('close',()=>{if(!modal.open)collect(refresh,'',{...specification,nameAs:response?.nameAs})},{once:true})
   modal.close()
  }catch(error){
   if(!inDialog(copy))return
   copy.disabled=false
   modal.querySelector('[role=alert]').textContent=error.message
  }
 },'again')
 return copy
}
