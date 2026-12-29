import {call,el,button,modal,ask,notice} from './forms.js'
const products=['media-library','screen-studio','canva','arcade','supademo','senja','testimonial.to','vocal-video','company']
const bytes=file=>new Promise((resolve,reject)=>{
 const reader=new FileReader()
 reader.onload=()=>resolve(reader.result.split(',')[1])
 reader.onerror=()=>reject(reader.error)
 reader.readAsDataURL(file)
})
// The agent lists the files. Saying that the company made them is the person's own act.
function vouch({product,sourceSet,rightsRef,sourceIds},refresh){
 if(!rightsRef)throw new Error('The file needs rightsRef: the statement that says your company made these')
 const area=modal.querySelector('.fields')
 const list=rows=>{const ul=el('ul');for(const row of rows)ul.append(el('li',row));return ul}
 const confirm=button('Our company made these',async()=>{
  confirm.disabled=true
  try{
   const {company,kept,notFound}=await call('import.vouch',{product,sourceSet,rightsRef,sourceIds})
   await refresh()
   area.replaceChildren(el('h3',company.length+' recorded as made by your company'),
    ...kept.length?[el('p','Still unverified: '+kept.length),list(kept.map(({sourceId,reason})=>sourceId+' · '+reason))]:[],
    ...notFound.length?[el('p','Not imported yet: '+notFound.length),list(notFound)]:[])
  }catch(e){confirm.disabled=false;modal.querySelector('[role=alert]').textContent=e.message}
 },'primary')
 area.replaceChildren(el('h3','Did your company make these '+sourceIds.length+' files?'),el('p','Statement: '+rightsRef),
  el('p','They can then carry a permission. Do not confirm pictures from customers or hired photographers.','sub'),
  confirm,el('p',product+' · '+sourceSet,'sub'),list(sourceIds))
 modal.querySelector('[type=submit]').hidden=true
 modal.scrollTop=0
 return confirm
}
export function moveIn(refresh){
 ask('Import sources',[
  ['product','Exported from','media-library',products],['sourceSet','Source library or collector ID','','text',true],
  ['files','Media, CSV or a Muslin import manifest','','file']
 ],'Preview import',async({product,sourceSet})=>{
  const entries=[...modal.querySelector('[name=files]').files]
  const data={product,sourceSet,asOf:new Date().toISOString(),files:[]}
  for(const file of entries){
   if(file.name.endsWith('.csv'))data.csv=await file.text()
   else if(file.name.endsWith('.json')){
    // An agent can prepare this file, so the person only drops it with the originals.
    const manifest=JSON.parse(await file.text())
    if(manifest.sourceIds)return vouch(manifest,refresh)
    for(const key of ['product','sourceSet','origin','rightsRef','items','columns'])if(manifest[key])data[key]=manifest[key]
   }else data.files.push({path:file.name,mimeType:file.type,base64:await bytes(file)})
  }
  if(!data.sourceSet)throw new Error('Enter the source library or collector ID')
  const report=await call('import.preview',data)
  const area=modal.querySelector('.fields')
  const action=button('Import privately',async()=>{
   action.disabled=true
   try{
    const result=await call('import.apply',data)
    await refresh(result.attached.find(a=>a.assetId)?.assetId,undefined,'edit')
    const outcomes=el('ul')
    for(const r of result.receipts){
     const source=report.sources.find(s=>s.source?.id===r.assetId)?.source
     outcomes.append(el('li',(source?.title||source?.original?.path||r.assetId)+' · '+r.status+(r.mediaPending?' · Missing original':'')))
    }
    area.replaceChildren(el('h3','Import results'),outcomes,el('p','Review the source identity and permission before using an imported file.','sub'))
   }catch(e){action.disabled=false;modal.querySelector('[role=alert]').textContent=e.message}
  },'primary')
  const summary=el('ul')
  for(const item of report.sources)summary.append(el('li',[item.source?.title||item.source?.original?.path||item.sourceId||'Source',item.status,item.field,...item.issues??[]].filter(Boolean).join(' · ')))
  for(const f of report.files.filter(f=>f.status!=='accepted'))summary.append(el('li',[f.path,f.status,f.field].filter(Boolean).join(' · ')))
  const counts=report.counts
  action.disabled=!counts.acceptedSources
  area.replaceChildren(el('h3',counts.acceptedSources+' to import · '+counts.rejectedSources+' rejected'),summary,el('p',counts.missingMedia+' missing originals · '+counts.rightsGaps+' gaps in permission. Originals remain private.'+(data.origin==='company'?' Recorded as files your company made: '+data.rightsRef:'')),action)
  modal.querySelector('[type=submit]').hidden=true
  modal.scrollTop=0
  return action
 },{title:'Did your agent hand you a .json file?',detail:'Add that file and press Preview import. It says itself where things come from, so leave the other fields as they are.'})
 modal.querySelector('[name=files]').multiple=true
}
export async function archive(){
 try{
  const data=await call('archive.export')
  const url=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}))
  const link=el('a')
  link.href=url
  link.download='muslin-'+data.sha256+'.json'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),30000)
  notice.textContent='Keep this archive private. Checksum '+data.sha256
 }catch(e){notice.textContent=e.message}
}
export function restore(){
 ask('Restore history',[
  ['archive','Private archive','','file'],['sha256','Expected checksum from export']
 ],'Restore privately',async({archive,sha256})=>{
  const result=await call('archive.restore',{archive:JSON.parse(await archive.text()),sha256})
  return result.status+' · '+result.sha256+'\nHistorical permissions do not activate current links.'
 })
}
export async function findHistory(){
 try{
  const {history}=await call('archive.search')
  if(!history.length){notice.textContent='Restore an archive to search its private history.';return}
  const options=history.map(row=>row.restoredAt.slice(0,16).replace('T',' ')+' UTC · '+row.sha256.slice(0,12))
  ask('Search private history',[
   ['archive','Restored archive',options[0],options],
   ['query','Source, placement, receipt or grant','','search',true]
  ],'Search',async({archive,query})=>{
   const historyId=history[options.indexOf(archive)].id
   const results=el('section')
   const fields=modal.querySelector('.fields')
   fields.querySelector('section')?.remove()
   const show=async offset=>{
    const data=await call('archive.search',{historyId,query,offset})
    results.replaceChildren(el('p',data.total+' historical matches · No live permissions'))
    if(data.matches.some(match=>match.kind==='placements'))
     results.append(el('p','Older archives can label a download or a logged address “live”. Check each placement ID in Where it went for current permission and removal work. Verify publication with the publisher.','sub'))
    for(const match of data.matches){
     const entry=el('div','','row')
     entry.append(el('strong',match.kind),el('small',match.reference))
     if(match.summary.length>120){
      const excerpt=el('details')
      excerpt.append(el('summary','Matching record'),el('p',match.summary))
      entry.append(excerpt)
     }else entry.append(el('p',match.summary))
     results.append(entry)
    }
    if(offset)results.append(button('Previous',()=>show(offset-20)))
    if(offset+20<data.total)results.append(button('Next',()=>show(offset+20)))
    fields.append(results)
    results.scrollIntoView({block:'start'})
   }
   await show(0)
   return results
  })
 }catch(error){notice.textContent=error.message}
}
