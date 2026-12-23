import {ProofError} from './data.ts'
import type {PrivateMedia} from './media.ts'

/** A recorded original, unless it was erased. Only the owner's own archive reads one whose private intake was withdrawn. */
export async function keptOriginal(db:D1Database,key:string,condition=''){
 const parts=await db.prepare(`SELECT c.data FROM proof_chunks c
  JOIN proof_original_objects o USING(object_key) WHERE c.object_key=?
  AND NOT EXISTS(SELECT 1 FROM proof_erased_requests e WHERE e.request_id=o.request_id) ${condition}
  ORDER BY c.offset_bytes`).bind(key).raw<[ArrayBuffer]>()
 if(!parts.length)return null
 const body=await new Blob(parts.map(([b])=>new Uint8Array(b))).arrayBuffer()
 return {body,size:body.byteLength,checksums:{sha256:await crypto.subtle.digest('SHA-256',body)}}
}
const inUse=`AND NOT EXISTS(SELECT 1 FROM proof_answers a JOIN proof_withdrawals w ON w.answer_id=a.id
  WHERE a.request_id=o.request_id AND a.review_id IS NULL AND w.choice='private_intake')`

/** The same private D1 installation stores participant bytes in ordered chunks. */
export function privateFiles(db:D1Database) {
 return {
  async put(key,bytes,options){
   const digest=await crypto.subtle.digest('SHA-256',bytes)
   const hex=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')
   if(hex!==options.sha256)throw new Error('Recording checksum mismatch')
   const writes=[db.prepare('INSERT INTO proof_recording_digests(object_key,digest) VALUES(?,?)').bind(key,hex)]
   for(let offset=0;offset<bytes.byteLength;offset+=256000){
    writes.push(db.prepare('INSERT INTO proof_chunks VALUES(?,?,?)').bind(key,offset,bytes.slice(offset,offset+256000)))
   }
   try{await db.batch(writes)}
   catch(error){
    const denied=await db.prepare(`SELECT 1 FROM proof_erased_digests WHERE digest=?
     UNION ALL SELECT 1 FROM proof_erased_requests WHERE request_id=?`).bind(hex,key.split('/')[1]).first()
    if(denied)throw new ProofError(410,'erased','This recording was erased.')
    throw error
   }
  },
  async get(key){return keptOriginal(db,key,inUse)},
  async delete(key){await db.prepare('DELETE FROM proof_chunks WHERE object_key=?').bind(key).run()}
 } satisfies PrivateMedia
}
