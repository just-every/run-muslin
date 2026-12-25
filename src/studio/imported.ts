import type {ImportState} from './move/apply.ts'
import {rowAssetIds} from './move/identity.ts'
import {evidenceStatus,type EvidenceStatus} from './move/preview.ts'
import {product} from './move/model.ts'
import {id,list} from './move/value.ts'
import {search,type Asset} from './library/index.ts'
import {agentAdmission} from './agent/native.ts'
import {contactKeys,everNo,fromCustomer,importStates,noByAddress,saysNo,standing} from './import-consent.ts'
import {noesHere} from './closed-uses.ts'
import {allowedUses} from './proof/allowed-uses.ts'
import {isHolder,recordsOf} from './proof/records.ts'
import {recordedPermissions,writtenUses} from './proof/rights.ts'
import {onlyLess,tookAllBack} from './proof/data.ts'
import {ownFile} from './vouch.ts'
import {mailOf,type Mail} from './proof/cancellation.ts'
import {cancelled} from './proof/requests.ts'
import {field,Refusal,type Input,type Store} from './store.ts'

type Permission=EvidenceStatus|'company'
const statuses:Permission[]=['withdrawn','declined','documented','not-started','expired','incomplete','unmatched-source','unknown','company']
const ended=['removed','expired']
const filters=['query','assetId','imported','kind','permission','inUse','asked','limit','offset','look','part']

// Lower case without accents, so "ostersund" finds Östersund and "zdjecie" finds zdjęcie.
const letters:Record<string,string>={ł:'l',ø:'o',đ:'d',ß:'ss',æ:'ae',œ:'oe',þ:'th',ð:'d'}
const fold=(value:string)=>value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[łøđßæœþð]/g,letter=>letters[letter])

// What the old records say, judged today. It describes supplied evidence and never authorizes a use here.
export function permissionOf(state:ImportState,company:boolean,now:string):Permission{
 const {source}=state,found=new Set<Permission>()
 for(const entry of standing(state.permissions)){
  // A yes that has run out is over, whether or not its original came along.
  const status=entry.decision==='allowed'&&entry.scope?.endsAt&&entry.scope.endsAt<=now?'expired':evidenceStatus(entry,source,now)
  // Agreeing to be recorded allows no use. Refusing to be is still a no.
  if(entry.action==='publication'||status==='declined'||status==='withdrawn')found.add(status)
 }
 // An old "yes" without its terms is a trace of an answer, not a permission. An old "no" is a no.
 if(source.legacyConsent?.choice)found.add(saysNo(state)?'declined':'incomplete')
 return statuses.find(status=>found.has(status))??(company&&ownFile(state)?'company':'unknown')
}

/** Requests of colleagues to one address. An operator reads only their own, so these carry no name or words. */
export async function requestsOfOthers(store:Store,address:string){
 const {results}=await store.db.prepare(`SELECT id,json_extract(specification,'$.participant.contact') AS contact,
   EXISTS(SELECT 1 FROM proof_answers a WHERE a.request_id=r.id AND a.review_id IS NULL AND a.outcome='declined') OR ${tookAllBack('r.id')} AS declined
  FROM proof_requests r WHERE owner<>? ORDER BY created_at`).bind(store.actor).all<{id:string;contact:string;declined:number}>()
 const wanted=contactKeys(address)
 return results.filter(({contact})=>contactKeys(contact).some(key=>wanted.includes(key))).map(({id,declined})=>({id,declined}))
}

type Heard={id:string;owner:string;name:string;contact:string;at:number|null;declined:number;back:number|null;less:number}
/** What one request says of its customer: when they last answered, said yes or said no, and whether they left a no. Null when nobody heard from them. */
async function heardIn(db:D1Database,{id,owner,name,at,declined,back,less}:Heard){
 const known=noesHere(db),[closed,{records},words]=await Promise.all([known.closed([id]).then(of=>of(id)),recordedPermissions(db,owner,{requestId:id},known),recordsOf(db,[id]).then(of=>of(id))])
 // A no counts from the day it was written down: the mail it is kept with can be the older one that said yes. One that a
 // stop list brought back can be about a mail that is not here.
 const noes=words.flatMap(({records})=>records).filter(record=>record.outcome==='declined'&&isHolder(record,name))
 const heard=[...closed.map(no=>no.at),...back===null?[]:[back],...noes.map(no=>no.at),
  ...records.flatMap(record=>record.own&&record.outcome==='granted'&&record.confirmed?[Date.parse(record.givenAt)]:[])]
 if(at===null&&!heard.length)return null
 const {allowed,past,refusedByLetter}=await allowedUses(db,id,known)
 // A yes that ran until its last day is no no.
 const left=allowed.length+past.length>0||writtenUses(records).length>0
 const no=!left&&(!!declined||refusedByLetter||closed.length>0||at===null&&(noes.length>0||records.some(record=>record.refusedSince)))
 return {at:Math.max(at??0,...heard),no:back?less?'less':'no':no?'no':null}
}
/** Whether this address last said no to anybody here: it declined the request it was last heard in, took back everything it
 *  gave for it, or refused the last of its uses in a mail or a call. A story or a yes given since counts for more. */
export const lastSaidNo=async(store:Store,address:string)=>!!await lastNo(store,address)
/** The same, apart from a wish to allow less for everything: that is no no, and asks for new terms in a new request. */
export const lastNo=async(store:Store,address:string)=>(await (await lastWords(store))(address))?.no??null
/** When each address was last heard here and whether that was a no, with one read of the requests for all of them. */
export async function lastWords(store:Store){
 const {results}=await store.db.prepare(`SELECT r.id,r.owner,json_extract(r.specification,'$.participant.name') AS name,json_extract(r.specification,'$.participant.contact') AS contact,a.created_at AS at,
   coalesce(a.outcome='declined',0) AS declined,(SELECT MAX(created_at) FROM proof_withdrawals w WHERE w.answer_id=a.id AND w.choice='private_intake') AS back,${onlyLess('r.id')} AS less
  FROM proof_requests r LEFT JOIN proof_answers a ON a.request_id=r.id AND a.review_id IS NULL
  WHERE a.id IS NOT NULL OR EXISTS(SELECT 1 FROM proof_grants g WHERE g.request_id=r.id) ORDER BY a.created_at DESC,a.rowid DESC`).all<Heard>()
 return async(address:string)=>{
  const wanted=contactKeys(address),theirs=results.filter(({contact})=>contactKeys(contact).some(key=>wanted.includes(key)))
  const heard=(await Promise.all(theirs.map(row=>heardIn(store.db,row)))).filter(row=>row!==null)
  return heard.reduce<typeof heard[number]|null>((last,row)=>!last||row.at>last.at?row:last,null)
 }
}

type Request={requestId:string;name:string;state:string;mail?:Mail;opened?:true}
/** How far a request `r` has come. An answer counts before a cancellation, and that before what was sent or opened. */
export const requestStage=`COALESCE((SELECT outcome FROM proof_answers a WHERE a.request_id=r.id AND a.review_id IS NULL ORDER BY created_at LIMIT 1),
   CASE WHEN ${cancelled} THEN 'cancelled' WHEN EXISTS(SELECT 1 FROM proof_links l WHERE l.request_id=r.id AND l.review_id IS NULL AND l.opened_at IS NOT NULL) THEN 'opened'
    WHEN EXISTS(SELECT 1 FROM proof_transport t WHERE t.request_id=r.id AND t.state='sent') THEN 'sent' ELSE 'prepared' END)`
export async function requestsByContact(store:Store){
 const {results}=await store.db.prepare(`SELECT id,json_extract(specification,'$.participant.name') AS name,json_extract(specification,'$.participant.contact') AS contact,
  ${requestStage} AS state,${mailOf} AS mail,EXISTS(SELECT 1 FROM proof_links l WHERE l.request_id=r.id AND l.review_id IS NULL AND l.opened_at IS NOT NULL) AS opened
  FROM proof_requests r WHERE owner=? ORDER BY created_at`).bind(store.actor).all<{id:string;name:string;contact:string;state:string;mail:Mail;opened:number}>()
 const found=new Map<string,Request[]>()
 // A cancelled request says whether its mail had left or its page was opened: then the person knows of it, and hears from the company twice.
 for(const {id,name,contact,state,mail,opened} of results)for(const key of contactKeys(contact))
  found.set(key,[...found.get(key)??[],{requestId:id,name,state,...(state==='cancelled'&&{...(mail!=='not_sent'&&{mail}),...(opened&&{opened:true as const})})}])
 return (contact:string)=>{
  const theirs=contactKeys(contact).flatMap(key=>found.get(key)??[])
  return theirs.filter(({requestId},at)=>theirs.findIndex(other=>other.requestId===requestId)===at)
 }
}

function whole(input:Input,key:string,fallback:number,min:number,max:number){
 const value=input[key]??fallback
 if(typeof value!=='number'||!Number.isInteger(value)||value<min)throw new Refusal(`Check ${key}: a whole number from ${min} to ${max}`)
 return Math.min(value,max)
}
function flag(input:Input,key:string){
 const value=input[key]??null
 if(value!==null&&typeof value!=='boolean')throw new Refusal(`Check ${key}: true or false`)
 return value
}
function choice(input:Input,key:string,allowed:readonly string[]){
 const value=input[key]??null
 if(value!==null&&!allowed.includes(String(value)))throw new Refusal(`Check ${key}: one of ${allowed.join(', ')}`)
 return value as string|null
}

export const filtered=(input:Input)=>filters.some(key=>input[key]!==undefined&&input[key]!==null)

/** Originals and imported records together. Every imported fact sits under `imported`, so it is never read as this studio's own evidence. */
export async function searchSources(store:Store,input:Input){
 const agent=agentAdmission(input)
 const source=!agent||agent.scopes.includes('studio:evidence:source')
 const query=input.query==null?[]:fold(field(input,'query',500)).split(/\s+/)
 const kind=choice(input,'kind',['customer','creative']),permission=choice(input,'permission',[...statuses,'uncovered'])
 const limit=whole(input,'limit',25,1,100),offset=whole(input,'offset',0,0,1e6)
 const onlyImported=flag(input,'imported'),inUse=flag(input,'inUse'),asked=flag(input,'asked')
 const assetId=input.assetId==null?null:field(input,'assetId')
 const [assets,states,requests]=await Promise.all([search(store.db),importStates(store),requestsByContact(store)])
 const now=new Date().toISOString(),copies=new Map<string,Asset>(),used=new Set<string>()
 for(const asset of assets)if(asset.source.startsWith('import:'))copies.set(asset.source.slice(7),asset)
 const refusals=noByAddress(states)
 const customer=(asset:Asset)=>asset.origin==='customer'||asset.source.startsWith('proof:')
 states.sort(({source:a},{source:b})=>{
  const left=JSON.stringify(a.source),right=JSON.stringify(b.source)
  return left<right?-1:left>right?1:0
 })
 const records=states.map(state=>{
  const {source:record}=state,asset=copies.get(record.id)
  if(asset)used.add(asset.id)
  const {product,...ref}=record.source,contact=record.contributor?.email
  const no=contact?[...new Set(contactKeys(contact).flatMap(key=>refusals.get(key)??[]))]:[]
  return {private:fromCustomer(record),asset,digest:record.original?.sha256,imported:{
   recordId:record.id,from:product,...ref,kind:record.kind==='proof'?'customer':'creative',title:record.title,text:record.text,
   contributor:record.contributor,sourceDate:record.sourceDate,otherColumns:record.otherColumns?.values,permission:permissionOf(state,asset?.origin==='company',now),
   ...(source&&{evidence:state.permissions,legacyConsent:record.legacyConsent}),uses:record.uses,legacyLinks:record.legacyLinks,
   missingOriginal:!!record.media&&!record.original,file:record.original?.path,
   // Pictures and papers kept beside the words. They travel in archive.export.
   ...(record.attachments.length&&{attachments:record.attachments.map(file=>file.path)}),requests:contact?requests(contact):[],
   // The same person can have said no on another record.
   ...(no.length&&{saidNo:no}),
  }}
 })
 const all=[...records,...assets.filter(asset=>!used.has(asset.id)).map(asset=>({private:customer(asset),asset,digest:asset.digest,imported:undefined}))]
 const matching=all.filter(({asset,imported})=>{
  if(assetId!==null&&asset?.id!==assetId)return false
  if(onlyImported!==null&&!!imported!==onlyImported)return false
  if(kind&&(imported?imported.kind==='customer':!!asset&&customer(asset))!==(kind==='customer'))return false
  if(permission&&(!imported||(permission==='uncovered'?['documented','company'].includes(imported.permission):imported.permission!==permission)))return false
  // An unknown state may still be up. Only a use seen to have ended is left out.
  if(inUse!==null&&!!imported?.uses.some(use=>!ended.includes(use.observedState))!==inUse)return false
  if(asked!==null&&(!imported?.contributor||imported.requests.length>0!==asked))return false
  if(!query.length)return true
  const {requests:_requests,evidence,...facts}=imported??{requests:[],evidence:[]}
  const text=fold(JSON.stringify([asset?.name,asset?.capturedAt,asset?.source,Object.values(facts),(evidence??[]).map(entry=>[entry.terms,entry.reference])]))
  return query.every(word=>text.includes(word))
 })
 const visible=matching.filter(entry=>!entry.private||source&&(!!entry.imported||entry.asset?.actor===store.actor))
 // Every customer record, whatever was asked, so a search word can't be tested against what is held back.
 const withheld=source?0:all.filter(entry=>entry.private).length
 const sameBytes=new Map<string,{assetId?:string;sourceId?:string;name?:string}[]>()
 for(const {digest,asset,imported,private:hidden} of all)if(digest&&(!hidden||source))
  sameBytes.set(digest,[...sameBytes.get(digest)??[],{assetId:asset?.id,sourceId:imported?.sourceId,name:asset?.name}])
 const permissions:Partial<Record<Permission,number>>={}
 for(const {imported} of visible)if(imported)permissions[imported.permission]=(permissions[imported.permission]??0)+1
 const page=visible.slice(offset,offset+limit)
 return {
  items:page.map(({asset,imported,digest})=>({...(asset??{id:null}),...(imported&&{imported}),
   sameBytes:(digest?sameBytes.get(digest)??[]:[]).filter(other=>asset?other.assetId!==asset.id:other.sourceId!==imported?.sourceId).slice(0,10)})),
  total:visible.length,...(offset+limit<visible.length&&{nextOffset:offset+limit}),
  counts:{imported:visible.filter(entry=>entry.imported).length,missingOriginals:visible.filter(entry=>entry.imported?.missingOriginal).length,permissions},
  // Say that something was left out, so an empty answer is not read as "nothing".
  ...(withheld&&{withheld,withheldNeeds:'studio:evidence:source'}),
 }
}

const unreferenced=`digest NOT IN (
  SELECT json_extract(body,'$.source.original.sha256') FROM studio_import WHERE json_extract(body,'$.source.original.sha256') IS NOT NULL
  UNION SELECT json_extract(a.value,'$.sha256') FROM studio_import i JOIN json_each(i.body,'$.source.attachments') a)`

/** Every name an erased record can come back under: its own, and those its row would get in a file without IDs. */
export async function importedNames(db:D1Database,recordId:string){
 const row=await db.prepare('SELECT body FROM studio_import WHERE id=?').bind(recordId).first<{body:string}>()
 return row?[recordId,...await rowAssetIds((JSON.parse(row.body) as ImportState).source)]:[recordId]
}

/** Drops imported records whose library copy is already gone, then the bytes no other record holds. */
export const forgetImports=(db:D1Database,ids:string[])=>{
 const refs=JSON.stringify(ids)
 const digests=`SELECT json_extract(body,'$.source.original.sha256') FROM studio_import WHERE id IN (SELECT value FROM json_each(?1))
  UNION SELECT json_extract(a.value,'$.sha256') FROM studio_import i JOIN json_each(i.body,'$.source.attachments') a WHERE i.id IN (SELECT value FROM json_each(?1))`
 return {digests:()=>db.prepare(digests).bind(refs).raw<[string|null]>().then(rows=>rows.flatMap(([digest])=>digest??[])),
  records:db.prepare(`DELETE FROM studio_import WHERE id IN (SELECT value FROM json_each(?))
   AND NOT EXISTS(SELECT 1 FROM studio_library_assets a WHERE a.source='import:'||studio_import.id)`).bind(refs),
  files:(found:string[])=>db.prepare(`DELETE FROM studio_files WHERE digest IN (SELECT value FROM json_each(?)) AND ${unreferenced}`).bind(JSON.stringify(found))}
}

const sourceIds=(input:Input)=>input.sourceIds==null?null:new Set(list(id,1000)(input.sourceIds,'sourceIds'))
/** The imported records an undo is about. */
export async function undoSelection(store:Store,input:Input){
 const from=product(input.product,'product'),sourceSet=id(input.sourceSet,'sourceSet'),wanted=sourceIds(input)
 return (await importStates(store)).filter(({source:{source}})=>
  source.product===from&&source.sourceSet===sourceSet&&(!wanted||wanted.has(source.sourceId)))
}
/** Takes an import back. A record that is in use here, or that says no, stays and is named. */
export async function undoImport(store:Store,input:Input){
 const {product:_product,sourceSet:_set,sourceIds:_ids,...extra}=input
 if(Object.keys(extra).length)throw new Refusal('Send only product, sourceSet and sourceIds. Remove '+Object.keys(extra).join(', '))
 const wanted=sourceIds(input),states=await undoSelection(store,input)
 const present=new Set(states.map(({source})=>source.source.sourceId))
 // A customer's no must outlive a changed mind about the import.
 const refused=new Set(states.filter(everNo).map(({source})=>source.id))
 const ids=states.map(({source})=>source.id).filter(key=>!refused.has(key))
 if(ids.length){
  const forget=forgetImports(store.db,ids),digests=await forget.digests()
  await store.commit([
   store.db.prepare(`DELETE FROM studio_library_assets WHERE source IN (SELECT 'import:'||value FROM json_each(?))
    AND id NOT IN (SELECT asset_id FROM studio_ingredients)`).bind(JSON.stringify(ids)),
   forget.records,forget.files(digests),
  ])
 }
 const {results}=await store.db.prepare('SELECT id FROM studio_import WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all<{id:string}>()
 const left=new Set(results.map(row=>row.id))
 const name=({source}:ImportState)=>({recordId:source.id,...source.source})
 return {
  removed:states.filter(({source})=>!refused.has(source.id)&&!left.has(source.id)).map(name),
  kept:states.filter(({source})=>refused.has(source.id)||left.has(source.id)).map(state=>({...name(state),
   reason:refused.has(state.source.id)?'Its evidence says no or stop, which has to stay on record':'A permission or a version here already uses it'})),
  notFound:[...wanted??[]].filter(sourceId=>!present.has(sourceId)),
 }
}
