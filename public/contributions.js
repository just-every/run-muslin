import {el,ask,button,call,modal} from './forms.js'
import {cancelBox,newLink,sentMail,showPacket} from './request-letter.js'
import {copyRequest} from './story-request.js'
import {when,lastDay,until,where,inline,edits} from './dates.js'
import {quoteCard} from './quote-card.js'
import {tooLarge} from './recording.js'

const area=()=>modal.querySelector('.fields')

const stages={prepared:'Not mailed',cancelled:'Cancelled',refused:'You said no to the mail',waits:'Not mailed, the mail waits for your yes',unclear:'Unknown whether the mail left',sent:'Mailed, no answer yet',opened:'Opened, no answer yet',returned:'Answered',declined:'Said no'}
// What they wrote or said counts as their answer when the page has none.
const written={confirmed:'You confirmed their yes',ended:'Their yes no longer counts',no:'Said no in a mail or a call'}
// Allowing less ends every use too, until they agree to new terms. A withdrawal of everything beside it counts for more.
const stage=row=>row.tookAllBack?row.everything==='narrow'?'Asked to allow less':'Took everything back':row.writtenYes==='waits'?'A yes waits for you to read it':['prepared','unclear','sent','opened'].includes(row.state)&&written[row.writtenYes]||(row.state==='cancelled'&&!row.mailed?'Cancelled, never mailed':stages[row.state]||row.state)
const checks={confirmed:'They confirmed a piece you had them check',changes_requested:'They asked for changes to a piece you had them check',declined:'They said no to a piece you had them check'}
// `open` names the request a link from the agent points at.
export function stories(rows,refresh,open,says=''){
 const section=document.querySelector('#stories'),asked=rows.find(row=>row.id===open)
 section.replaceChildren()
 // A mail about an answer can be passed on, and a request can be erased since.
 if(open&&!asked)section.append(el('strong','The request behind this link is not yours, or it is not here any more. Only the person who asked can open it.'))
 if(!rows.length)return
 section.append(el('h2','Customer stories'),el('p',says,'sub'))
 for(const row of rows){
  const item=el('div','','tools'),look=button('Inspect request',()=>inspect(row,refresh))
  look.setAttribute('aria-label','Inspect request: '+row.name)
  item.append(el('strong',row.name),el('span',stage(row),row.writtenYes==='waits'?'':'sub'),look)
  section.append(item)
 }
 if(asked)inspect(asked,refresh)
}
// A yes that came by mail, on paper or in a call. It carries a card once a person signed in here says that it is real.
function recorded(record,row,response,refresh){
 const box=el('section'),{scope,authority}=record,granted=record.outcome==='granted'
 const facts=el('dl')
 const fact=(name,value)=>value&&facts.append(el('dt',name),el('dd',value))
 fact(granted?'What they allowed, in their own words':'What they said',record.language)
 fact('Their words for the card',record.words||(record.recording?'A recording or file':''))
 fact('How this is known',authority.evidence)
 fact('Who gave it',authority.holder+', '+authority.capacity)
 fact('How the person was recognised',record.onPage?'The words for the card came from their private page. How the yes came stands under “How this is known”.':record.identityEvidence)
 fact('Where the words are kept',record.onPage?'':record.sourceRef)
 fact('Where',(granted?'Only ':'')+inline(scope.channel)+', '+scope.territory)
 fact('Shown by',scope.publisher===location.origin?scope.publisher+' (this Muslin, which serves the card to your pages)':scope.publisher)
 fact('How',scope.edits.map(edit=>edits[edit]||'only the exact version they confirmed').join(', '))
 fact('To whom and what for',scope.audience+', '+scope.purpose)
 fact('Who else may get the file',scope.handoffs?.join(', '))
 fact('Named as',scope.attribution)
 fact('Said beside it',scope.disclosure)
 fact('Until',granted?scope.endsAt?until(scope.endsAt):'They take it back':'')
 box.append(el('h3',granted?'A yes your agent or a colleague wrote down':'A no your agent or a colleague wrote down'),el('p','Written down on '+when(record.recordedAt),'sub'),facts)
 for(const at of record.withdrawnAt)box.append(el('strong','They took this back on '+when(at)+'.'+(record.refusedSince?'':' Only a yes from after that counts.')))
 if(!granted)return box
 if(record.replaced){box.append(el('p','This yes no longer counts. Something later ended it.'));return box}
 if(record.final){box.append(el('p','This yes does not count. '+row.name+' took back everything they gave for this request, and that is final for it. If they said yes again since, ask them in a new request.'));return box}
 if(record.refusedSince){box.append(el('p','This yes does not count. '+row.name+' said no after the date of these words, or in an imported record without a clear date.'));return box}
 if(!record.own){box.append(el('p','This yes is not from '+row.name+', so no card can use it.'));return box}
 const shown=record.words||record.recording
 const prepare=()=>!shown?'':button('Prepare a card for '+inline(scope.channel),async()=>{
  try{
   const asset=await call('asset.ingest',{requestId:row.id,sourceId:record.sourceId,...record.onPage?{receiptId:response.receiptId}:{},...record.words?{medium:'text'}:{}})
   const cut=await call('variant.make',{...scope,assetId:asset.id,format:'contribution'})
   modal.close()
   await refresh(asset.id,cut.id,'edit')
  }catch(error){modal.querySelector('[role=alert]').textContent=error.message}
 })
 const from={sourceId:record.sourceId,...record.onPage?{receiptId:response.receiptId}:{}}
 const card=()=>record.words?quoteCard({requestId:row.id,name:row.name,words:record.words,scope,source:async()=>from},refresh):''
 if(record.confirmed){box.append(el('p','A person confirmed this yes.','sub'),prepare(),card());return box}
 const note=el('p',shown?'No card can use this yet. Look at the mail, letter or notes yourself first. If you press the button, cards may show these words as written above. Nothing goes online by itself, and '+row.name+' gets no mail. If they take it back later, tell your agent.':
  'Look at the mail, letter or notes yourself first. If you press the button, you say that this yes is real. No words for a card are kept with it, so no card can show anything from it, also not what is written above. '+row.name+' gets no mail. If they take it back later, tell your agent.')
 const yes=button('This is their yes',async()=>{
  yes.disabled=true
  try{await call('rights.confirm_evidence',{requestId:row.id,recordId:record.recordId});note.textContent='You confirmed this yes. Nothing is online yet.';yes.replaceWith(prepare(),card());modal.querySelector('.fields h3').textContent=row.name;await refresh()}
  catch(error){yes.disabled=false;modal.querySelector('[role=alert]').textContent=error.message}
 })
 box.append(note,yes)
 return box
}
/** Saves the recording or file of an answer as it came. */
export const original=(requestId,{receiptId})=>button('Download original',async()=>{
 const r=await fetch('/api/studio/proof.response.original',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId,receiptId})})
 if(!r.ok){modal.querySelector('[role=alert]').textContent='Original unavailable';return}
 // The contributor chose the file's name, so its ending can say anything. Name it after what was checked.
 const a=el('a'),file=await r.blob()
 a.href=URL.createObjectURL(file);a.download='contribution.'+(file.type==='audio/wav'?'wav':file.type.split('/')[1]);a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),30000)
})
function inspect(row,refresh){
 const requestId=row.id
 ask('Customer story',[],'Read status',async()=>{
  const status=await call('proof.request.status',{requestId})
  const {response,stillAllowed}=await call('proof.response.read',{requestId})
  const {records}=await call('rights.recorded',{requestId})
  const list=area()
  const everything=status.withdrawals.find(w=>w.choice==='private_intake')
  const less=everything&&!status.withdrawals.some(w=>w.choice==='private_intake'&&w.request.type==='withdraw')
  list.append(el('h3',row.name+' · '+(less?'asked to allow less':everything?'everything taken back':stage({...row,state:status.state==='prepared'?row.state:status.state}))))
  for(const w of status.withdrawals){
   // A review has terms of its own, which can carry the same ID as one of the first answer.
   const term=w.reviewId?null:response?.choices.find(term=>term.id===w.choice)
   list.append(el('strong',(w.request.type==='narrow'?'Asked to allow less: ':'Took back: ')+(w.choice==='private_intake'?'everything':term?inline(term.scope.channel):w.choice)+(w.reviewId?', for a piece they checked':'')+' · '+new Date(w.created_at).toLocaleString()))
   if(w.request.note)list.append(el('p',w.request.note))
  }
  if(response){
   list.append(el('p',response.originalText||response.comment),el('p',response.receiptId,'sub'))
   if(response.nameAs)list.append(el('p','They want to be named as '+response.nameAs))
   for(const term of response.choices){
    const {endsAt}=term.scope,over=endsAt&&Date.parse(endsAt)<=Date.now()
    // A use also ends by a letter or a call that somebody wrote down, not only on their page.
    const ended=over||!stillAllowed.includes(term.id)
    list.append(el('p',(ended?'No longer allowed: ':'')+term.language),
     el('p',where(term.scope.channel)+' · '+(over?'Ended by itself. Last day: '+lastDay(endsAt):ended?'They ended it':endsAt?'Last day: '+lastDay(endsAt):'No end date')+(term.scope.handoffs?' · Who else may get the file: '+term.scope.handoffs.join(', '):''),'sub'))
    if(response.outcome==='returned'&&response.originalText&&!ended){
     const {receiptId}=response,source=async()=>({sourceId:(await call('proof.source.attach',{requestId,receiptId,key:'original-'+receiptId})).sourceId,receiptId})
     list.append(quoteCard({requestId,name:row.name,words:response.originalText,scope:term.scope,source},refresh))
    }
    if(response.outcome!=='returned'||!term.scope.edits.includes('verbatim')||ended)continue
    for(const medium of ['text','recording']){
     if(medium==='text'?!response.originalText:!response.original||tooLarge(response.original))continue
     const use=button('Prepare '+medium+' for '+inline(term.scope.channel),async()=>{
      use.disabled=true
      try{
       const receiptId=response.receiptId
       const {sourceId}=await call('proof.source.attach',{requestId,receiptId,key:'original-'+receiptId})
       const asset=await call('asset.ingest',{requestId,sourceId,receiptId,medium})
       const cut=await call('variant.make',{...term.scope,assetId:asset.id,format:'contribution'})
       modal.close()
       await refresh(asset.id,cut.id,'edit')
      }catch(error){modal.querySelector('[role=alert]').textContent=error.message}
      finally{use.disabled=false}
     })
     list.append(use)
    }
   }
   if(response.original)list.append(el('p',tooLarge(response.original)),original(requestId,response))
   const own=status.links.find(l=>!l.review_id&&!l.revoked_at)
   if(own&&response.outcome==='returned')list.append(button('Find their private link',async()=>showPacket(await call('proof.request.packet',{requestId,linkId:own.id}),refresh,{answered:true})))
  }else if(!records.some(record=>record.outcome==='granted'&&!record.replaced)){
   // After a no by letter there is nothing left to send, but the request can still be called off.
   const link=records.length?undefined:status.links.find(l=>!l.review_id&&!l.revoked_at)
   const cancel=status.state!=='cancelled'&&!status.answers.length
   if(status.cancellation){
    const mailed=status.transport.findLast(({state})=>state!=='not_sent')
    list.append(el('p','You or your agent cancelled this on '+when(status.cancellation.cancelledAt)+'.'),el('p',status.cancellation.means))
    if(mailed)list.append(sentMail(await call('proof.request.letter',{requestId,linkId:mailed.linkId})))
   }else if(link?.expires_at>Date.now())await showPacket(await call('proof.request.packet',{requestId,linkId:link.id}),refresh,{cancel})
   else{
    if(link)list.append(newLink(requestId,link.id,refresh))
    if(cancel)list.append(cancelBox(requestId,refresh,status.transport.some(({state})=>state!=='not_sent')))
   }
  }
  // The mail about an answer to a finished piece leads here as well.
  for(const {review_id:reviewId,outcome,created_at} of status.answers.filter(answer=>answer.review_id)){
   const {response:checked}=await call('proof.response.read',{requestId,reviewId})
   list.append(el('strong',checks[outcome]+' · '+when(created_at)),...checked.comment?[el('p',checked.comment)]:[],...checked.choices.map(({language})=>el('p',language,'sub')))
  }
  for(const record of records)list.append(recorded(record,row,response,refresh))
  if(response?.outcome!=='declined'&&!list.querySelector('.again'))list.append(copyRequest(requestId,refresh))
  modal.querySelector('[type=submit]').hidden=true
  return list
 })
 modal.querySelector('[type=submit]').click()
}
