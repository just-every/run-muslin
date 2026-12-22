import {apply,preview,type ImportCallbacks,type ImportState} from './move/index.ts'
import {exportHistory,restoreHistory,searchHistory} from './move/stored-history.ts'
import {type Store,type Input} from './store.ts'
import {ingest,LibraryError} from './library/index.ts'
import {undoImport} from './imported.ts'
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
  async writePrivateImport({source,appendEvidence,expectedRevision,files}){
   const prior=await this.readImport(source.id)
   if((prior?.revision??null)!==expectedRevision)return 'conflict'
   if(!prior&&await db.prepare('SELECT 1 FROM studio_erased WHERE asset_id=?').bind(source.id).first())return 'erased'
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
 if(action==='archive.search')return searchHistory(store,input)
 if(action==='archive.export')return exportHistory(store,input)
 if(action==='archive.restore')return restoreHistory(store,input)
 const ops=callbacks(store)
 const result=await apply(input,ops)
 const attached=[]
 // The same statement asset.ingest accepts for the company's own files. Everything else stays unverified.
 const terms=result.preview.origin==='company'?{origin:'company',rightsRef:input.rightsRef}
  :{origin:'unverified',rightsRef:'Private import. Check original evidence before use.'}
 for(const r of result.receipts){
  if(!['applied','unchanged','reconciled'].includes(r.status))continue
  const state=await ops.readImport(r.assetId)
  const f=state?.source.original
  if(!f||!state)continue
  try{
   const a=await ingest(store.db,store.actor,{name:f.path.split('/').pop(),mime:f.mimeType,...terms,source:'import:'+r.assetId,bytesBase64:await importedBytes(store,f.sha256)})
   attached.push({source:r.assetId,assetId:a.id})
  }catch(e){
   if(!(e instanceof LibraryError))throw e
   attached.push({source:r.assetId,issue:e.code==='source_conflict'&&terms.origin==='company'
    ?'These bytes are already here as unverified. Take that import back with import.undo, then import them as company':e.message})
  }
 }
 return {...result,attached}
}
