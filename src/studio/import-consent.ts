import type {ImportState} from './move/apply.ts'
import type {PermissionEvidence,SourceAsset} from './move/model.ts'
import type {Store} from './store.ts'

const isNo=({decision}:PermissionEvidence)=>decision==='declined'||decision==='withdrawn'
// What a collector's consent column holds when the person did not agree. Any other word settles nothing.
const collectorNo=/^\W*(no|false|declined?|denied|refused?|rejected|withdrawn|revoked|opt(ed)?[ -]?out)\W*$/i
const collectorSaysNo=({legacyConsent}:SourceAsset)=>collectorNo.test(legacyConsent?.choice??'')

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

/** Whether the person's own last word on this record is no or stop. */
export function saysNo({source,permissions}:ImportState){
 const now=standing(permissions)
 return now.some(isNo)||collectorSaysNo(source)&&!now.some(entry=>entry.action==='publication'&&entry.decision==='allowed')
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

const addresses=(value?:string)=>value?.toLowerCase().match(/[^\s<>()"',;:]+@[^\s<>()"',;:]+/g)??[]
const plain=(value?:string)=>value?.normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ')
const people=({source,permissions}:ImportState)=>[source.contributor?.email,source.contributor?.name,...permissions.map(entry=>entry.authority)]

/** Records that say no, by each address they name. */
export function noByAddress(states:ImportState[]){
 const found=new Map<string,string[]>()
 for(const state of states)if(saysNo(state))for(const address of new Set(people(state).flatMap(addresses)))
  found.set(address,[...found.get(address)??[],state.source.id])
 return found
}

/** Imported records in which this person said no: surely, by address, or possibly, by name alone. */
export async function importedNo(store:Store,{name,contact}:{name?:unknown;contact?:unknown}){
 const states=(await importStates(store)).filter(saysNo),known=noByAddress(states)
 const sure=new Set(addresses(String(contact??'')).flatMap(address=>known.get(address)??[]))
 const called=plain(String(name??''))
 const possible=states.filter(state=>!sure.has(state.source.id)&&!!called&&people(state).some(value=>plain(value)===called))
 return {sure:[...sure],possible:possible.map(state=>state.source.id)}
}
