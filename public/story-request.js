import {ask,button,call,modal} from './forms.js'
import {showPacket} from './request-letter.js'
import {named} from './company-name.js'
import {uses,nameLabel,besideLabel} from './uses.js'

/** `from` is what an earlier request asked, to start with the same answers. */
export const collect=(refresh,participant='',from)=>named(refresh,()=>request(refresh,participant,from))
function request(refresh,participant,from){
 const key=crypto.randomUUID(),shared=from?.choices[0]?.scope
 let steps
 const asked=uses(input=>steps.changed(input),from?.choices)
 steps=ask('Collect a story',[
  ['name','Participant name',from?.participant.name??participant],['contact','Participant email',from?.participant.contact,'email'],
  ...asked.apart?[]:[['attribution',nameLabel,shared?.attribution],['disclosure',besideLabel,shared?.disclosure,'text',true]],
  ['question','Open question',from?.prompts.join('\n\n')??'What did you try, and what changed?','textarea'],
  ['recordingTerms','Terms for recording and private review',from?.recordingTerms,'textarea']
 ],'Prepare private packet',async({name,contact,question,recordingTerms,attribution,disclosure})=>{
  const choices=asked.choices({attribution,disclosure})
  const result=await call('proof.request.prepare',{key,participant:{name,contact},recordingTerms,choices,
   // An agent can have asked several questions and said more. They stand in the mail, so the owner reads them before it goes.
   prompts:from?.prompts.length>1?question.split(/\n\s*\n/).filter(part=>part.trim()):[question],
   ...from&&{filmingNotes:from.filmingNotes},...from?.disclosure&&choices.every(({scope})=>scope.disclosure===from.disclosure.wording)&&{disclosure:{...from.disclosure,condition:'unconditional'}}})
  await refresh()
  return showPacket(result,refresh,{cancel:true})
 },{subject:'Private packet',part:asked.list,steps:[['Participant','name'],['Private review','question'],['Uses',asked.first]]})
}

/** Terms never change once they are asked. The same request again, filled in, is where the owner mends them. */
export function copyRequest(requestId,refresh){
 const copy=button('Copy into a new request',async()=>{
  copy.disabled=true
  try{
   const {specification}=await call('proof.request.status',{requestId})
   // The dialog tells its listeners that it closed a moment later. Only then can the next one open in it.
   modal.addEventListener('close',()=>collect(refresh,'',specification),{once:true})
   modal.close()
  }catch(error){copy.disabled=false;modal.querySelector('[role=alert]').textContent=error.message}
 },'again')
 return copy
}
