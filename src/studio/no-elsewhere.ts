import type {ImportState} from './move/apply.ts'
import {addresses,collectorSaysNo,contactKeys,isNo,moment,people,personMark,saysNo,standing} from './import-consent.ts'

// A no to everything can stand where a yes by mail does not see it: on the page of another request to the same person,
// or in a record another product exported. It is found by the address they were asked at.
type Db=Pick<D1Database,'prepare'>

// The words of the index of migration 0039. With exactly these the database reads the records that hold a no and no others.
const choice="lower(json_extract(body,'$.source.legacyConsent.choice'))"
export const refusals=[`instr(body,'"decision":"declined"')>0`,`instr(body,'"decision":"withdrawn"')>0`,
 ...['no','false','decline','denied','refuse','reject','withdrawn','revoked','opt'].map(word=>`${choice} GLOB '*${word}*'`)].join(' OR ')
const contact="json_extract(r.specification,'$.participant.contact')"

// A day, not a time: whatever happened on it can have happened at its end. A month or a year alone settles nothing.
const latest=(value='')=>{
 const at=/^\s*\d{4}(\D\d{1,2})?\s*$/.test(value)?NaN:moment(value)
 return Number.isNaN(at)?Infinity:/\d:\d/.test(value)?at:at+86_399_999
}

/** Every no to everything, with whose it is and the latest it can have been said. Without a clear date that is Infinity:
 *  it can be later than any yes. */
export async function everyNo(db:Db){
 const [records,pages]=await Promise.all([
  db.prepare(`SELECT body FROM studio_import WHERE ${refusals}`).all<{body:string}>(),
  db.prepare(`SELECT r.id AS requestId,${contact} AS contact,a.created_at AS at FROM proof_answers a JOIN proof_requests r ON r.id=a.request_id
    WHERE a.outcome='declined' AND a.review_id IS NULL
   UNION ALL SELECT r.id,${contact},w.created_at FROM proof_withdrawals w JOIN proof_answers a ON a.id=w.answer_id JOIN proof_requests r ON r.id=a.request_id
    WHERE w.choice='private_intake'`).all<{requestId:string;contact:string|null;at:number}>(),
 ])
 return [
  ...pages.results.map(({requestId,contact,at})=>({requestId,found:contactKeys(contact??''),at})),
  ...records.results.map(row=>JSON.parse(row.body) as ImportState).filter(saysNo).map(state=>({requestId:null,found:people(state).flatMap(addresses),
   at:Math.max(...standing(state.permissions).filter(isNo).map(entry=>latest(entry.recordedAt)),
    ...collectorSaysNo(state.source)?[latest(state.source.legacyConsent?.date)]:[])})),
 ]
}

/** The latest that whoever a request is to can have said no to everything elsewhere, or null. One reader reads each no once. */
export function noElsewhere(db:Db){
 let every:ReturnType<typeof everyNo>|undefined
 return async(requestIds:string[])=>{
  const asked=(await db.prepare(`SELECT r.id,${contact} AS contact FROM proof_requests r WHERE r.id IN (SELECT value FROM json_each(?))`)
   .bind(JSON.stringify(requestIds)).all<{id:string;contact:string|null}>()).results
  const persons=await Promise.all(asked.map(async({id,contact})=>{
   const wanted=contactKeys(contact??'')
   return {id,wanted,marks:await Promise.all(wanted.map(address=>personMark('refused',address)))}
  }))
  const [noes,{results}]=await Promise.all([every??=everyNo(db),
   // A no that an older archive does not hold comes with the stop list.
   db.prepare('SELECT asset_id AS id,erased_at AS at FROM studio_erased WHERE asset_id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(persons.flatMap(({marks})=>marks))).all<{id:string;at:string}>()])
  const kept=new Map(results.map(({id,at})=>[id,Date.parse(at)])),said=new Map<string,typeof noes>()
  for(const no of noes)for(const address of no.found){
   const known=said.get(address)
   if(known)known.push(no)
   else said.set(address,[no])
  }
  const latest=new Map(persons.map(({id,wanted,marks})=>{
   const times=[...wanted.flatMap(address=>said.get(address)??[]).filter(no=>no.requestId!==id).map(({at})=>at),...marks.flatMap(mark=>kept.get(mark)??[])]
   return [id,times.length?Math.max(...times):null]
  }))
  return (requestId:string)=>latest.get(requestId)??null
 }
}
