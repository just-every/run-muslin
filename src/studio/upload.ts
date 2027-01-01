import {paused} from './access.ts'
import {agentAdmission} from './agent/native.ts'
import {MAX_ASSET_BYTES} from './library/input.ts'
import {encode} from './move/archive-bytes.ts'
import {checkFile,inParts,KEPT,savePart} from './parts.ts'
import {fingerprint} from './provenance.ts'
import {storedOriginal} from './stored.ts'
import {field,hash,json,Refusal,type Input,type Store} from './store.ts'

const path='/agents/files/',text=new TextEncoder()
const keyFor=(secret:string)=>crypto.subtle.importKey('raw',text.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify'])
const message=(origin:string,body:string)=>text.encode('muslin.upload.v1\0'+origin+'\0'+body)
const staging=(sha:string,scope:string)=>`part:${sha}:upload:${scope}`

// Keep the existing erasure and expiry rules for parts. An upload cannot finish a multipart transfer,
// another agent's call, or a call that changes what the agent said about the file.
export async function namedFile(store:Store,input:Input){
 if(input.bytesBase64!==undefined||input.sha256===undefined||inParts(input))return null
 const name=field(input,'name',255)
 field(input,'source',2048)
 field(input,'rightsRef',2048)
 field(input,'origin')
 const file=checkFile(name,field(input,'mime',127),{...input,part:1,parts:1})
 const scope=await fingerprint([store.actor,agentAdmission(input)?.agent.id,input])
 return {...file,scope,key:staging(file.sha256,scope)}
}
type Named=NonNullable<Awaited<ReturnType<typeof namedFile>>>

export async function uploaded(db:D1Database,file:Named){
 const held=await storedOriginal(db,file.key)
 if(held&&(held.bytes.length!==file.bytes||await hash(held.bytes)!==file.sha256))throw new Refusal('Upload incomplete. PUT the file again')
 return held
}

/** A short-lived address can only stage these exact bytes. It carries no name, evidence or terms. */
export async function addressFor({scope,sha256,bytes,name}:Named,origin:string,secret?:string){
 if(!origin||!secret)throw new Refusal('Upload unavailable')
 const body=[scope,sha256,bytes,Date.now()+KEPT].join('.')
 const mac=await crypto.subtle.sign('HMAC',await keyFor(secret),message(origin,body))
 const signature=Array.from(new Uint8Array(mac),n=>n.toString(16).padStart(2,'0')).join('')
 const upload_url=origin+path+body+'.'+signature
 const local=name.split(/[\\/]/).at(-1)!.replaceAll("'","'\\''")
 return {waiting:{sha256,bytes},upload_url,upload:`curl -fsS --globoff -T './${local}' '${upload_url}'`,
  next:'Run upload in the file’s directory within 24 hours. Retry an interrupted PUT at the same address. After ready, repeat this exact asset.ingest payload with a fresh idempotency_key to store the original.'}
}

async function bodyOf(request:Request,size:number){
 const bytes=new Uint8Array(size),reader=request.body?.getReader()
 if(!reader)return null
 let at=0
 for(;;){
  const {done,value}=await reader.read()
  if(done)return at===size?bytes:null
  if(at+value.length<=size)bytes.set(value,at)
  at+=value.length
  if(at>MAX_ASSET_BYTES){await reader.cancel();return null}
 }
}

/** Only the subsequent authenticated ingest can create an original. */
export async function takeUpload(request:Request,db:D1Database,origin:string,secret:string){
 const url=new URL(request.url)
 if(!url.pathname.startsWith(path))return null
 const match=/^(([a-f0-9]{64})\.([a-f0-9]{64})\.(\d{1,7})\.(\d{13}))\.([a-f0-9]{64})$/.exec(url.pathname.slice(path.length))
 if(!match||!secret||url.origin!==origin||Number(match[5])<=Date.now()||
   !await crypto.subtle.verify('HMAC',await keyFor(secret),Uint8Array.from(match[6].match(/../g)!,v=>parseInt(v,16)),message(origin,match[1])))
  return json({error:'Invalid or expired upload. Repeat asset.ingest for a new address.'},404)
 if(request.method!=='PUT')return json({error:'PUT the named file here.'},405)
 const [,,scope,sha256,length]=match,size=Number(length)
 const bytes=await bodyOf(request,size)
 if(!bytes||await hash(bytes)!==sha256)return json({error:'File size or SHA-256 differs. Retry with the exact file or name the new file with asset.ingest.'},422)
 if(await paused({db})||await db.prepare('SELECT 1 FROM proof_erased_digests WHERE digest=? UNION ALL SELECT 1 FROM proof_protected_digests WHERE digest=? LIMIT 1').bind(sha256,sha256).first())
  return json({error:'Upload refused'},403)
 await savePart(db,staging(sha256,scope),1,encode(bytes))
 return json({state:'ready',sha256,bytes:size,next:'Repeat asset.ingest with the same payload and a new idempotency_key.'})
}
