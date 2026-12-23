import {el,ask,button,call} from './forms.js'
import {showPacket} from './request-letter.js'
import {companyName,named} from './company-name.js'
import {after,places,when} from './dates.js'

const most=8,kept=['publisher','purpose','audience','territory']

/** The uses one request asks for. The customer ticks each of them alone. */
function uses(changed){
 const list=el('div','','uses'),cards=[]
 let made=0
 const add=button('Add another use',()=>{const card=append(cards.at(-1));changed(card.inputs.channel)})
 function count(){
  for(const [i,card] of cards.entries()){card.title.textContent='Use '+(i+1);card.remove.hidden=cards.length===1;card.remove.setAttribute('aria-label','Remove use '+(i+1))}
  add.hidden=cards.length>=most
 }
 function append(before){
  const box=el('fieldset'),title=el('legend'),inputs={},id=++made
  function field(name,label,input,optional){
   const wrap=el('label',label)
   input.name=name+'-'+id
   input.required=!optional
   wrap.append(input)
   inputs[name]=input
   box.append(wrap)
   return wrap
  }
  const tick=(name,label,on)=>{
   const input=el('input')
   input.type='checkbox';input.defaultChecked=on
   field(name,label,input,true).className='tick'
  }
  const channel=el('select')
  for(const [value,label] of Object.entries(places))channel.add(new Option(label,value))
  const words=el('textarea')
  words.placeholder='You may show my words on your website.'
  box.append(title)
  field('channel','Where',channel)
  field('language','What they read and say yes to',words)
  field('publisher','Shown by',el('input'))
  field('purpose','What for',el('input'))
  field('audience','To whom',el('input'))
  field('territory','In which countries',el('input'))
  inputs.territory.placeholder='Worldwide, or one country code such as DE'
  inputs.publisher.value=companyName()
  if(before)for(const name of kept)inputs[name].value=before.inputs[name].value
  tick('technical','You may fit their words, for example into a picture or a card',true)
  tick('excerpt','You may show short parts of what they say',false)
  const day=el('input')
  day.type='date';day.min=new Date().toISOString().slice(0,10);day.dataset.empty='No end date'
  field('lastDay','Last day (optional)',day,true)
  const note=el('p','','sub')
  note.id='last-day-'+id
  day.setAttribute('aria-describedby',note.id)
  const say=()=>{
   note.textContent=day.value?'This use closes by itself when that day ends in UTC, the same moment for everybody. Where you are, that is '+when(after(day.value))+'.':'Without a last day it runs until they take it back.'
  }
  day.addEventListener('input',say)
  say()
  const remove=button('Remove this use',()=>{
   const at=cards.indexOf(card)
   cards.splice(at,1)
   box.remove()
   count()
   changed(cards[Math.min(at,cards.length-1)].inputs.channel)
  })
  box.append(note,remove)
  const card={box,title,inputs,remove}
  cards.push(card)
  add.before(box)
  count()
  return card
 }
 list.append(add)
 append()
 const choices=shared=>cards.map(({inputs},i)=>{
  const said=Object.fromEntries(['channel',...kept].map(name=>[name,inputs[name].value]))
  const same=cards.slice(0,i).filter(card=>card.inputs.channel.value===said.channel).length
  return {id:said.channel+(same?'-'+(same+1):''),language:inputs.language.value,scope:{...said,...shared,
   edits:['verbatim',...['excerpt','technical'].filter(name=>inputs[name].checked)],...inputs.lastDay.value&&{endsAt:after(inputs.lastDay.value)}}}
 })
 return {list,first:cards[0].inputs.channel.name,choices}
}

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
