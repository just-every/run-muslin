import {decodeBase64} from './library/input.ts'

/** An original whose base64 is in the database already. Its bytes are checked here and copied there, never sent back. */
export interface StoredOriginal{
 bytes:Uint8Array<ArrayBuffer>
 /** A SQL expression for these characters of the base64, with the one value it binds. */
 slice(from:number,to:number):{sql:string;key:string}
}
const READ=1_600_000

/** Reads a file kept in studio_files a little at a time, because base64 and bytes together would take twice the memory. */
export async function storedOriginal(db:D1Database,key:string):Promise<StoredOriginal|null>{
 // Rows below zero hold no bytes.
 const {results:rows}=await db.prepare('SELECT part,length(data) AS size FROM studio_files WHERE digest=? AND part>=0 ORDER BY part').bind(key).all<{part:number;size:number}>()
 if(!rows.length)return null
 const total=rows.reduce((sum,row)=>sum+row.size,0)
 let bytes=new Uint8Array(Math.ceil(total/4)*3),at=0,rest=''
 for(let i=0;i<rows.length;){
  const first=i
  for(let size=0;i<rows.length&&(i===first||size+rows[i].size<=READ);i++)size+=rows[i].size
  const {results}=await db.prepare('SELECT data FROM studio_files WHERE digest=? AND part BETWEEN ? AND ? ORDER BY part').bind(key,rows[first].part,rows[i-1].part).all<{data:string}>()
  const text=rest+results.map(row=>row.data).join(''),whole=i<rows.length?text.length-text.length%4:text.length
  rest=text.slice(whole)
  if(!whole)continue
  const piece=decodeBase64(text.slice(0,whole))
  bytes.set(piece,at)
  at+=piece.length
 }
 return {bytes:bytes.subarray(0,at),slice(from,to){
  let start=0
  const inside=rows.flatMap(({part,size})=>{
   const begin=start
   start+=size
   return begin<to&&start>from?[{part,from:Math.max(from-begin,0),to:Math.min(to-begin,size)}]:[]
  })
  const cut=inside.map(({part,from,to})=>`WHEN ${part} THEN substr(data,${from+1},${to-from})`).join(' ')
  return {key,sql:`(SELECT group_concat(CASE part ${cut} END,'') FROM (SELECT part,data FROM studio_files
   WHERE digest=? AND part BETWEEN ${inside[0].part} AND ${inside[inside.length-1].part} ORDER BY part))`}
 }}
}
