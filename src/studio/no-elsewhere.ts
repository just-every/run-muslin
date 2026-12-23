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
 return async(requestId:string)=>{
  const person=await db.prepare(`SELECT ${contact} AS contact FROM proof_requests r WHERE id=?`).bind(requestId).first<{contact:string|null}>()
  const wanted=contactKeys(person?.contact??''),marks=await Promise.all(wanted.map(address=>personMark('refused',address)))
  const [noes,{results:kept}]=await Promise.all([every??=everyNo(db),
   // A no that an older archive does not hold comes with the stop list.
   db.prepare('SELECT erased_at AS at FROM studio_erased WHERE asset_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(marks)).all<{at:string}>()])
  const times=[...noes.filter(no=>no.requestId!==requestId&&no.found.some(address=>wanted.includes(address))).map(({at})=>at),...kept.map(({at})=>Date.parse(at))]
  return times.length?Math.max(...times):null
 }
}
