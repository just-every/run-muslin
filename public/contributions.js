import {el,ask,button,call,modal} from './forms.js'

const area=()=>modal.querySelector('.fields')
function showPacket(result,answered=false){
 const {packet,expiresAt,saidNo,possibleNo}=result
 const warning=saidNo?'This person said no before, in '+saidNo.length+' imported record'+(saidNo.length>1?'s':'')+'. Send this only if you have a reason to ask again.'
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
export function stories(rows,refresh){
 const section=document.querySelector('#stories')
 section.replaceChildren()
 if(!rows.length)return
 section.append(el('h2','Customer stories'))
 for(const row of rows){
  const item=el('div','','tools')
  item.append(el('strong',row.name),el('span',row.outcome||'Private packet','sub'),button('Inspect request',()=>inspect(row,refresh)))
  section.append(item)
 }
}
function inspect(row,refresh){
 const requestId=row.id
 ask('Customer story',[],'Read status',async()=>{
  const status=await call('proof.request.status',{requestId})
  const {response}=await call('proof.response.read',{requestId})
  const list=area()
  const everything=status.withdrawals.find(w=>w.choice==='private_intake')
  list.append(el('h3',row.name+' · '+(everything?'everything taken back':status.state)))
  for(const w of status.withdrawals){
   // A review has terms of its own, which can carry the same ID as one of the first answer.
   const term=w.reviewId?null:response?.choices.find(term=>term.id===w.choice)
   list.append(el('strong',(w.request.type==='narrow'?'Asked to allow less: ':'Took back: ')+(w.choice==='private_intake'?'everything':term?.scope.channel??w.choice)+(w.reviewId?', for a piece they checked':'')+' · '+new Date(w.created_at).toLocaleString()))
   if(w.request.note)list.append(el('p',w.request.note))
  }
  if(response){
   list.append(el('p',response.originalText||response.comment),el('p',response.receiptId,'sub'))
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
  }else{
   const link=status.links.find(l=>!l.review_id&&!l.revoked_at&&l.expires_at>Date.now())
   if(link)showPacket(await call('proof.request.packet',{requestId,linkId:link.id}))
  }
  modal.querySelector('[type=submit]').hidden=true
  return list
 })
 modal.querySelector('[type=submit]').click()
}
