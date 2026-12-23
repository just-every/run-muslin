import {ask,call} from './forms.js'
import {showPacket} from './request-letter.js'
import {named} from './company-name.js'
import {uses} from './uses.js'

export const collect=(refresh,participant='')=>named(refresh,()=>request(refresh,participant))
function request(refresh,participant){
 const key=crypto.randomUUID()
 let steps
 const asked=uses(input=>steps.changed(input))
 steps=ask('Collect a story',[
  ['name','Participant name',participant],['contact','Participant email','','email'],
  ['attribution','Name to show beside their words'],['disclosure','To be said beside it, such as a gift or a discount','','text',true],
  ['question','Open question','What did you try, and what changed?','textarea'],
  ['recordingTerms','Terms for recording and private review','','textarea']
 ],'Prepare private packet',async({name,contact,question,recordingTerms,attribution,disclosure})=>{
  const result=await call('proof.request.prepare',{key,participant:{name,contact},prompts:[question],recordingTerms,choices:asked.choices({attribution,disclosure})})
  await refresh()
  return showPacket(result,refresh)
 },{subject:'Private packet',part:asked.list,steps:[['Participant','name'],['Private review','question'],['Uses',asked.first]]})
}
