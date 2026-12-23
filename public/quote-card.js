import {el,ask,button,call,modal} from './forms.js'
import {companyName} from './company-name.js'
import {shapePicker} from './shapes.js'

const most=512
const uses={excerpt:'in parts',technical:'fitted in size, sound or format, for example as a picture'}
/** Where each character of the shown words stands in the original, which can end its lines with two characters. */
const places=words=>[...Array(words.length+1).keys()].filter(i=>words[i-1]!=='\r'||words[i]!=='\n')

/** The words as they are, or one exact part of them. Nothing here can be typed over. */
function wordPicker(words,parts){
 const at=places(words),field=el('div','','quote-words'),label=el('label','Their words'),all=el('textarea')
 all.readOnly=true;all.rows=5;all.value=words
 label.append(all)
 const text=all.value,card=el('blockquote'),count=el('p','','sub')
 let from=0,to=text.length
 function show(){
  card.textContent='“'+text.slice(from,to).trim()+'”'
  count.textContent=to-from<=most?'':'A card holds up to '+most+' characters, and these are '+(to-from)+'. '+
   (parts?'Mark a shorter part.':'They allowed only the whole words, so these do not fit on a card.')
 }
 function part(){
  let start=all.selectionStart,end=all.selectionEnd
  while(start<end&&/\s/.test(text[start]))start++
  while(end>start&&/\s/.test(text[end-1]))end--
  if(start===end){count.textContent='Mark the words in the box above first.';return}
  // Whole words only. A comma or full stop after the last one can stay out.
  const inside=i=>i>0&&i<text.length&&/[\p{L}\p{M}\p{N}'’-]{2}/u.test(text.slice(i-1,i+1))
  while(inside(start))start--
  while(inside(end))end++
  from=start;to=end;show()
 }
 field.append(label)
 if(parts){
  const row=el('div','','tools')
  row.append(button('Use only the marked part',part),button('Use all their words',()=>{from=0;to=text.length;show()}))
  field.append(el('p','To use a part, mark it in the box and press the button. Choose one that still says what they meant.','sub'),row)
 }else field.append(el('p','They allowed their words only whole. To use a part, ask them in a new request to allow their words '+uses.excerpt+'.','sub'))
 field.append(el('strong','On the card'),card,count)
 show()
 /** The chosen part of the original, or null for all of it. */
 function chosen(){
  if(to-from>most)throw Error(count.textContent)
  return from===0&&to===text.length?null:{start:at[from],end:at[to]}
 }
 return {field,chosen}
}

/** A button for a permission that covers a card, otherwise what is missing and what to ask for. */
export function quoteCard({requestId,name,words,scope,source},refresh){
 const {edits}=scope,whole=edits.includes('verbatim'),parts=edits.includes('excerpt')
 const without=reason=>el('p','No quote card for '+scope.channel+': '+reason,'sub')
 if(edits.includes('exact_confirmation'))return without(name+' wants to confirm the finished piece first. For a card, ask them in a new request to allow their words '+uses.technical+', without that condition.')
 if(!edits.includes('technical'))return without(name+' did not allow their words to be '+uses.technical+'. Ask them for that in a new request.')
 if(!whole&&!parts)return without(name+' did not allow their words, whole or '+uses.excerpt+'. Ask them for that in a new request.')
 const start=button('Make a quote card for '+scope.channel,async()=>{
  start.disabled=true
  try{
   const [known]=await call('brand.get')
   // The dialog tells its listeners that it closed a moment later. Only then can the next one open in it.
   modal.addEventListener('close',()=>open(known),{once:true})
   modal.close()
  }catch(error){modal.querySelector('[role=alert]').textContent=error.message}
  finally{start.disabled=false}
 })
 return start

 function open(known){
  const picked=wordPicker(words,parts),shapes=shapePicker(),facts=el('dl'),originals=new Map()
  for(const [title,value] of [['Named as',scope.attribution],['Said beside it',scope.disclosure]])if(value)facts.append(el('dt',title),el('dd',value))
  let brief=known
  ask('Make a quote card',[
   ['words','','',picked.field],['facts','','',facts],
   ['brand','Your brand name',known?.brand||companyName()],['colour','Brand colour',known?.colour||'#691948','color'],
   ['shapes','','',shapes.field],
  ],'Make cards',async({brand,colour})=>{
   const range=picked.chosen(),key=JSON.stringify(range)
   if(!range&&!whole)throw Error(name+' allowed their words only '+uses.excerpt+'. Mark the part to use.')
   // Another try with the same part keeps the same private original.
   if(!originals.has(key))originals.set(key,await original(range))
   const assetId=originals.get(key)
   if(brief?.brand!==brand||brief.colour!==colour)brief=await call('brief.save',{brand,colour,product:known?.product||brand,audience:scope.audience,
    purpose:scope.purpose,channel:scope.channel,hook:'Customer quote',cta:'Customer quote',claimEvidence:'The customer’s own words'})
   try{
    const cuts=await shapes.make(shape=>({...scope,assetId,briefId:brief.id,format:'contribution',cardFormat:shape}))
    await refresh(assetId,cuts.length>1?undefined:cuts[0].id,cuts.length>1?'variants':'edit')
   }catch(error){
    if(error.finished)await refresh(assetId,undefined,'variants')
    throw error
   }
  },{title:name,detail:'For '+scope.channel+', '+scope.audience+', '+scope.purpose+'. Nothing goes online by itself.'})
 }
 async function original(range){
  const from=await source()
  if(!range)return (await call('asset.ingest',{requestId,...from,medium:'text'})).id
  const {id,version}=await call('proof.story.edit',{requestId,sourceId:from.sourceId,kind:'quote',ranges:[range]})
  return (await call('asset.ingest',{requestId,...from,medium:'text',proofRevision:{id,version}})).id
 }
}
