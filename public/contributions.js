import {el,ask,button,call,modal} from './forms.js'

const area=()=>modal.querySelector('.fields')
function showPacket(result,answered=false){
 const {packet,expiresAt,saidStop,erasedHere,saidNo,possibleNo}=result
 const warning=saidStop?'This person said on '+saidStop.at.slice(0,10)+' that the company should not write to them'+(saidStop.said_to?' ('+saidStop.said_to+')':'')+'. Muslin sends them nothing. Do not send this from another mail tool either.'
  :erasedHere?'This person was erased here before. Muslin sends them nothing. Hand this link over yourself only if they came back to you.'
  :saidNo?'This person said no before, in '+saidNo.length+' imported record'+(saidNo.length>1?'s':'')+'. Send this only if you have a reason to ask again.'
  :possibleNo?'Somebody of this name said no before. Check that this is another person before you send it.':''
 const link=el('a','Open private request')
 link.href=packet.url
 link.target='_blank'
 link.rel='noopener noreferrer'
 const summary=el('details')
 summary.append(el('summary','View exact packet'),el('pre',packet.body))
 area().replaceChildren(...warning?[el('strong',warning)]:[],el('strong',packet.subject),el('p','Prepared for '+packet.to+'. Keep this link private. '+(answered?'It stays open for as long as they can withdraw.':'They can answer until '+new Date(expiresAt).toLocaleString()+'.')),link,summary)
 modal.querySelector('[type=submit]').hidden=true
 modal.scrollTop=0
 return link
}

export function collect(refresh,participant=''){
 const key=crypto.randomUUID()
 ask('Collect a story',[
  ['name','Participant name',participant],['contact','Participant email','','email'],
  ['question','Open question','What did you try, and what changed?','textarea'],
  ['recordingTerms','Terms for recording and private review','','textarea'],
  ['language','Proposed use in the participant’s own terms','','textarea'],
  ['publisher','Publisher'],['purpose','Purpose'],['channel','Channel','website',['website','organic','paid']],
  ['audience','Audience'],['territory','Territory'],['attribution','Attribution'],['disclosure','Disclosure','','text',true]
 ],'Prepare private packet',async({name,contact,question,language,recordingTerms,...scope})=>{
  const result=await call('proof.request.prepare',{key,participant:{name,contact},prompts:[question],recordingTerms,
   choices:[{id:'requested-use',language,scope:{...scope,edits:['verbatim']}}]})
  await refresh()
  return showPacket(result)
 },{subject:'Private packet',steps:[['Participant','name'],['Private review','recordingTerms'],['Proposed use','publisher']]})
}
const stages={prepared:'Not mailed',cancelled:'Cancelled, never mailed',refused:'You said no to the mail',waits:'Not mailed, the mail waits for your yes',unclear:'Unknown whether the mail left',sent:'Mailed, no answer yet',opened:'Opened, no answer yet',returned:'Answered',declined:'Said no'}
const stage=row=>row.writtenYes==='waits'?'A yes waits for you to read it':row.writtenYes==='confirmed'&&row.state==='prepared'?'You confirmed their yes':stages[row.state]||row.state
// `open` names the request a link from the agent points at.
export function stories(rows,refresh,open){
 const section=document.querySelector('#stories')
 section.replaceChildren()
 if(!rows.length)return
 section.append(el('h2','Customer stories'))
 for(const row of rows){
  const item=el('div','','tools'),look=button('Inspect request',()=>inspect(row,refresh))
  look.setAttribute('aria-label','Inspect request: '+row.name)
  item.append(el('strong',row.name),el('span',stage(row),row.writtenYes==='waits'?'':'sub'),look)
  section.append(item)
 }
 const asked=rows.find(row=>row.id===open)
 if(asked)inspect(asked,refresh)
}
const when=at=>new Date(at).toLocaleString([],{dateStyle:'long',timeStyle:'short'})
// A use that stops at midnight is easier to check against a letter by its last day.
const last=at=>at.endsWith('T00:00:00.000Z')?'The end of '+new Date(Date.parse(at)-1).toLocaleDateString([],{dateStyle:'long',timeZone:'UTC'})+' (UTC)':when(at)
const uses={verbatim:'word for word',excerpt:'in parts',technical:'fitted in size, sound or format, for example as a picture'}
// A yes that came by mail, on paper or in a call. It carries a card once a person signed in here says that it is real.
function recorded(record,row,response,refresh){
 const box=el('section'),{scope,authority}=record,granted=record.outcome==='granted'
 const facts=el('dl')
 const fact=(name,value)=>value&&facts.append(el('dt',name),el('dd',value))
 fact(granted?'What they allowed, in their own words':'What they said',record.language)
 fact('Their words for the card',record.words||(record.recording?'A recording or file':''))
 fact('How this is known',authority.evidence)
 fact('Who gave it',authority.holder+', '+authority.capacity)
 fact('How the person was recognised',record.onPage?'They answered on their private page':record.identityEvidence)
 fact('Where the words are kept',record.onPage?'':record.sourceRef)
 fact('Where',(granted?'Only ':'')+scope.channel+', '+scope.territory)
 fact('Shown by',scope.publisher===location.origin?scope.publisher+' (this Muslin, which serves the card to your pages)':scope.publisher)
 fact('How',scope.edits.map(edit=>uses[edit]||'only the exact version they confirmed').join(', '))
 fact('To whom and what for',scope.audience+', '+scope.purpose)
 fact('Named as',scope.attribution)
 fact('Said beside it',scope.disclosure)
 fact('Until',granted?scope.endsAt?last(scope.endsAt):'They take it back':'')
 box.append(el('h3',granted?'A yes your agent or a colleague wrote down':'A no your agent or a colleague wrote down'),el('p','Written down on '+when(record.recordedAt),'sub'),facts)
 for(const at of record.withdrawnAt)box.append(el('strong','They took this back on '+when(at)+'.'+(record.refusedSince?'':' Only a yes from after that counts.')))
 if(!granted)return box
 if(record.replaced){box.append(el('p','This yes no longer counts. Something later ended it.'));return box}
 if(record.final){box.append(el('p','This yes does not count. '+row.name+' took back everything they gave for this request, and that is final for it. If they said yes again since, ask them in a new request.'));return box}
 if(record.refusedSince){box.append(el('p','This yes does not count. '+row.name+' said no after the date of these words, or in an imported record without a clear date.'));return box}
 if(!record.own){box.append(el('p','This yes is not from '+row.name+', so no card can use it.'));return box}
 const prepare=()=>button('Prepare a card for '+scope.channel,async()=>{
  try{
   const asset=await call('asset.ingest',{requestId:row.id,sourceId:record.sourceId,...record.onPage?{receiptId:response.receiptId}:{},...record.words?{medium:'text'}:{}})
   const cut=await call('variant.make',{...scope,assetId:asset.id,format:'contribution'})
   modal.close()
   await refresh(asset.id,cut.id,'edit')
  }catch(error){modal.querySelector('[role=alert]').textContent=error.message}
 })
 if(record.confirmed){box.append(el('p','A person confirmed this yes.','sub'),prepare());return box}
 const note=el('p','No card can use this yet. Look at the mail, letter or notes yourself first. If you press the button, cards may show these words as written above. Nothing goes online by itself, and '+row.name+' gets no mail. If they take it back later, tell your agent.')
 const yes=button('This is their yes',async()=>{
  yes.disabled=true
  try{await call('rights.confirm_evidence',{requestId:row.id,recordId:record.recordId});note.textContent='You confirmed this yes. Nothing is online yet.';yes.replaceWith(prepare());modal.querySelector('.fields h3').textContent=row.name;await refresh()}
  catch(error){yes.disabled=false;modal.querySelector('[role=alert]').textContent=error.message}
 })
 box.append(note,yes)
 return box
}
function inspect(row,refresh){
 const requestId=row.id
 ask('Customer story',[],'Read status',async()=>{
  const status=await call('proof.request.status',{requestId})
  const {response}=await call('proof.response.read',{requestId})
  const {records}=await call('rights.recorded',{requestId})
  const list=area()
  const everything=status.withdrawals.find(w=>w.choice==='private_intake')
  list.append(el('h3',row.name+' · '+(everything?'everything taken back':stage({...row,state:status.state==='prepared'?row.state:status.state}))))
  for(const w of status.withdrawals){
   // A review has terms of its own, which can carry the same ID as one of the first answer.
   const term=w.reviewId?null:response?.choices.find(term=>term.id===w.choice)
   list.append(el('strong',(w.request.type==='narrow'?'Asked to allow less: ':'Took back: ')+(w.choice==='private_intake'?'everything':term?.scope.channel??w.choice)+(w.reviewId?', for a piece they checked':'')+' · '+new Date(w.created_at).toLocaleString()))
   if(w.request.note)list.append(el('p',w.request.note))
  }
  if(response){
   list.append(el('p',response.originalText||response.comment),el('p',response.receiptId,'sub'))
   if(response.nameAs)list.append(el('p','They want to be named as '+response.nameAs))
   for(const term of response.choices){
    const ended=everything??status.withdrawals.find(w=>!w.reviewId&&w.choice===term.id)
    list.append(el('p',(ended?'No longer allowed: ':'')+term.language))
    if(response.outcome!=='returned'||!term.scope.edits.includes('verbatim')||ended)continue
    for(const medium of ['text','recording']){
     if(medium==='text'?!response.originalText:!response.original)continue
     const use=button('Prepare '+medium+' for '+term.scope.channel,async()=>{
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
   if(response.original)list.append(button('Download original',async()=>{
    const r=await fetch('/api/studio/proof.response.original',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId,receiptId:response.receiptId})})
    if(!r.ok){modal.querySelector('[role=alert]').textContent='Original unavailable';return}
    // The contributor chose the file's name, so its ending can say anything. Name it after what was checked.
    const a=el('a'),file=await r.blob()
    a.href=URL.createObjectURL(file);a.download='contribution.'+(file.type==='audio/wav'?'wav':file.type.split('/')[1]);a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),30000)
   }))
   const own=status.links.find(l=>!l.review_id&&!l.revoked_at)
   if(own&&response.outcome==='returned')list.append(button('Find their private link',async()=>showPacket(await call('proof.request.packet',{requestId,linkId:own.id}),true)))
  }else if(!records.length){
   const link=status.links.find(l=>!l.review_id&&!l.revoked_at&&l.expires_at>Date.now())
   if(link)showPacket(await call('proof.request.packet',{requestId,linkId:link.id}))
   if(['prepared','refused'].includes(status.state)){
    const note=el('p','Nothing was mailed. If you gave somebody the link yourself, cancelling closes it for them too.','sub')
    const cancel=button('Cancel this request',async()=>{
     cancel.disabled=true
     try{await call('proof.request.cancel',{requestId});modal.close();await refresh()}
     catch(error){cancel.disabled=false;modal.querySelector('[role=alert]').textContent=error.message}
    })
    list.append(note,cancel)
   }
  }
  for(const record of records)list.append(recorded(record,row,response,refresh))
  modal.querySelector('[type=submit]').hidden=true
  return list
 })
 modal.querySelector('[type=submit]').click()
}
