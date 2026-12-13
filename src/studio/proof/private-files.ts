import type {PrivateMedia} from './media.ts'

/** The same private D1 installation stores participant bytes in ordered chunks. */
export function privateFiles(db:D1Database):PrivateMedia {
 return {
  async put(key,bytes,options){
   const digest=await crypto.subtle.digest('SHA-256',bytes)
   const hex=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')
   if(hex!==options.sha256)throw new Error('Recording checksum mismatch')
   const writes=[]
   for(let offset=0;offset<bytes.byteLength;offset+=256000){
    writes.push(db.prepare('INSERT INTO proof_chunks VALUES(?,?,?)').bind(key,offset,bytes.slice(offset,offset+256000)))
   }
   await db.batch(writes)
  },
  async get(key){
   const parts=await db.prepare('SELECT data FROM proof_chunks WHERE object_key=? ORDER BY offset_bytes').bind(key).raw<[ArrayBuffer]>()
   if(!parts.length)return null
   const body=await new Blob(parts.map(([b])=>new Uint8Array(b))).arrayBuffer()
   return {body,size:body.byteLength,checksums:{sha256:await crypto.subtle.digest('SHA-256',body)}}
  },
  async delete(key){await db.prepare('DELETE FROM proof_chunks WHERE object_key=?').bind(key).run()}
 }
}
