import {json,unpack} from './proof/data.ts'
import type {Choice,Scope} from './proof/terms.ts'

// A customer can set an end date after their yes. An older archive holds the yes and not the date. The stop list
// carries the date and the use it is about, in the company's own terms, and leaves out who wrote and what they said.

/** The records of uses with an end date, where no later yes that a person stands behind replaced them. */
export const dates=`SELECT g.id,g.request_id AS requestId,g.subject,s.answer_id AS receiptId,g.scope_key AS scope,g.created_at AS at,
  json_extract(g.evidence,'$.scope.startsAt') AS startsAt,json_extract(g.evidence,'$.scope.endsAt') AS endsAt
 FROM proof_grants g JOIN proof_sources s ON g.subject='source:'||s.id
 WHERE json_extract(g.evidence,'$.outcome')='granted' AND json_extract(g.evidence,'$.scope.endsAt') IS NOT NULL
  AND NOT EXISTS(SELECT 1 FROM proof_grants n JOIN proof_grant_confirmations c ON c.grant_id=n.id
   WHERE n.request_id=g.request_id AND n.subject=g.subject AND n.scope_key=g.scope_key AND n.version>g.version)`

const v=(name:string)=>`json_extract(l.value,'$.${name}')`
interface Missing{id:string;requestId:string;subject:string;scope:string;at:number;startsAt:string|null;endsAt:string}
/** The ones this database does not hold, for a source it does hold, also where the same answer was attached again. */
const missing=`SELECT ${v('id')} AS id,${v('requestId')} AS requestId,'source:'||s.id AS subject,${v('scope')} AS scope,${v('at')} AS at,${v('startsAt')} AS startsAt,${v('endsAt')} AS endsAt
 FROM json_each(?) l JOIN proof_sources s ON s.request_id=${v('requestId')} AND ('source:'||s.id=${v('subject')} OR s.answer_id=${v('receiptId')})
 WHERE NOT EXISTS(SELECT 1 FROM proof_grants WHERE id=${v('id')}) ORDER BY at`

interface Given{id:string;language:string;scope:Scope}
const key=({publisher,purpose,channel,territory,audience}:Scope)=>json([publisher,purpose,channel,territory,audience])
const end=(scope:Scope)=>scope.endsAt??'9'

/** The yeses to the same use that this database holds and that run longer, on the page or written down. */
async function longer(db:D1Database,row:Missing):Promise<Given[]>{
 const [pages,records]=await db.batch<{id:string;terms:string}>([
  db.prepare(`SELECT id,json_extract(evidence,'$.choices') AS terms FROM proof_answers a WHERE request_id=? AND created_at<=?
   AND EXISTS(SELECT 1 FROM proof_sources WHERE request_id=a.request_id AND 'source:'||id=? AND answer_id IS NOT NULL)`).bind(row.requestId,row.at,row.subject),
  db.prepare(`SELECT id,evidence AS terms FROM proof_grants WHERE request_id=? AND subject=? AND created_at<=? AND json_extract(evidence,'$.outcome')='granted'`).bind(row.requestId,row.subject,row.at),
 ])
 const use=json((JSON.parse(row.scope) as string[]).slice(0,5))
 return [...pages.results.flatMap(({terms})=>unpack<Choice[]>(terms??'[]')),...records.results.map(({id,terms})=>({...unpack<Given>(terms),id}))]
  .filter(({scope})=>key(scope)===use&&end(scope)>row.endsAt)
}

export async function newDates(db:D1Database,list:string){
 const rows=(await db.prepare(missing).bind(list).all<Missing>()).results
 return (await Promise.all(rows.map(async row=>({row,given:await longer(db,row)})))).filter(({given})=>given.length)
}

/** What puts them back: a record that names the same terms with the earlier end. It only shortens a yes, and opens none. */
export async function dateRecords(db:D1Database,list:string,actor:string,kept:string){
 return (await newDates(db,list)).flatMap(({row,given})=>[...new Map(given.map(term=>[json(term.scope),term])).values()].map(({language,scope},at)=>{
  const evidence={outcome:'granted',authority:{holder:kept,capacity:kept,evidence:kept},language,scope:{...scope,startsAt:row.startsAt??scope.startsAt,endsAt:row.endsAt},
   revision:(JSON.parse(row.scope) as unknown[])[5]}
  // The first keeps the ID, so that the same list adds nothing when it comes again.
  return db.prepare(`INSERT OR IGNORE INTO proof_grants(id,request_id,client_key,subject,scope_key,version,evidence,actor,created_at)
   SELECT ?1,?2,'stops:'||?1,?3,?4,(SELECT COALESCE(MAX(version),0)+1 FROM proof_grants WHERE request_id=?2 AND subject=?3),?5,?6,?7`)
   .bind(at?row.id+':'+at:row.id,row.requestId,row.subject,row.scope,json(evidence),actor,row.at)
 }))
}
