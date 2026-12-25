import type {ImportState} from './move/apply.ts'
import type {PermissionEvidence,SourceAsset} from './move/model.ts'
import {backWords,onlyLess,tookAllBack} from './proof/data.ts'
import {hash,Refusal,type Input,type Store} from './store.ts'

export const isNo=({decision}:PermissionEvidence)=>decision==='declined'||decision==='withdrawn'
// What a collector's consent column holds when the person did not agree. Any other word settles nothing.
// The words of the index of migration 0039 (no-elsewhere.ts) have to find each of these.
const collectorNo=/^\W*(no(pe)?(\W+(thanks|thank you))?|not (allowed|given|granted|agreed)|false|declined?|denied|refused?|rejected|withdrawn|revoked|opt(ed)?[ -]?out)\W*$/i
export const collectorSaysNo=({legacyConsent}:SourceAsset)=>collectorNo.test(legacyConsent?.choice??'')

/** What the consent column of a batch holds, word by word, and which of it counts as a no here. A word nobody reads as
 *  a no is where a refusal gets lost, so whoever imports sees them all. */
export function consentWords(sources:SourceAsset[]){
 const found=new Map<string,{said:string;records:number;countsAsNo:boolean}>()
 for(const source of sources){
  const said=source.legacyConsent?.choice?.trim()
  if(!said)continue
  const known=found.get(said)
  if(known)known.records++
  else found.set(said,{said,records:1,countsAsNo:collectorSaysNo(source)})
 }
 return [...found.values()].sort((a,b)=>b.records-a.records)
}

export async function importStates(store:Store){
 const {results}=await store.db.prepare('SELECT body FROM studio_import').all<{body:string}>()
 return results.map(row=>JSON.parse(row.body) as ImportState)
}

/** The version of each piece of evidence that counts now. A later "unknown" does not unsay a no. */
export function standing(permissions:ImportState['permissions']){
 const found=new Map<string,PermissionEvidence>()
 for(const entry of [...permissions].sort((a,b)=>a.version-b.version)){
  const held=found.get(entry.id)
  if(!held||entry.decision!=='unknown'||!isNo(held))found.set(entry.id,entry)
 }
 return [...found.values()]
}

/** Nobody knows which month 3/4/2026 is in, and a date still to come is a mistake. Neither says what came first. */
export function moment(value=''){
 const at=/^\s*\d{1,2}\D\d{1,2}\D\d/.test(value)?NaN:Date.parse(value)
 return at<=Date.now()?at:NaN
}

/** Whether the person's own last word on this record is no or stop. Only a yes known to be later undoes the collector's
 *  no. Without a clear date on both, the no stands. */
export function saysNo({source,permissions}:ImportState){
 const now=standing(permissions)
 return now.some(isNo)||collectorSaysNo(source)&&!now.some(entry=>entry.action==='publication'&&entry.decision==='allowed'&&
  moment(entry.recordedAt)>moment(source.legacyConsent?.date))
}
/** Whether a no was ever recorded, even if a later yes replaced it. */
export const everNo=({source,permissions}:ImportState)=>permissions.some(isNo)||collectorSaysNo(source)

/** Quotes, recordings and anything else a named person gave. Reading it needs studio:evidence:source. */
export const fromCustomer=({kind,contributor,legacyConsent}:SourceAsset)=>kind==='proof'||!!contributor||!!legacyConsent
/** The same rule in the database, as the source of each library original. */
export async function customerOriginals(db:D1Database){
 const {results}=await db.prepare(`SELECT 'import:'||id AS source FROM studio_import WHERE json_extract(body,'$.source.kind')='proof'
  OR json_type(body,'$.source.contributor') IS NOT NULL OR json_type(body,'$.source.legacyConsent') IS NOT NULL`).all<{source:string}>()
 return new Set(results.map(row=>row.source))
}

// A quote mark can wrap an address. Inside its name it is a letter of it, as in o'brien@.
const written=(value:string):string[]=>value.toLowerCase().match(/[^\s<>()"',;:]+(?:'[^\s<>()"',;:]+)*@[^\s<>()"',;:]+/g)??[]
// One address has one spelling here. Old exports hold it with curly quotes, invisible characters, accents in two
// parts or the full stop of a sentence, and a no has to be found under each of them.
const tidy=(value:string)=>value.normalize('NFKC').replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069]/g,'').replace(/[‘’]/g,"'").replace(/[“”„‟«»‹›]/g,'"')
const kept=(value:string)=>written(tidy(value)).map(address=>address.replace(/[.!?]+$/,''))
// A mail program writes ann@müller.example as ann@xn--mller-kva.example. It is one mailbox.
const oneDomain=(address:string)=>address.replace(/[^@]*[^\x00-\x7f@][^@]*$/,domain=>{try{return new URL('http://'+domain).hostname}catch{return domain}})
// A link, a list or a page's own marks can stand around an address: [ann@x], mailto:ann@x?subject=Hi, ann@x|bob@x.
const bare=(found:string)=>found.match(/[^@[\]]+@[\p{L}\p{N}\p{M}._。-]+/gu)?.map(address=>oneDomain(address.replace(/^[/?&|{*=`]+(?=[^@])/,'').replace(/[.]+$/,'')))??[found]
export const addresses=(value?:string):string[]=>[...new Set(kept(value??'').flatMap(bare))]
/** Every spelling a mark can have been kept under: marks made before addresses had one spelling do not change. */
export const spellings=(value?:string):string[]=>[...new Set([...addresses(value),...kept(value??''),...written(value??'')])]
/** What requests to a person are found by: every address in the contact, or whatever was typed when it holds none. */
export const contactKeys=(value:string)=>{
 const found=addresses(value)
 return found.length?found:[value.trim().toLowerCase()]
}
export const plain=(value?:string)=>value?.normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ')
export const people=({source,permissions}:ImportState)=>[source.contributor?.email,source.contributor?.name,...permissions.map(entry=>entry.authority)]

/** The addresses of whoever gave this record. Proof that names nobody belongs to whoever answered for it. */
export const giverAddresses=({kind,contributor}:SourceAsset,permissions:readonly{authority?:string}[])=>[...new Set(
 (contributor?[contributor.email,contributor.name]:kind==='proof'?permissions.map(entry=>entry.authority):[]).flatMap(spellings))]
/** Kept when a person is erased, so that nothing of theirs is brought back. The address itself is not kept. */
export const addressMarker=async(address:string)=>'address_'+await hash(new TextEncoder().encode('muslin-erased-address/1\n'+address))
/** Kept when an older archive is put back that knows nothing of this person's stop, their no to everything, or that they were asked.
 *  `erased` stays when a request is erased: Muslin writes to that person no more, and an import can still name them. */
export const personMark=async(kind:'stopped'|'refused'|'asked'|'erased',address:string)=>kind+'_'+await hash(new TextEncoder().encode(`muslin-${kind}-address/1\n${address}`))
export const erasedMarks=async(found:string[])=>Promise.all(found.flatMap(address=>[addressMarker(address),personMark('erased',address)]))
export async function erasedAddress(db:Pick<D1Database,'prepare'>,found:string[]){
 return !!found.length&&!!await db.prepare('SELECT 1 FROM studio_erased WHERE asset_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(await erasedMarks(found))).first()
}
async function marked(store:Store,kind:'stopped'|'asked',found:string[]){
 const marks=await Promise.all(found.map(address=>personMark(kind,address)))
 return !!marks.length&&!!await store.db.prepare('SELECT 1 FROM studio_erased WHERE asset_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(marks)).first()
}

/** Records that say no, by each address they name. */
export function noByAddress(states:ImportState[]){
 const found=new Map<string,string[]>()
 for(const state of states)if(saysNo(state))for(const address of new Set(people(state).flatMap(addresses)))
  found.set(address,[...found.get(address)??[],state.source.id])
 return found
}

/** Imported records in which this person said no: surely, by address, or possibly, by name alone. An erased person is not asked again either. */
export async function importedNo(store:Store,{name,contact}:{name?:unknown;contact?:unknown}){
 const states=(await importStates(store)).filter(saysNo),known=noByAddress(states)
 const contacts=spellings(String(contact??'')),erased=await erasedAddress(store.db,contacts)
 const sure=new Set(contacts.flatMap(address=>known.get(address)??[]))
 const called=plain(String(name??''))
 const possible=states.filter(state=>!sure.has(state.source.id)&&!!called&&people(state).some(value=>plain(value)===called))
 const [stopped,asked]=await Promise.all([marked(store,'stopped',contacts),marked(store,'asked',contacts)])
 return {sure:[...sure],possible:possible.map(state=>state.source.id),erased,stopped,asked}
}

export const wasErased='This person was erased here, and Muslin writes to nobody who was.',saidStop='This person said no or stop here before an older backup was put back.',leaveOut='Leave them out. Only a person signed in to the studio can decide to ask again, and gives them the link by hand'
// The no can arrive after the request was prepared. An answer given here since, or an attempt already made, stands.
export async function noBefore(store:Store,input:Input):Promise<{code:'took_back'|'less'|'stopped'}|{code:'imported';records:string[]}|null>{
 const back=await store.db.prepare(`SELECT ${onlyLess('r.id')} AS less FROM proof_requests r WHERE id=? AND owner=? AND ${tookAllBack('r.id')}
  AND NOT EXISTS(SELECT 1 FROM proof_transport WHERE request_id=r.id AND client_key=?)`)
  .bind(String(input.requestId),store.actor,String(input.key)).first<{less:number}>()
 if(back)return {code:back.less?'less':'took_back'}
 const row=await store.db.prepare(`SELECT json_extract(specification,'$.participant.contact') AS contact FROM proof_requests r WHERE id=? AND owner=?
  AND NOT EXISTS(SELECT 1 FROM proof_answers WHERE request_id=r.id AND outcome='returned')
  AND NOT EXISTS(SELECT 1 FROM proof_transport WHERE request_id=r.id AND client_key=?)`)
  .bind(String(input.requestId),store.actor,String(input.key)).first<{contact:string}>()
 const {sure,stopped}=row?await importedNo(store,row):{sure:[],stopped:false}
 return sure.length?{code:'imported',records:sure}:stopped?{code:'stopped'}:null
}
/** The same no in the words an agent reads. */
export async function refuseAfterNo(store:Store,input:Input){
 const no=await noBefore(store,input)
 if(no)throw new Refusal(no.code==='imported'?`This person said no, in imported ${no.records.join(', ')}. Nothing was sent. Leave them out. Only a person signed in to the studio can decide to ask again`
  :no.code==='stopped'?`${saidStop} Nothing was sent. ${leaveOut}`:backWords(no.code==='less'))
}
