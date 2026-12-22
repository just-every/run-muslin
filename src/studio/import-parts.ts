import {checkPiece,clearPiece,inParts,takePiece,type Waiting} from './parts.ts'
import {storedOriginal} from './stored.ts'
import type {apply,HeldFile} from './move/index.ts'
import {mime} from './move/model.ts'
import {envelope} from './move/readers.ts'
import {invalid,object,path} from './move/value.ts'
import {Refusal,type Input,type Store} from './store.ts'

type Applied=Awaited<ReturnType<typeof apply>>
const fields=['sha256','bytes','part','parts']

/** Takes the parts of one large file out of a batch and leaves the rest as it would be without them. */
export function splitParts(input:Input){
 if(!Array.isArray(input.files)||!input.files.some(inParts))return null
 const parts=input.files.flatMap((entry,i)=>{
  if(!inParts(entry))return []
  const at=`files[${i}]`,{path:name,mimeType,base64,...rest}=object(entry,at)
  const extra=Object.keys(rest).find(key=>!fields.includes(key))
  if(extra)invalid(at+'.'+extra)
  const type=mime(mimeType,at+'.mimeType')
  return [{type,...checkPiece(path(name,at+'.path'),type,rest,base64)}]
 })
 if(parts.length>1)throw new Refusal('Send one part per call. Files sent whole can come along. Nothing was stored')
 const {files,...others}=input,whole=files.filter(entry=>!inParts(entry))
 const batch={...others,...(whole.length&&{files:whole})}
 // The rest has to be right before a part is kept.
 envelope(batch,'input')
 return {piece:parts[0],batch:batch as Input,alone:!input.csv&&!whole.length&&!(Array.isArray(input.items)&&input.items.length)}
}
type Split=NonNullable<ReturnType<typeof splitParts>>

/** Keeps the part. Once the file is whole it belongs to the batch like any other. */
export async function takePart(store:Store,{piece}:Split){
 const {name,sha256,type}=piece,held=new Map<string,HeldFile>()
 const taken=await takePiece(store,piece,()=>storedOriginal(store.db,sha256))
 if('stored' in taken)held.set(name,{mimeType:type,sha256,stored:taken.stored})
 const waiting:(Waiting&{path:string;next:string})[]='waiting' in taken?[{path:name,...taken.waiting,
  next:'Send each missing part in its own call. The last one brings the file in, so send the item that names this path with it'}]:[]
 return {held,waiting}
}

/** Lets go of the parts once a record has the file, or says that none asked for it. */
export async function settlePart(store:Store,{piece}:Split,{preview,receipts}:Applied){
 const users=preview.sources.flatMap(entry=>'source' in entry&&[entry.source.original,...entry.source.attachments].some(file=>file?.sha256===piece.sha256)?[entry.source.id]:[])
 // The report says why a file was rejected. Its parts would be rejected again.
 if(preview.files.some(file=>file.path===piece.name&&file.status==='rejected')){await clearPiece(store,piece);return []}
 if(!users.length)return [{path:piece.name,sha256:piece.sha256,bytes:piece.bytes,received:Array.from({length:piece.parts},(_,n)=>n+1),missing:[],
  next:'Every part is here, but no accepted item names this path. Send any part again together with that item'}]
 // An uncertain write is sent again, and then needs them.
 if(!receipts.some(receipt=>users.includes(receipt.assetId)&&['uncertain','read-failed'].includes(receipt.status)))await clearPiece(store,piece)
 return []
}
