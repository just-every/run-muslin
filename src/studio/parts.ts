import {sizeLimit} from './library/input.ts'
import {storedOriginal,type StoredOriginal} from './stored.ts'
import {hash,Refusal,type Store} from './store.ts'

// One request holds about 6 MB of file, and one held for approval about 1.3 MB. A larger original comes in parts,
// each in its own call. They wait beside the imported files under their own key, never under the digest a finished file has.
export type Piece={name:string;mime:string;sha256:string;bytes:number;part:number;parts:number;base64:string}
export type Waiting={sha256:string;bytes:number;received:number[];missing:number[]}
const names=['part','parts'] as const
const CHUNK=200_000,ROOM=1000
export const KEPT=24*60*60*1000

export const inParts=(entry:unknown)=>!!entry&&typeof entry==='object'&&names.some(name=>name in entry)

const invalid=(name:string)=>(field:string,rule:string):never=>{throw new Refusal(`Check ${field} of ${name}: ${rule}. Nothing was stored`)}

/** Refuses a file that can never fit, or a part that can never complete it, before anything is stored. */
export function checkFile(name:string,mime:unknown,entry:Record<string,unknown>){
 const {sha256,bytes,part,parts}=entry
 const wrong=invalid(name)
 const whole=(value:unknown,min:number,max:number):value is number=>typeof value==='number'&&Number.isInteger(value)&&value>=min&&value<=max
 if(typeof mime!=='string'||!mime.trim())return wrong('the media type','it is missing')
 const limit=sizeLimit(mime.split(';')[0].trim().toLowerCase())
 if(!whole(bytes,1,Number.MAX_SAFE_INTEGER))return wrong('bytes','the size of the whole file in bytes')
 if(bytes>limit)throw new Refusal(`${name} is ${bytes} bytes. An original of this type can hold at most ${limit} bytes. Nothing was stored`)
 if(typeof sha256!=='string'||!/^[a-f0-9]{64}$/.test(sha256))return wrong('sha256','64 lowercase hex characters for the whole file, the same in every part')
 if(!whole(parts,1,100))return wrong('parts','how many parts the file has, up to 100')
 if(!whole(part,1,parts))return wrong('part',`a whole number from 1 to ${parts}`)
 return {name,mime,sha256,bytes,part,parts}
}

export function checkPiece(name:string,mime:unknown,entry:Record<string,unknown>,base64:unknown):Piece{
 const file=checkFile(name,mime,entry)
 const {bytes,part,parts}=file
 const wrong=invalid(name)
 if(typeof base64!=='string'||!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)||base64.length>Math.ceil(bytes/3)*4)return wrong('the base64 of part '+part,'standard base64, no longer than the file')
 if(part<parts&&base64.endsWith('='))return wrong('the base64 of part '+part,'every part but the last holds a multiple of 3 bytes, such as 3000000')
 return {...file,base64}
}

const keyOf=(store:Store,{sha256,parts}:Piece)=>`part:${sha256}:${parts}:${store.actor}`

/** Replace one part atomically. A raw upload occupies one part under its own key. */
export async function savePart(db:D1Database,key:string,part:number,base64:string){
 const add=(at:number,data:string)=>db.prepare('INSERT OR REPLACE INTO studio_files VALUES(?,?,?)').bind(key,at,data)
 const chunks=[]
 for(let i=0;i*CHUNK<base64.length;i++)chunks.push(add(part*ROOM+i,base64.slice(i*CHUNK,(i+1)*CHUNK)))
 // The row below zero says when the last part came, so a file nobody finishes does not stay.
 await db.batch([db.prepare('DELETE FROM studio_files WHERE digest=? AND (part<0 OR part>=? AND part<?)').bind(key,part*ROOM,(part+1)*ROOM),
  ...chunks,add(-Date.now(),'')])
}

/** Keeps one part. Gives the whole file back once every part is here, or says which are missing. A repeated part changes nothing. */
export async function takePiece(store:Store,piece:Piece,held:()=>Promise<StoredOriginal|null>):Promise<{stored:StoredOriginal}|{waiting:Waiting}>{
 // After a lost answer the file may be here already.
 const before=await held()
 if(before)return {stored:before}
 const {db}=store,key=keyOf(store,piece),{base64,part,parts,sha256,bytes}=piece
 if(await db.prepare('SELECT 1 FROM proof_erased_digests WHERE digest=?').bind(sha256).first())throw new Refusal(`${piece.name} was erased here with its participant. Nothing was stored`,403)
 await savePart(db,key,part,base64)
 const {results}=await db.prepare('SELECT DISTINCT part/'+ROOM+' AS n FROM studio_files WHERE digest=? AND part>0 ORDER BY n').bind(key).all<{n:number}>()
 const received=results.map(row=>row.n)
 if(received.length<parts)return {waiting:{sha256,bytes,received,missing:Array.from({length:parts},(_,i)=>i+1).filter(n=>!received.includes(n))}}
 const stored=await storedOriginal(db,key).catch(()=>null),found=stored&&await hash(stored.bytes)
 if(stored&&found===sha256&&stored.bytes.length===bytes)return {stored}
 await clearPiece(store,piece)
 throw new Refusal(`The ${parts} parts of ${piece.name} together are ${stored?`${stored.bytes.length} bytes with sha256 ${found}, not ${bytes} bytes with ${sha256}`:'not valid base64'}. They were dropped. Send every part again`)
}

export const clearPiece=(store:Store,piece:Piece)=>store.db.prepare('DELETE FROM studio_files WHERE digest=?').bind(keyOf(store,piece)).run()

/** Drops every waiting part of the files whose digests `select` gives. */
export const piecesOf=(select:string)=>`DELETE FROM studio_files WHERE digest>='part:' AND digest<'part;' AND substr(digest,6,64) IN (${select})`

/** Drops parts of files that nobody finished for a day. */
export const expirePieces=(db:D1Database,now:number)=>db.prepare(`DELETE FROM studio_files WHERE digest>='part:' AND digest<'part;'
 AND digest NOT IN (SELECT digest FROM studio_files WHERE digest>='part:' AND digest<'part;' AND part<?)`).bind(KEPT-now).run()
