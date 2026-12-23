import {json,unpack} from './proof/data.ts'
import type {Specification} from './proof/terms.ts'

// A no from a letter or a call stands in the permission records of one source, not on the customer's page. The stop
// list carries which use it is about, in the company's own terms, and leaves out who wrote and what they said.

/** The newest no to a use. One in a letter of its own stays on the list whatever came after it, because it ended the yeses
 *  from before for good. One kept with the answer on the page is lifted by a later yes of the customer that a person stands behind. */
export const letters=`SELECT g.id,g.request_id AS requestId,g.subject,s.answer_id AS receiptId,g.scope_key AS scope,g.created_at AS at
 FROM proof_grants g JOIN proof_requests r ON r.id=g.request_id LEFT JOIN proof_sources s ON g.subject='source:'||s.id
 WHERE json_extract(g.evidence,'$.outcome')='declined'
  AND NOT EXISTS(SELECT 1 FROM proof_grants n WHERE n.request_id=g.request_id AND n.subject=g.subject AND n.scope_key=g.scope_key AND n.version>g.version
   AND (json_extract(n.evidence,'$.outcome')='declined' OR s.answer_id IS NOT NULL AND EXISTS(SELECT 1 FROM proof_grant_confirmations WHERE grant_id=n.id)
    AND json_extract(n.evidence,'$.authority.holder')=json_extract(r.specification,'$.participant.name')))`

const v=(name:string)=>`json_extract(l.value,'$.${name}')`
/** The ones not in force here yet. An answer attached again after the backup is another source of the same answer. A letter
 *  that is not here keeps its own source, and its no counts for every yes to that use this customer gave before it. */
const missing=`SELECT * FROM (SELECT ${v('id')} AS id,r.id AS requestId,r.specification,${v('scope')} AS scope,${v('at')} AS at,
  coalesce((SELECT 'source:'||id FROM proof_sources WHERE request_id=r.id AND ('source:'||id=${v('subject')} OR answer_id=${v('receiptId')})),${v('subject')}) AS subject
  FROM json_each(?) l JOIN proof_requests r ON r.id=${v('requestId')}) q
 WHERE q.subject IS NOT NULL AND NOT EXISTS(SELECT 1 FROM proof_grants g WHERE g.id=q.id
  OR g.request_id=q.requestId AND g.subject=q.subject AND g.scope_key=q.scope AND g.created_at>=q.at
   AND (json_extract(g.evidence,'$.outcome')='declined' OR EXISTS(SELECT 1 FROM proof_grant_confirmations WHERE grant_id=g.id))) ORDER BY q.at`
export const missingLetters=`SELECT count(*) AS n FROM (${missing})`

export const readable=(scope:unknown)=>{
 try{return typeof scope==='string'&&(JSON.parse(scope) as unknown[]).length===6}catch{return false}
}

/** What puts them back, each as the next version of its source, so a later letter can still allow the use again. */
export async function letterRecords(db:D1Database,list:string,actor:string,kept:string){
 const {results}=await db.prepare(missing).bind(list).all<{id:string;requestId:string;specification:string;scope:string;at:number;subject:string}>()
 return results.map(row=>{
  const [publisher,purpose,channel,territory,audience,revision]=unpack<unknown[]>(row.scope)
  const evidence={outcome:'declined',authority:{holder:unpack<Specification>(row.specification).participant.name,capacity:kept,evidence:kept},language:kept,
   scope:{publisher,purpose,channel,territory,audience,handoffs:[],edits:[],attribution:'',disclosure:'',startsAt:null,endsAt:null},revision}
  return db.prepare(`INSERT OR IGNORE INTO proof_grants(id,request_id,client_key,subject,scope_key,version,evidence,actor,created_at)
   SELECT ?1,?2,'stops:'||?1,?3,?4,(SELECT COALESCE(MAX(version),0)+1 FROM proof_grants WHERE request_id=?2 AND subject=?3),?5,?6,?7`)
   .bind(row.id,row.requestId,row.subject,row.scope,json(evidence),actor,row.at)
 })
}
