import {el,button} from './forms.js'
import {companyName} from './company-name.js'
import {after,dayOf,places,when} from './dates.js'
import {audienceChoice,linkField} from './audience.js'
import {fileCopies} from './file-copies.js'

const most=8
export const nameLabel='Name to show beside their words',besideLabel='To be said beside it, such as a gift or a discount'
/** What the customer reads and says yes to, until the owner writes it in their own way. */
const words={website:'You may show my words on your website.',organic:'You may show my words in your posts, for example on social media. Ads are not included.',paid:'You may show my words in ads you pay for.'}

/** An ID for each use, after its place. A place an agent named can end in a number too, so the count goes on until the ID is free. */
function distinct(channels){
 const taken=new Set(['private_intake'])
 return channels.map(channel=>{
  let id=channel
  for(let n=2;taken.has(id);n++)id=channel+'-'+n
  taken.add(id)
  return id
 })
}

/** The uses one request asks for. The customer ticks each of them alone. `from` are the uses of a request to start from. */
export function uses(changed,from=[]){
 const list=el('div','','uses'),cards=[]
 // One name and one sentence stand for all uses, unless the request to start from had several. Then each use has its own.
 const apart=['attribution','disclosure'].some(name=>from.some(({scope})=>scope[name]!==from[0].scope[name]))
 const kept=['publisher','purpose',...apart?['attribution','disclosure']:[]]
 let made=0
 const add=button('Add another use',()=>{const card=append(cards.at(-1));changed(card.inputs.channel)})
 function count(){
  for(const [i,card] of cards.entries()){card.title.textContent='Use '+(i+1);card.remove.hidden=cards.length===1;card.remove.setAttribute('aria-label','Remove use '+(i+1))}
  add.hidden=cards.length>=most
 }
 function append(before,given){
  const box=el('fieldset'),title=el('legend'),inputs={},id=++made,scope=given?.scope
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
  const channel=el('select'),language=el('textarea')
  for(const [value,label] of Object.entries(places))channel.add(new Option(label,value))
  // An agent can have asked for a place that is not in the list.
  if(scope){if(!Object.hasOwn(places,scope.channel))channel.add(new Option(scope.channel,scope.channel));channel.value=scope.channel}
  language.value=given?.language??words[channel.value]
  let proposed=words[channel.value]
  box.append(title)
  field('channel','Where',channel)
  field('language','What they read and say yes to',language)
  field('publisher','Shown by',el('input'))
  field('purpose','What for',el('input'))
  if(apart){
   field('attribution',nameLabel,el('input'))
   field('disclosure',besideLabel+' (optional)',el('input'),true)
  }
  inputs.publisher.value=companyName()
  for(const name of kept)inputs[name].value=scope?.[name]??before?.inputs[name].value??inputs[name].value
  const audience=audienceChoice(id,changed,scope?.audience??before?.audience.value()),
   territory=linkField('territory-'+id,'In which countries','territory',{value:scope?.territory??before?.inputs.territory.value??'Worldwide'})
  inputs.territory=territory.input
  box.append(audience.box,territory.box)
  // The form always asks to show their words whole. An agent can have asked for less, and a copy does not ask for more by itself.
  if(scope&&!scope.edits.includes('verbatim'))tick('verbatim','You may show their words whole, word for word (the request you copied did not ask for this)',false)
  tick('technical','You may fit their words, for example into a picture or a card',scope?.edits.includes('technical')??true)
  tick('excerpt','You may show short parts of what they say',scope?.edits.includes('excerpt')??false)
  const edits=()=>[...['verbatim','excerpt','technical'].filter(name=>inputs[name]?inputs[name].checked:name==='verbatim'),
   // Only an agent can ask for this one. A copy keeps it.
   ...scope?.edits.includes('exact_confirmation')?['exact_confirmation']:[]]
  if(inputs.verbatim){
   const some=()=>inputs.verbatim.setCustomValidity(edits().length?'':'Choose at least one way to show their words.')
   for(const name of ['verbatim','excerpt','technical'])inputs[name].addEventListener('change',some)
  }
  const day=el('input')
  day.type='date';day.min=new Date().toISOString().slice(0,10);day.dataset.empty='No end date'
  field('lastDay','Last day (optional)',day,true)
  if(scope?.endsAt)day.value=dayOf(scope.endsAt)
  const note=el('p','','sub')
  note.id=day.dataset.note='last-day-'+id
  day.setAttribute('aria-describedby',note.id)
  // A day has no hour. The moment a copied use ends stands until the owner picks another day.
  const end=()=>day.value?scope?.endsAt&&day.value===dayOf(scope.endsAt)?scope.endsAt:after(day.value):''
  const say=()=>{
   const early=end()&&end()!==after(day.value)
   day.setCustomValidity(end()&&Date.parse(end())<=Date.now()?'This use would have ended already. Choose a later day.':'')
   day.dataset.warning=early?'It ends before that day is over: '+when(end())+' where you are.':''
   note.textContent=early?'This use closes by itself on '+when(end())+' where you are, the same moment as in the request you copied. If you choose another day, it runs until that day ends in UTC.':day.value?'This use closes by itself when that day ends in UTC, the same moment for everybody. Where you are, that is '+when(after(day.value))+'.':'Without a last day it runs until they take it back.'
  }
  day.addEventListener('input',say)
  say()
  const copies=fileCopies(id,changed,scope?.handoffs)
  copies.about(channel.value)
  channel.addEventListener('change',()=>{
   if(language.value===proposed)language.value=words[channel.value]??''
   proposed=words[channel.value]
   copies.about(channel.value)
  })
  const remove=button('Remove this use',()=>{
   const at=cards.indexOf(card)
   cards.splice(at,1)
   box.remove()
   count()
   changed(cards[Math.min(at,cards.length-1)].inputs.channel)
  })
  box.append(note)
  // Kept from the request to start from. The form has no field for these two.
  const unseen=[scope?.startsAt&&'It starts on '+when(scope.startsAt)+' where you are.',
   scope?.edits.includes('exact_confirmation')&&'It counts only for the exact finished piece, once they confirm it.'].filter(Boolean)
  if(unseen.length)box.append(el('p','Kept from the request you copied: '+unseen.join(' ')+' To ask without that, add another use and remove this one.','sub kept'))
  box.append(copies.box,remove)
  const card={box,title,inputs,remove,audience,copies,edits,end,scope}
  cards.push(card)
  add.before(box)
  count()
  return card
 }
 list.append(add)
 if(from.length)for(const use of from)append(undefined,use)
 else append()
 function terms({inputs,audience,copies,edits,end,scope}){
  const handoffs=copies.value()
  return {channel:inputs.channel.value,...Object.fromEntries(kept.map(name=>[name,inputs[name].value])),audience:audience.value(),territory:inputs.territory.value,edits:edits(),
   ...scope?.startsAt&&{startsAt:scope.startsAt},...end()&&{endsAt:end()},...handoffs.length&&{handoffs}}
 }
 const choices=shared=>{
  const ids=distinct(cards.map(({inputs})=>inputs.channel.value))
  return cards.map((card,i)=>({id:ids[i],language:card.inputs.language.value,scope:{...shared,...terms(card)}}))
 }
 return {list,first:cards[0].inputs.channel.name,choices,apart}
}
