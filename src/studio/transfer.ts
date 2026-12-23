import {apply,type ImportCallbacks,type ImportState} from './move/index.ts'
import {exportHistory,restoreHistory,searchHistory} from './move/stored-history.ts'
import {field,Refusal,type Store,type Input} from './store.ts'
import {ingest,LibraryError} from './library/index.ts'
import {undoImport} from './imported.ts'
import {addressMarker,consentWords,giverAddresses,saysNo} from './import-consent.ts'
import {markCompany,requirePerson,vouchImport} from './vouch.ts'
import type {ImportFile} from './move/files.ts'
import {against} from './move/apply.ts'
import {buildPreview} from './move/preview.ts'
import {settlePart,splitParts,takePart} from './import-parts.ts'
import {storedOriginal} from './stored.ts'
import {stops} from './stops.ts'

export {encode} from './move/archive-bytes.ts'

// Here a file without an item becomes a record under its own path.
const filesNameThemselves=['screen-studio','canva','media-library']

/** The bytes go in only with the record that needs them. A source that is gone meanwhile stops the whole write. */
function chunks(store:Store,file:ImportFile,id:string,revision:string){
 const sql=[],size='stored' in file?Math.ceil(file.stored.bytes.length/3)*4:file.base64.length
 for(let i=0;i<size;i+=200000){
  const end=Math.min(i+200000,size),chunk='stored' in file?file.stored.slice(i,end):{sql:'?',key:file.base64.slice(i,end)}
  sql.push(store.db.prepare(`INSERT INTO studio_files SELECT ?,${i},${chunk.sql}
   WHERE EXISTS(SELECT 1 FROM studio_import WHERE id=? AND revision=?) ON CONFLICT DO NOTHING`).bind(file.sha256,chunk.key,id,revision))
 }
 return sql
}
function callbacks(store:Store):ImportCallbacks{
 const db=store.db
 return {
  async readImport(id){
   const row=await db.prepare('SELECT body FROM studio_import WHERE id=?').bind(id).first<{body:string}>()
   return row?JSON.parse(row.body) as ImportState:null
  },
  async writePrivateImport({source,appendEvidence,expectedRevision,files,rowAssetId}){
   const prior=await this.readImport(source.id)
   if((prior?.revision??null)!==expectedRevision)return 'conflict'
   const permissions=[...prior?.permissions??[],...appendEvidence]
   const under=JSON.stringify([...prior?[]:[source.id,rowAssetId??source.id],...await Promise.all(giverAddresses(source,permissions).map(addressMarker))])
   const gone='SELECT 1 FROM studio_erased WHERE asset_id IN (SELECT value FROM json_each(?))'
   if(await db.prepare(gone).bind(under).first())return 'erased'
   const revision=crypto.randomUUID()
   const body=JSON.stringify({revision,source,permissions})
   // An erasure can finish between the check and the write.
   const write=expectedRevision?
    db.prepare(`UPDATE studio_import SET revision=?,body=? WHERE id=? AND revision=? AND NOT EXISTS(${gone})`).bind(revision,body,source.id,expectedRevision,under):
    db.prepare(`INSERT OR IGNORE INTO studio_import SELECT ?,?,? WHERE NOT EXISTS(${gone})`).bind(source.id,revision,body,under)
   // The first time a record says no is when the studio learned of it.
   const no=saysNo({revision,source,permissions})&&!(prior&&saysNo(prior))?[db.prepare(`INSERT INTO studio_import_noes SELECT id,revision,?
    FROM studio_import WHERE id=? AND revision=? ON CONFLICT(record_id) DO UPDATE SET id=excluded.id,at=excluded.at`).bind(Date.now(),source.id,revision)]:[]
   const results=await db.batch([write,...no,...files.flatMap(f=>chunks(store,f,source.id,revision))])
   if(!results[0].meta.changes)return 'conflict'
   return 'written'
  }
 }
}
type Report=Awaited<ReturnType<typeof buildPreview>>['report']
// An answer is kept for a while, so it must not hold what an erased person said.
function withoutErased(report:Report,erased:Set<string>){
 const counts={...report.counts}
 const sources=report.sources.map(entry=>{
  if(!('source' in entry&&erased.has(entry.source.id)))return entry
  if(entry.status==='duplicate')counts.duplicateSources--
  else{
   counts.acceptedSources--
   if(entry.reusable)counts.reusable--
   if(entry.status==='missing-media')counts.missingMedia--
   if(entry.issues.includes('expired-media-link'))counts.expiredLinks--
   if(entry.issues.includes('publication-terms-unresolved'))counts.rightsGaps--
  }
  counts.rejectedSources++
  return {location:entry.location,status:'rejected' as const,field:'source.erased'}
 })
 return {...report,sources,counts}
}
async function previewHere(store:Store,input:Input){
 const {report,accepted,files,rowAssetIds}=await buildPreview(input)
 const names=await Promise.all(accepted.map(async({source,permissions})=>({id:source.id,under:[source.id,rowAssetIds.get(source.id)??source.id,
  ...await Promise.all(giverAddresses(source,permissions.map(entry=>entry.evidence)).map(addressMarker))]})))
 const {results}=await store.db.prepare('SELECT asset_id AS name FROM studio_erased WHERE asset_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(names.flatMap(entry=>entry.under))).all<{name:string}>()
 const gone=new Set(results.map(row=>row.name))
 const here=withoutErased(report,new Set(names.flatMap(entry=>entry.under.some(name=>gone.has(name))?[entry.id]:[])))
 const states=await stored(store,here),byId=new Map(states.map(state=>[state.source.id,state]))
 const unchanged:RecordName[]=[],changed:RecordName[]=[],conflicts:(RecordName&{field:string})[]=[]
 for(const {source,permissions} of accepted){
  const current=byId.get(source.id)
  if(!current)continue
  const outcome=against(current,source,permissions.map(entry=>entry.evidence),files)
  if(outcome==='unchanged')unchanged.push(named(source))
  else if(outcome==='changed')changed.push(named(source))
  else conflicts.push({...named(source),...outcome})
 }
 const said=consentWords(here.sources.flatMap(entry=>'source' in entry&&entry.status!=='duplicate'?[entry.source]:[]))
 return {...here,...(said.length&&{consentWords:said}),...(unchanged.length+changed.length+conflicts.length&&{alreadyHere:{unchanged:unchanged.length,changed,conflicts}}),...compared(states,here,!!input.csv)}
}
type Source=ImportState['source']
type RecordName={recordId:string;sourceId:string}
const named=(source:Source):RecordName=>({recordId:source.id,sourceId:source.source.sourceId})
async function stored(store:Store,{product,sourceSet}:Report){
 const {results}=await store.db.prepare(`SELECT body FROM studio_import
  WHERE json_extract(body,'$.source.source.product')=? AND json_extract(body,'$.source.source.sourceSet')=?`).bind(product,sourceSet).all<{body:string}>()
 return results.map(row=>JSON.parse(row.body) as ImportState)
}
/** What a person has to decide about a later export. Words and names stay out, because a receipt is kept.
 sameAnswer: one person and one moment under different names. The words were edited in the old product, or typed twice.
 absent: here, and in no row of this file. It was deleted there, or came in another batch. */
function compared(states:ImportState[],{sources}:Report,csv:boolean){
 const batch=sources.flatMap(entry=>'source' in entry&&entry.status!=='duplicate'?[entry.source]:[]).filter(source=>source.kind==='proof')
 if(!batch.length)return {}
 const sent=new Set(batch.map(source=>source.id)),groups=new Map<string,Map<string,Source>>()
 for(const source of [...states.map(state=>state.source),...batch]){
  const person=(source.contributor?.email??source.contributor?.name)?.trim().toLowerCase(),date=source.sourceDate?.trim()
  if(!person||!date)continue
  const key=JSON.stringify([person,date])
  groups.set(key,(groups.get(key)??new Map()).set(source.id,source))
 }
 const found=[...groups.values()].map(group=>[...group.values()]).filter(group=>group.length>1&&group.some(source=>sent.has(source.id)))
 const edited=new Set(found.flat().map(source=>source.id)),rejected=new Set(sources.flatMap(entry=>'sourceId' in entry?[entry.sourceId]:[]))
 const absent=csv?states.map(state=>state.source).filter(source=>!sent.has(source.id)&&!edited.has(source.id)&&!rejected.has(source.source.sourceId)):[]
 return {...(found.length&&{sameAnswer:found.map(group=>group.map(source=>({...named(source),inThisBatch:sent.has(source.id)})))}),
  ...(absent.length&&{absent:{total:absent.length,records:absent.slice(0,100).map(named)}})}
}
export async function transfer(store:Store,action:string,input:Input,secret?:string){
 if(['archive.export','archive.restore'].includes(action)&&input.stops!==undefined)return stops(store,action,input,secret)
 const split=['import.preview','import.apply','import.reconcile'].includes(action)?splitParts(input):null
 // A preview checks the size of a file in parts. Its media is checked once it is whole.
 if(action==='import.preview')return split?{...!split.alone&&await previewHere(store,split.batch),inParts:[split.piece.name]}:previewHere(store,input)
 if(action==='import.undo')return undoImport(store,input)
 if(action==='import.vouch')return vouchImport(store,input)
 if(action==='archive.search')return searchHistory(store,input)
 if(action==='archive.export')return exportHistory(store,input)
 if(action==='archive.restore')return restoreHistory(store,input)
 if(input.origin==='company')requirePerson(input)
 const taken=split&&await takePart(store,split)
 if(split?.alone&&!taken?.held.size)return {receipts:[],attached:[],waiting:taken?.waiting}
 const ops=callbacks(store)
 // A whole file that no item names yet is not a mistake in items. The answer says what to send with it.
 const batch=split?.alone&&!filesNameThemselves.includes(String(input.product))?{...split.batch,items:[]}:split?.batch
 const result=await apply(batch??input,ops,taken?.held)
 const attached:{source:string;assetId?:string;issue?:string}[]=[],states:ImportState[]=[]
 for(const r of result.receipts){
  if(!['applied','unchanged','reconciled'].includes(r.status))continue
  const state=await ops.readImport(r.assetId)
  const f=state?.source.original
  if(!f||!state)continue
  states.push(state)
  // A file somebody has vouched for since stays as it is.
  const held=await store.db.prepare('SELECT id FROM studio_library_assets WHERE source=? AND digest=?').bind('import:'+r.assetId,f.sha256).first<{id:string}>()
  if(held){attached.push({source:r.assetId,assetId:held.id});continue}
  const original=await storedOriginal(store.db,f.sha256)
  if(!original)throw new Refusal('Imported original is unavailable',409)
  try{
   const a=await ingest(store.db,store.actor,{name:f.path.split('/').pop(),mime:f.mimeType,origin:'unverified',rightsRef:'Private import. Check original evidence before use.',source:'import:'+r.assetId},undefined,original)
   attached.push({source:r.assetId,assetId:a.id})
  }catch(e){
   if(!(e instanceof LibraryError))throw e
   attached.push({source:r.assetId,issue:e.message})
  }
 }
 if(result.preview.origin==='company'){
  const outcome=await markCompany(store,states,field(input,'rightsRef',2048))
  for(const entry of attached){
   const reason=outcome.get(entry.source)
   if(entry.assetId&&reason)entry.issue=reason
  }
 }
 const waiting=split?taken?.waiting.length?taken.waiting:await settlePart(store,split,result):[]
 const erased=new Set(result.receipts.filter(r=>'field' in r&&r.field==='source.erased').map(r=>r.assetId))
 const preview=withoutErased(result.preview,erased)
 return {...result,preview,attached,...compared(await stored(store,preview),preview,!!input.csv),...(waiting.length&&{waiting})}
}
