import {digest, unpack, type RevisionRow} from './proof/data.ts'
import type {Clip, Quote} from './proof/revisions.ts'
import type {ReviewMaterial} from './proof/reviews.ts'
import type {participantBytes, participantEvidence, Binding} from './custody-source.ts'
import {hash} from './store.ts'

export type Selection=Pick<Binding,'request_id'|'source_id'|'medium'|'revision_id'|'revision_version'>
type Evidence=NonNullable<Awaited<ReturnType<typeof participantEvidence>>>

function quoteBytes(bytes:Uint8Array,quote:Quote){
 if(quote.transcript||!quote.ranges.length)return null
 const original=new TextDecoder('utf-8',{ignoreBOM:true}).decode(bytes)
 let end=-1
 for(const range of quote.ranges){
  if(!Number.isSafeInteger(range.start)||!Number.isSafeInteger(range.end)||
    range.start<=end||range.end<=range.start||range.end>original.length)return null
  end=range.end
 }
 const wording=quote.ranges.map(range=>original.slice(range.start,range.end)).join(' […] ')
 return wording===quote.quotation?new TextEncoder().encode(wording):null
}

// Keep the exact samples and write a minimal PCM WAVE, excluding original metadata.
function wavClip(bytes:Uint8Array,clip:Clip){
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
 let format:Uint8Array|undefined,data:Uint8Array|undefined
 for(let offset=12;offset+8<=bytes.length;){
  const length=view.getUint32(offset+4,true),end=offset+8+length
  if(end>bytes.length)return null
  const tag=String.fromCharCode(...bytes.subarray(offset,offset+4))
  if(tag==='fmt ')format=bytes.subarray(offset+8,end)
  if(tag==='data')data=bytes.subarray(offset+8,end)
  offset=end+length%2
 }
 if(format?.length!==16||!data)return null
 const fmt=new DataView(format.buffer,format.byteOffset,format.byteLength)
 if(fmt.getUint16(0,true)!==1)return null
 const rate=fmt.getUint32(4,true),alignment=fmt.getUint16(12,true)
 const start=Math.ceil(clip.startMs*rate/1000)*alignment,end=Math.floor(clip.endMs*rate/1000)*alignment
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end>data.length)return null
 const size=end-start
 const result=new Uint8Array(44+size+size%2),header=new DataView(result.buffer)
 result.set(bytes.subarray(0,12))
 result.set(new TextEncoder().encode('fmt '),12)
 header.setUint32(16,16,true)
 result.set(format,20)
 result.set(new TextEncoder().encode('data'),36)
 header.setUint32(4,result.length-8,true)
 header.setUint32(40,size,true)
 result.set(data.subarray(start,end),44)
 return result
}

export async function custodyMaterial(db:D1Database,selection:Selection,evidence:Evidence,original:Awaited<ReturnType<typeof participantBytes>>){
 if(!original)return null
 if(!selection.revision_id)return {
  ...original,seal:evidence.seal,originalDigest:original.digest,review:null,revision:null,
 }
 const row=await db.prepare(`SELECT * FROM proof_revisions WHERE request_id=? AND id=? AND version=?`)
  .bind(selection.request_id,selection.revision_id,selection.revision_version).first<RevisionRow>()
 if(!row||row.kind==='story')return null
 const material=unpack<Quote|Clip>(row.body)
 if(material.sourceId!==selection.source_id||material.sourceRevision!==1||material.kind!==row.kind)return null
 let bytes:Uint8Array|null,review:ReviewMaterial
 if(material.kind==='quote'){
  if(selection.medium!=='text')return null
  bytes=quoteBytes(original.bytes,material)
  review={kind:'quote',quotation:material.quotation,disclosure:material.disclosure}
 }else{
  if(original.type!=='audio/wav'||original.digest!==material.mediaSha256)return null
  bytes=wavClip(original.bytes,material)
  if(!bytes)return null
  review={kind:'clip',startMs:material.startMs,endMs:material.endMs,type:'audio/wav',durationMs:material.endMs-material.startMs,
   sha256:await hash(bytes),size:bytes.length,disclosure:material.disclosure}
 }
 if(!bytes)return null
 return {
  bytes,type:original.type,name:material.kind==='clip'?'Excerpt.wav':'Excerpt.txt',
  seal:await digest(JSON.stringify([evidence.seal,row.id,row.version,row.body])),digest:await hash(bytes),
  originalDigest:original.digest,review,revision:{id:row.id,version:row.version},
 }
}
