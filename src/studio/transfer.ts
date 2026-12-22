import {apply,preview,type ImportCallbacks,type ImportState} from './move/index.ts'
import {exportHistory,restoreHistory,searchHistory} from './move/stored-history.ts'
import {field,type Store,type Input} from './store.ts'
import {ingest,LibraryError} from './library/index.ts'
import {undoImport} from './imported.ts'
import {markCompany,requirePerson,vouchImport} from './vouch.ts'
import {importedBytes} from './move/archive-bytes.ts'

export {encode} from './move/archive-bytes.ts'

function chunks(store:Store,key:string,data:string){
 const sql=[]
 for(let i=0;i<data.length;i+=200000)sql.push(store.db.prepare('INSERT OR IGNORE INTO studio_files VALUES(?,?,?)').bind(key,i,data.slice(i,i+200000)))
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
   if(!prior&&await db.prepare('SELECT 1 FROM studio_erased WHERE asset_id IN (?,?)').bind(source.id,rowAssetId??source.id).first())return 'erased'
   const revision=crypto.randomUUID()
   const body=JSON.stringify({revision,source,permissions:[...prior?.permissions??[],...appendEvidence]})
   const write=expectedRevision?
    db.prepare('UPDATE studio_import SET revision=?,body=? WHERE id=? AND revision=?').bind(revision,body,source.id,expectedRevision):
    db.prepare('INSERT OR IGNORE INTO studio_import VALUES(?,?,?)').bind(source.id,revision,body)
   const results=await db.batch([write,...files.flatMap(f=>chunks(store,f.sha256,f.base64))])
   if(!results[0].meta.changes)return 'conflict'
   return 'written'
  }
 }
}
export async function transfer(store:Store,action:string,input:Input){
 if(action==='import.preview')return preview(input)
 if(action==='import.undo')return undoImport(store,input)
 if(action==='import.vouch')return vouchImport(store,input)
 if(action==='archive.search')return searchHistory(store,input)
 if(action==='archive.export')return exportHistory(store,input)
 if(action==='archive.restore')return restoreHistory(store,input)
 if(input.origin==='company')requirePerson(input)
 const ops=callbacks(store)
 const result=await apply(input,ops)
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
  try{
   const a=await ingest(store.db,store.actor,{name:f.path.split('/').pop(),mime:f.mimeType,origin:'unverified',rightsRef:'Private import. Check original evidence before use.',source:'import:'+r.assetId,bytesBase64:await importedBytes(store,f.sha256)})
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
 return {...result,attached}
}
