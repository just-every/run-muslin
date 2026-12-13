import {apply,preview,restoreArchive,exportArchive,type ArchiveSnapshot,type ImportCallbacks,type ImportState,type PortableFile} from './move/index.ts'
import {agentAdmission} from './agent/native.ts'
import {Store,field,Refusal,hash,type Input} from './store.ts'
import {read,search,ingest} from './library/index.ts'
import {permissions} from './permissions.ts'
import {type Cut,trace} from './cuts.ts'
import type {Mime} from './move/model.ts'

export function encode(bytes:Uint8Array){
 let raw=''
 for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384))
 return btoa(raw)
}
function chunks(store:Store,key:string,data:string){
 const sql=[]
 for(let i=0;i<data.length;i+=200000)sql.push(store.db.prepare('INSERT OR IGNORE INTO studio_files VALUES(?,?,?)').bind(key,i,data.slice(i,i+200000)))
 return sql
}
async function contents(store:Store,key:string){
 const rows=await store.db.prepare('SELECT data FROM studio_files WHERE digest=? ORDER BY part').bind(key).all<{data:string}>()
 if(!rows.results.length)throw new Refusal('Missing archived bytes')
 return rows.results.map(r=>r.data).join('')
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
async function snapshot(store:Store){
 const data:ArchiveSnapshot={sources:[],files:[],edits:[],permissions:[],rightsHistory:[],deliveries:[],placements:[]}
 const files=new Map<string,PortableFile>()
 const imports=await store.db.prepare('SELECT body FROM studio_import').all<{body:string}>()
 for(const row of imports.results){
  const record:ImportState=JSON.parse(row.body)
  data.sources.push(record.source)
  data.permissions.push(...record.permissions)
  for(const f of [...record.source.attachments,...record.source.original?[record.source.original]:[]]){
   files.set(f.mimeType+f.sha256,{mimeType:f.mimeType,sha256:f.sha256,base64:await contents(store,f.sha256)})
  }
 }
 for(const a of await search(store.db)){
  const mimeType=a.mime as Mime
  const f={mimeType,sha256:a.digest,base64:encode((await read(store.db,a.id)).bytes)}
  files.set(mimeType+a.digest,f)
  data.sources.push({id:a.id,source:{product:'media-library',sourceSet:'studio',sourceId:a.id},kind:a.origin==='customer'?'proof':'creative',
   visibility:'private',title:a.name,legacyLinks:[a.source],uses:[],attachments:[],attachmentPaths:[],sourceDate:a.capturedAt??a.createdAt,
   original:{mimeType,sha256:a.digest,path:a.id+'/'+a.name}})
 }
 for(const g of await permissions(store)){
  data.permissions.push({id:g.id,version:1,assetId:g.assetId,sourceId:g.assetId,action:'publication',decision:g.withdrawals?.some(e=>e.channel==='*')?'withdrawn':'allowed',
   terms:g.terms,reference:g.evidence,recordedAt:g.recordedAt,subject:'original'})
  data.rightsHistory.push({id:g.id,grant:{id:g.id,version:1},sequence:1,actor:g.actor,at:g.recordedAt,action:'recorded',details:JSON.parse(JSON.stringify(g))})
 }
 for(const w of await store.all<{grantId:string;at:string;channel:string;reason:string}>('withdrawal')){
  data.rightsHistory.push({id:w.id,grant:{id:w.grantId,version:1},sequence:data.rightsHistory.length+1,actor:w.actor,at:w.at,action:'withdrawn',details:{channel:w.channel,reason:w.reason}})
 }
 for(const cut of await store.all<Cut>('cut')){
  const movie=cut.mime==='video/mp4'
  const mimeType=movie?'video/mp4':'image/png'
  files.set(mimeType+cut.digest,{sha256:cut.digest,mimeType,base64:encode(new Uint8Array(await store.bytes(cut.id,cut.digest)))})
  data.edits.push({id:cut.id,version:1,ranges:cut.use.assetIds.map(assetId=>({kind:'whole',assetId,sha256:cut.sources?.[assetId]??cut.sourceDigest})),files:[{path:cut.id+(movie?'.mp4':'.png'),sha256:cut.digest,mimeType}],document:JSON.parse(JSON.stringify({...cut,brief:await store.get('brief',cut.briefId)}))})
 }
 for(const p of await trace(store)){
  data.placements.push({id:p.id,destination:p.destination,controller:p.controller,edit:{id:p.cutId,version:1},assetIds:p.use.assetIds,
   grants:p.grantIds.map(id=>({id,version:1})),observedState:p.status==='available'?'live':p.status==='blocked'?'disabled':p.status==='removed'?'removed':'unconfirmed',details:JSON.parse(JSON.stringify(p))})
 }
 data.files.push(...files.values())
 return exportArchive(data)
}
export async function transfer(store:Store,action:string,input:Input){
 if(action==='import.preview')return preview(input)
 if(action==='archive.export'){
  const archive=await snapshot(store)
  if(!agentAdmission(input))return archive
  // Agent history must not contain the full originals. The issuer keeps the
  // portable bytes bound to their source IDs for native erasure.
  const bytes=new TextEncoder().encode(JSON.stringify(archive))
  const record=await store.save('export',{sha256:archive.sha256,digest:await hash(bytes)},archive.snapshot.sources.map(s=>s.id),bytes)
  return {archiveId:record.id,sha256:archive.sha256,bytes:bytes.length}
 }
 if(action==='archive.restore'){
  let portable=input.archive
  const expected=field(input,'sha256')
  if(input.archiveId){
   const record=await store.get<{sha256:string;digest:string}>('export',field(input,'archiveId'))
   if(record.actor!==store.actor||record.sha256!==expected)throw new Refusal('Archive reference unavailable',403)
   portable=JSON.parse(new TextDecoder().decode(await store.bytes(record.id,record.digest)))
  }
  return restoreArchive(portable,expected,{
   async writeHistoricalRestore(archive){
    const key='history_'+archive.sha256
    if(await store.db.prepare('SELECT 1 FROM studio_records WHERE id=?').bind(key).first())return 'unchanged'
    const bytes=new TextEncoder().encode(JSON.stringify(archive))
    await store.save('history',{sha256:archive.sha256,bytes:bytes.length},archive.snapshot.sources.map(s=>s.id),bytes,key)
    return 'restored'
   }
  })
 }
 const ops=callbacks(store)
 const result=await apply(input,ops)
 const attached=[]
 for(const r of result.receipts){
  if(!['applied','unchanged','reconciled'].includes(r.status))continue
  const state=await ops.readImport(r.assetId)
  const f=state?.source.original
  if(!f||!state)continue
  try{
   const a=await ingest(store.db,store.actor,{name:f.path.split('/').pop(),mime:f.mimeType,origin:'unverified',source:'import:'+r.assetId,rightsRef:'Private import. Check original evidence before use.',bytesBase64:await contents(store,f.sha256)})
   attached.push({source:r.assetId,assetId:a.id})
  }catch(e){
   if(!(e instanceof Error&&e.name==='LibraryError'))throw e
   attached.push({source:r.assetId,issue:e.message})
  }
 }
 return {...result,attached}
}
