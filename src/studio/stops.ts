import {isOwner} from './access.ts'
import {eraseCopies} from './agent/erase.ts'
import {closedBy} from './closed-uses.ts'
import {eraseParticipant} from './custody-erasure.ts'
import {custodyGrants} from './custody-rights.ts'
import {removeSources} from './erasure.ts'
import {containWithdrawn} from './handoff.ts'
import {linkEnds} from './left-links.ts'
import {addresses,addressMarker,giverAddresses,importStates,noByAddress,personMark,spellings} from './import-consent.ts'
import {eligibleGrants,notRefused,permissions,type Restriction} from './permissions.ts'
import {erasedAmong,forgetStops,hearMarks} from './letters/stops.ts'
import type {AnswerEvidence} from './proof/answers.ts'
import {closeCancelled,unanswered} from './proof/cancellation.ts'
import {digest,json,unpack} from './proof/data.ts'
import type {Specification,Use} from './proof/terms.ts'
import {everyNo} from './no-elsewhere.ts'
import {dateRecords,dates,newDates} from './stop-dates.ts'
import {letterRecords,letters,missingLetters,readable} from './stop-letters.ts'
import {Refusal,Store,type Input} from './store.ts'

// An archive made before an erasure, a withdrawal or a mail knows nothing of it. This list carries only that
// across a restore. It holds IDs, times, one-way marks and the company's own sender and terms of use, and no name, words or note of a person.
const schema='muslin-stops/1'
const lists={
 // Who said stop is carried as the same mark that an erasure leaves of it.
 erased:`SELECT asset_id AS id,erased_at AS at FROM studio_erased
  UNION SELECT id,json_extract(body,'$.at') FROM studio_records WHERE kind='letters' AND id NOT IN (SELECT asset_id FROM studio_erased)`,
 erasedRequests:`SELECT request_id AS id,erased_at AS at,completed_at AS completedAt,unconfirmed_copies AS unconfirmedCopies FROM proof_erased_requests`,
 erasedDigests:`SELECT digest AS id FROM proof_erased_digests`,
 withdrawals:`SELECT w.id,w.created_at AS at,json_extract(w.body,'$.grantId') AS grantId,json_extract(w.body,'$.channel') AS channel,json_extract(w.body,'$.at') AS since,
  coalesce(json_extract(w.body,'$.assetId'),json_extract(g.body,'$.assetId')) AS assetId
  FROM studio_records w LEFT JOIN studio_records g ON g.id=json_extract(w.body,'$.grantId') WHERE w.kind='withdrawal'`,
 removals:`SELECT id,created_at AS at,json_extract(body,'$.placementId') AS placementId FROM studio_records WHERE kind='removal'`,
 answersWithdrawn:`SELECT id,answer_id AS answerId,link_id AS linkId,client_key AS key,choice,coalesce(json_extract(request,'$.type'),'withdraw') AS type,created_at AS at FROM proof_withdrawals`,
 declined:`SELECT id,request_id AS requestId,link_id AS linkId,created_at AS at FROM proof_answers WHERE outcome='declined'`,
 closedLinks:`SELECT id,revoked_at AS at FROM proof_links WHERE revoked_at IS NOT NULL`,
 sent:`SELECT t.id,t.request_id AS requestId,t.link_id AS linkId,t.client_key AS key,t.intent,t.transport,t.state,t.created_at AS at,
  (SELECT actual_sender FROM proof_transport_receipts WHERE attempt_id=t.id AND observation=t.state ORDER BY observed_at DESC,rowid DESC LIMIT 1) AS sender FROM proof_transport t`,
} as const
// Older lists do not know all of these, and are accepted without them.
const newer={
 letters,
 // A request stops use of this copy while its custodian has yet to confirm removal. Keep the event, never the message.
 removalRequests:`SELECT id,created_at AS at,json_extract(body,'$.placementId') AS placementId FROM studio_records WHERE kind='removal-request'`,
 takenBack:`SELECT id,revoked_at AS at FROM agent_door_standing_approvals WHERE revoked_at IS NOT NULL`,
 ownerMail:`SELECT withdrawal_id AS id,CASE state WHEN 'sent' THEN 'sent' ELSE 'uncertain' END AS state,at FROM studio_withdrawal_notices WHERE state<>'due'`,
 agentMail:`SELECT coalesce(answer_id,withdrawal_id) AS id,CASE state WHEN 'sent' THEN 'sent' ELSE 'uncertain' END AS state,since,at FROM studio_agent_notices WHERE state<>'due'`,
 endingMail:`SELECT given_by AS id,choice,CASE state WHEN 'sent' THEN 'sent' ELSE 'uncertain' END AS state,at,ends_at AS endsAt FROM studio_ending_notices WHERE state<>'due'`,
 dates,
 cancelled:`SELECT id,json_extract(body,'$.requestId') AS requestId,json_extract(body,'$.at') AS at FROM studio_records WHERE kind='cancellation'`,
 // Nobody was written to about an answer that was here before Muslin told of them, and nobody should be after a restore.
 answerMail:`SELECT answer_id AS id,CASE state WHEN 'sent' THEN 'sent' WHEN 'before' THEN 'before' ELSE 'uncertain' END AS state,at FROM studio_answer_notices WHERE state<>'due'`,
 linkEnds,
} as const
type Name=keyof typeof lists
type Later=keyof typeof newer|'closed'
const later=[...Object.keys(newer),'closed'] as Later[]
type Row=Record<string,string|number|null>&{id:string}
type Stops=Record<Name,Row[]>&Partial<Record<Later,Row[]>>&{schema:string;madeAt:string}

/** A use as the records of the words name it, for every piece. */
const useKey=({publisher,purpose,channel,territory,audience}:Use)=>json([publisher,purpose,channel,territory,audience,null])


/** Everything that must still hold when an older archive is put back. */
export async function readStops(store:Store):Promise<Stops>{
 const every={...lists,...newer},names=Object.keys(every) as (keyof typeof every)[]
 const [people,...results]=await store.db.batch<Row>([
  store.db.prepare(`SELECT id,json_extract(specification,'$.participant.contact') AS contact,
   EXISTS(SELECT 1 FROM proof_answers a WHERE a.request_id=r.id AND (outcome='declined' OR EXISTS(SELECT 1 FROM proof_withdrawals WHERE answer_id=a.id))) AS stopped,
   EXISTS(SELECT 1 FROM proof_transport WHERE request_id=r.id AND state<>'not_sent') AS asked FROM proof_requests r`),
  ...names.map(name=>store.db.prepare(every[name])),
 ])
 const madeAt=new Date().toISOString()
 const found=Object.fromEntries(names.map((name,at)=>[name,results[at].results])) as Record<keyof typeof every,Row[]>
 // A review sent back, or a no from a letter, ends a use without a withdrawal, and an older archive may not even hold the question.
 // Another review of the same choice gives its permission another ID, so the choice is named too.
 const customers=await custodyGrants(store)
 // A use closed here after a mail or a call names one card. An older archive may hold the words and not that card, so
 // the list says it of the words too, as it does of a no in a letter.
 const taken=(await store.all<Restriction>('withdrawal')).flatMap(event=>{
  const uses=new Map(closedBy(event,customers).map(({requestId,sourceId,receiptId,at,scope:use}):[string,Row]=>{
   const scope=useKey(use)
   return [scope,{id:event.id,requestId,subject:'source:'+sourceId,receiptId,at,scope}]
  }))
  return [...uses.values()].map((row,n)=>n?{...row,id:row.id+':'+n}:row)
 })
 const closed:Row[]=customers.flatMap(({id,assetId,evidence,channels:[channel],withdrawals=[]})=>withdrawals.map(({at})=>({id,at,assetId,channel,evidence})))
 // So does a no that an old product exported after the company vouched for the file.
 const {results:granted}=await store.db.prepare(`SELECT g.id,a.id AS assetId,a.source ${eligibleGrants}`).all<{id:string;assetId:string;source:string}>()
 const stand=new Set(await notRefused(store,granted))
 for(const row of granted)if(!stand.has(row))closed.push({id:row.id,at:madeAt,assetId:row.assetId,channel:'*'})
 // Somebody asked after the archive was made has no record in it. A mark still says that they were asked, or said stop.
 const marks=new Map(found.erased.map(row=>[row.id,row]))
 const mark=async(kind:'stopped'|'refused'|'asked',address:string,at=madeAt)=>{
  const id=await personMark(kind,address),known=marks.get(id)
  if(!known||kind==='refused'&&String(known.at)<at)marks.set(id,{id,at})
 }
 for(const {contact,stopped,asked} of people.results)for(const address of addresses(String(contact??''))){
  if(stopped)await mark('stopped',address)
  if(asked)await mark('asked',address)
 }
 for(const address of noByAddress(await importStates(store)).keys())await mark('stopped',address)
 // With its time, because a yes by mail from after it stands.
 for(const {found:whose,at} of await everyNo(store.db))for(const address of whose)await mark('refused',address,at<Infinity?new Date(at).toISOString():madeAt)
 return {schema,madeAt,...found,letters:[...found.letters,...taken],closed,erased:[...marks.values()]}
}

function checked(value:unknown):Stops{
 const list=value as Stops
 const whole=(rows?:Row[])=>Array.isArray(rows)&&rows.every(row=>row&&typeof row==='object'&&typeof row.id==='string')
 if(!list||typeof list!=='object'||list.schema!==schema||Number.isNaN(Date.parse(list.madeAt))
  ||!(Object.keys(lists) as Name[]).every(name=>whole(list[name]))||!later.every(name=>list[name]===undefined||whole(list[name]))||![...list.letters??[],...list.dates??[]].every(({scope})=>readable(scope))
  ||!(list.removalRequests??[]).every(({id,placementId,at})=>id&&typeof placementId==='string'&&placementId&&typeof at==='string'&&!Number.isNaN(Date.parse(at)))
  ||!(list.dates??[]).every(({startsAt,endsAt})=>typeof endsAt==='string'&&!Number.isNaN(Date.parse(endsAt))&&(startsAt===null||typeof startsAt==='string'&&!Number.isNaN(Date.parse(startsAt)))))
  throw new Refusal('Check stops: send the whole list that archive.export with stops:true returned. Nothing was changed')
 return list
}

const each=(sql:string)=>`WITH s AS MATERIALIZED (SELECT value AS v FROM json_each(?)) ${sql}`
const v=(name:string)=>`json_extract(s.v,'$.${name}')`
// A custodian request cannot stand in for a managed closure or a controller receipt. An erasure keeps its own follow-up.
const requestedCopy=`p.id=${v('placementId')} AND p.kind='placement' AND json_extract(p.body,'$.kind') IN ('download','external')
 AND json_extract(p.body,'$.deliveryId') IS NULL AND NOT EXISTS(SELECT 1 FROM studio_custody_erasure_records WHERE record_id=p.id)`
// A link issued since is not here. The newest one of the same request stands in for it.
const link=`coalesce((SELECT id FROM proof_links WHERE id=${v('linkId')}),
  (SELECT id FROM proof_links WHERE request_id=${v('requestId')} ORDER BY issued_at DESC,rowid DESC LIMIT 1))`

/** The uses the list names as ended that are open here. A yes the same person gave later than that stands. */
async function openUses(store:Store,list:Stops){
 const standing=await permissions(store)
 return (list.closed??[]).flatMap(row=>standing.filter(grant=>(grant.id===row.id
   ||'custody' in grant&&grant.assetId===row.assetId&&grant.evidence===row.evidence&&grant.recordedAt<=String(row.at))
  &&grant.withdrawals.every(({channel})=>channel!=='*'&&channel!==row.channel)).map(({id})=>({...row,id:'closed_'+id,grantId:id})))
}

/** The noes of the list that go into the records of the words. One whose withdrawal names a permission held here, or closes
 *  the same use on a card here, is left to that. It ends every yes to the use given before. */
async function dueLetters(store:Store,list:Stops){
 const grants=await custodyGrants(store),held=new Set(grants.map(({id})=>id)),named=new Map(list.withdrawals.map(row=>[row.id,row]))
 return JSON.stringify((list.letters??[]).filter(({id,requestId,scope})=>{
  const event=named.get(id.split(':')[0]) as unknown as Restriction|undefined
  return !event||!held.has(event.grantId)&&!closedBy(event,grants).some(closed=>closed.requestId===requestId&&useKey(closed.scope)===scope)
 }))
}

/** Puts the list into force here. Sending it again changes nothing. */
export async function applyStops(store:Store,input:Input,secret?:string){
 const {db}=store,list=checked(input.stops),rows=(name:Name|Later)=>JSON.stringify(list[name]??[])
 if(!await isOwner(store))throw new Refusal('Only the installation owner can put stops into force',403)
 const kept='Kept from the stop list of '+list.madeAt
 const reasons=JSON.stringify({reason:kept}),evidence=JSON.stringify({evidence:kept})
 // Both kinds of event belong to the placement's sources. A later erasure must find them too.
 const indexRemoval=(kind:'removal'|'removal-request')=>db.prepare(each(`INSERT OR IGNORE INTO studio_ingredients
   SELECT r.id,i.asset_id FROM s JOIN studio_records r ON r.id=${v('id')} AND r.kind=?
   JOIN studio_ingredients i ON i.record_id=json_extract(r.body,'$.placementId')`))
  .bind(rows(kind==='removal'?'removals':'removalRequests'),kind)
 const declined=(await db.prepare(each(`SELECT q.*,l.review_id AS reviewId FROM (
   SELECT ${v('id')} AS id,r.id AS requestId,${v('at')} AS at,${link} AS linkId,r.specification FROM s JOIN proof_requests r ON r.id=${v('requestId')}) q
  JOIN proof_links l ON l.id=q.linkId
  WHERE NOT EXISTS(SELECT 1 FROM proof_answers a WHERE a.request_id=q.requestId AND a.review_id IS l.review_id)`)).bind(rows('declined'))
  .all<{id:string;requestId:string;at:number;linkId:string;reviewId:string|null;specification:string}>()).results
 const answers=await Promise.all(declined.map(async row=>{
  const {name}=unpack<Specification>(row.specification).participant
  const evidence:AnswerEvidence={participant:name,actor:{method:'scoped_link_self_attestation',name},choices:[],recordingTerms:null,originalText:'',cameraOperator:'',comment:''}
  return db.prepare(`INSERT OR IGNORE INTO proof_answers(id,request_id,link_id,review_id,fingerprint,outcome,evidence,original,created_at) VALUES(?,?,?,?,?,'declined',?,NULL,?)`)
   .bind(row.id,row.requestId,row.linkId,row.reviewId,await digest(json({outcome:'declined',evidence,original:null})),json(evidence),row.at)
 }))
 const [refused,shortened]=await Promise.all([letterRecords(db,await dueLetters(store,list),store.actor,kept),dateRecords(db,rows('dates'),store.actor,kept)])
 const done=await db.batch([
  db.prepare(each(`INSERT OR IGNORE INTO studio_records SELECT ${v('id')},'withdrawal',?,${v('at')},
   json_patch(json_object('grantId',${v('grantId')},'assetId',${v('assetId')},'channel',${v('channel')},'at',${v('since')}),?) FROM s
   WHERE EXISTS(SELECT 1 FROM studio_library_assets WHERE id=${v('assetId')})`)).bind(rows('withdrawals'),store.actor,reasons),
  db.prepare(each(`INSERT OR IGNORE INTO studio_ingredients SELECT ${v('id')},${v('assetId')} FROM s
   WHERE EXISTS(SELECT 1 FROM studio_records WHERE id=${v('id')} AND kind='withdrawal')`)).bind(rows('withdrawals')),
  db.prepare(each(`INSERT OR IGNORE INTO studio_records SELECT ${v('id')},'removal',?,${v('at')},
   json_patch(json_object('placementId',p.id,'controller',json_extract(p.body,'$.controller')),?) FROM s JOIN studio_records p ON p.id=${v('placementId')} AND p.kind='placement'`)).bind(rows('removals'),store.actor,evidence),
  indexRemoval('removal'),
  db.prepare(each(`INSERT OR IGNORE INTO studio_records SELECT ${v('id')},'removal-request',?,${v('at')},
   json_object('placementId',p.id,'restoredFrom',?) FROM s JOIN studio_records p ON ${requestedCopy}`)).bind(rows('removalRequests'),store.actor,list.madeAt),
  indexRemoval('removal-request'),
  db.prepare(each(`INSERT OR IGNORE INTO proof_withdrawals SELECT ${v('id')},a.id,coalesce((SELECT id FROM proof_links WHERE id=${v('linkId')}),a.link_id),${v('key')},${v('choice')},
   json_object('type',${v('type')},'note',''),json_extract(a.evidence,'$.participant'),${v('at')} FROM s JOIN proof_answers a ON a.id=${v('answerId')}`)).bind(rows('answersWithdrawn')),
  db.prepare(each(`UPDATE proof_links SET revoked_at=(SELECT ${v('at')} FROM s WHERE ${v('id')}=proof_links.id)
   WHERE revoked_at IS NULL AND id IN (SELECT ${v('id')} FROM s)`)).bind(rows('closedLinks')),
  // A link that the owner ended while its customer was writing closes on the same day here.
  db.prepare(each(`UPDATE proof_links SET expires_at=(SELECT ${v('at')} FROM s WHERE ${v('id')}=proof_links.id)
   WHERE expires_at>(SELECT ${v('at')} FROM s WHERE ${v('id')}=proof_links.id)`)).bind(rows('linkEnds')),
  // The attempt goes back with its key, so the same send answers with this record and no second mail leaves.
  db.prepare(each(`INSERT OR IGNORE INTO proof_transport SELECT ${v('id')},r.id,${link},${v('key')},${v('intent')},${v('transport')},'pending',r.owner,${v('at')}
   FROM s JOIN proof_requests r ON r.id=${v('requestId')} WHERE ${link} IS NOT NULL`)).bind(rows('sent')),
  db.prepare(each(`INSERT OR IGNORE INTO proof_transport_receipts SELECT ${v('id')},t.id,'stops',${v('state')},${v('sender')},${v('id')},?,t.actor,${v('at')}
   FROM s JOIN proof_transport t ON t.id=${v('id')} AND t.state='pending' WHERE ${v('state')} IN ('sent','not_sent','uncertain')`)).bind(rows('sent'),kept),
  // Agents ask again before they write to a customer, as they had to when the list was made.
  db.prepare(each(`UPDATE agent_door_standing_approvals SET revoked_at=(SELECT ${v('at')} FROM s WHERE ${v('id')}=agent_door_standing_approvals.id),revoked_by=?
   WHERE revoked_at IS NULL AND id IN (SELECT ${v('id')} FROM s)`)).bind(rows('takenBack'),store.actor),
  // The owner was already written to about these withdrawals.
  db.prepare(each(`INSERT INTO studio_withdrawal_notices(withdrawal_id,state,attempts,at,reason) SELECT w.id,${v('state')},1,${v('at')},NULL
   FROM s JOIN proof_withdrawals w ON w.id=${v('id')} WHERE true ON CONFLICT(withdrawal_id) DO UPDATE SET state=excluded.state,at=excluded.at WHERE state='due'`)).bind(rows('ownerMail')),
  // So was the agent, about these and about answers.
  db.prepare(each(`INSERT OR IGNORE INTO studio_agent_notices(answer_id,withdrawal_id,since,state,attempts,at) SELECT a.id,w.id,${v('since')},${v('state')},1,${v('at')}
   FROM s LEFT JOIN proof_answers a ON a.id=${v('id')} LEFT JOIN proof_withdrawals w ON w.id=${v('id')} WHERE (a.id IS NULL)<>(w.id IS NULL)`)).bind(rows('agentMail')),
  // And the owner about uses that were soon to end, with the day they were told.
  db.prepare(each(`INSERT INTO studio_ending_notices(given_by,choice,state,attempts,at,ends_at) SELECT ${v('id')},${v('choice')},${v('state')},1,${v('at')},${v('endsAt')}
   FROM s WHERE EXISTS(SELECT 1 FROM proof_answers WHERE id=${v('id')} UNION ALL SELECT 1 FROM proof_grants WHERE id=${v('id')} UNION ALL SELECT 1 FROM studio_records WHERE id=${v('id')} AND kind='grant')
   ON CONFLICT(given_by,choice) DO UPDATE SET state=excluded.state,at=excluded.at,ends_at=excluded.ends_at WHERE state='due' OR at<excluded.at`)).bind(rows('endingMail')),
  ...answers,...refused,...shortened,
  // A cancelled request stays cancelled, with every link this backup still holds open for it, also one it was sent with.
  db.prepare(each(`INSERT OR IGNORE INTO studio_records SELECT 'cancelled_'||r.id,'cancellation',?,strftime('%Y-%m-%dT%H:%M:%fZ',${v('at')}/1000.0,'unixepoch'),json_object('requestId',r.id,'at',${v('at')})
   FROM s JOIN proof_requests r ON r.id=${v('requestId')} WHERE ${unanswered('r.id')}`)).bind(rows('cancelled'),store.actor),
  db.prepare(closeCancelled),
  // Whoever asked was already told of these answers, a no that came back above among them.
  db.prepare(each(`INSERT INTO studio_answer_notices(answer_id,state,attempts,at,reason) SELECT a.id,${v('state')},1,${v('at')},NULL
   FROM s JOIN proof_answers a ON a.id=${v('id')} WHERE true ON CONFLICT(answer_id) DO UPDATE SET state=excluded.state,at=excluded.at WHERE state='due'`)).bind(rows('answerMail')),
 ])
 const [withdrawn,,removed,,requested,,stopped,closed,sooner,sent,,takenBack]=done,cancelled=done.at(-3)!
 // What the lists above did not close is still open here, so it ends with a withdrawal of its own.
 const uses=await openUses(store,list)
 const [ended]=await db.batch([
  db.prepare(each(`INSERT OR IGNORE INTO studio_records SELECT ${v('id')},'withdrawal',?,${v('at')},
   json_patch(json_object('grantId',${v('grantId')},'assetId',${v('assetId')},'channel',${v('channel')},'at',${v('at')}),?) FROM s`)).bind(JSON.stringify(uses),store.actor,reasons),
  db.prepare(each(`INSERT OR IGNORE INTO studio_ingredients SELECT ${v('id')},${v('assetId')} FROM s WHERE true`)).bind(JSON.stringify(uses)),
 ])
 const queued=await containWithdrawn(store)
 const notHere=await missing(store,list)
 const forgotten=await forgetAgain(store,input,list,secret)
 const {left}=forgotten,absent=Object.values(notHere).reduce((sum,count)=>sum+count,0),stillHere=await erasedButHere(store,list)
 const named=(Object.keys(places) as (keyof typeof places)[]).reduce((sum,name)=>sum+(list[name]??[]).length,0)
 const unknown=!absent?'':absent===named?' Nothing this list names by ID is in this backup. Check that both come from the same installation: if they do not, its stops are not in force here.'
  :' notHere counts what this backup does not hold. That is right for things made after it. Keep this list too: a later backup may hold them.'
 return {
  inForce:left.requests+left.records===0,madeAt:list.madeAt,notHere,stillHere,
  added:{withdrawals:withdrawn.meta.changes,removals:removed.meta.changes,removalRequests:requested.meta.changes,
   participantStops:stopped.meta.changes,declined:answers.length,letters:refused.length,dates:shortened.length,
   closedLinks:closed.meta.changes+sooner.meta.changes,sentMail:sent.meta.changes,takenBack:takenBack.meta.changes,
   cancelled:cancelled.meta.changes,closedUses:ended.meta.changes},
  erased:forgotten.erased,pendingRemoval:forgotten.pendingRemoval,left,queued,
  next:left.requests+left.records?'People erased since are still here. Send the same list again until inForce is true, and open nothing before.'
   :'The stops and erasures this list names for records in this backup hold here again.'+unknown
    +(!list.removalRequests?' This older list did not track removal requests. Check later records and ask custodians before handing off downloads.':'')
    +(list.removalRequests?.length?' Check each removal request with placement.find. Only a separate confirmation establishes removal.':'')
    +(stillHere.length?' stillHere names requests to an address that was erased. Erase each with proof.erase and its requestId, unless the owner kept it on purpose.':'')
    +' Anything stopped later is not in this list: ask the owner. Work through pendingRemoval, then make a new backup and a new list.',
 }
}

// Where each thing the list names by ID must be once it is in force.
const places={
 erasedRequests:`SELECT id FROM proof_requests UNION SELECT request_id FROM proof_erased_requests`,
 withdrawals:`SELECT id FROM studio_records WHERE kind='withdrawal'`,
 removals:`SELECT id FROM studio_records WHERE kind='removal'`,
 removalRequests:`SELECT id FROM studio_records WHERE kind='removal-request'`,
 answersWithdrawn:`SELECT id FROM proof_withdrawals`,
 declined:`SELECT id FROM proof_answers`,
 closedLinks:`SELECT id FROM proof_links`,
 sent:`SELECT id FROM proof_transport`,
 letters:`SELECT id FROM proof_grants UNION SELECT id FROM studio_records WHERE kind='withdrawal'`,
 dates:`SELECT id FROM proof_grants`,
 cancelled:`SELECT id FROM studio_records WHERE kind='cancellation'`,
} as const satisfies Partial<Record<Name|Later,string>>
async function missing(store:Store,list:Stops){
 const names=Object.keys(places) as (keyof typeof places)[]
 const found=await store.db.batch<{n:number}>(names.map(name=>store.db.prepare(
  `SELECT count(*) AS n FROM json_each(?) WHERE json_extract(value,'$.id') NOT IN (${places[name]})`).bind(JSON.stringify(list[name]??[]))))
 return Object.fromEntries(names.map((name,at)=>[name,found[at].results[0].n])) as Record<keyof typeof places,number>
}
/** How much a whole list would newly stop or record here today. What it names and this studio does not hold stays out. */
export async function newHere(store:Store,value:Input){
 let list:Stops
 try{list=checked(value)}catch{return null}
 const fresh=(name:keyof typeof places)=>`${v('id')} NOT IN (${places[name]})`
 const count=(name:Name|Later,where:string)=>store.db.prepare(each(`SELECT count(*) AS n FROM s WHERE ${where}`)).bind(JSON.stringify(list[name]??[]))
 const closed=(await openUses(store,list)).length
 const [withdrawals,answersWithdrawn,declined,closedLinks,sooner,removals,removalRequests,sent,takenBack,cancelled,noMail,letters]=(await store.db.batch<{n:number}>([
  count('withdrawals',`${fresh('withdrawals')} AND EXISTS(SELECT 1 FROM studio_library_assets WHERE id=${v('assetId')})`),
  count('answersWithdrawn',`${fresh('answersWithdrawn')} AND EXISTS(SELECT 1 FROM proof_answers WHERE id=${v('answerId')})`),
  count('declined',`${fresh('declined')} AND EXISTS(SELECT 1 FROM proof_links l WHERE l.id=${link} AND l.request_id=${v('requestId')}
   AND NOT EXISTS(SELECT 1 FROM proof_answers a WHERE a.request_id=l.request_id AND a.review_id IS l.review_id))`),
  count('closedLinks',`EXISTS(SELECT 1 FROM proof_links WHERE id=${v('id')} AND revoked_at IS NULL)`),
  count('linkEnds',`EXISTS(SELECT 1 FROM proof_links WHERE id=${v('id')} AND revoked_at IS NULL AND expires_at>${v('at')})`),
  count('removals',`${fresh('removals')} AND EXISTS(SELECT 1 FROM studio_records WHERE id=${v('placementId')} AND kind='placement')`),
  count('removalRequests',`${fresh('removalRequests')} AND EXISTS(SELECT 1 FROM studio_records p WHERE ${requestedCopy})`),
  count('sent',`${fresh('sent')} AND EXISTS(SELECT 1 FROM proof_requests WHERE id=${v('requestId')})`),
  count('takenBack',`EXISTS(SELECT 1 FROM agent_door_standing_approvals WHERE id=${v('id')} AND revoked_at IS NULL)`),
  count('cancelled',`${fresh('cancelled')} AND EXISTS(SELECT 1 FROM proof_requests r WHERE r.id=${v('requestId')} AND ${unanswered('r.id')})`),
  count('erased',`${v('id')} GLOB 'letters_*' AND ${v('id')} NOT IN (SELECT asset_id FROM studio_erased UNION SELECT id FROM studio_records WHERE kind='letters')`),
  store.db.prepare(missingLetters).bind(await dueLetters(store,list)),
 ])).map(({results})=>results[0].n)
 const dates=(await newDates(store.db,JSON.stringify(list.dates??[]))).length
 return {withdrawals,answersWithdrawn,declined,letters,dates,closed,closedLinks:closedLinks+sooner,removals,removalRequests,sent,takenBack,cancelled,noMail}
}
async function erasedButHere(store:Store,list:Stops){
 const marks=new Set(list.erased.map(row=>row.id)),again=new Set(list.erasedRequests.map(row=>row.id))
 const people=(await store.db.prepare(`SELECT id,json_extract(specification,'$.participant.contact') AS contact FROM proof_requests`).all<{id:string;contact:string|null}>()).results
 const here=await Promise.all(people.map(async({id,contact})=>
  !again.has(id)&&(await Promise.all(spellings(String(contact??'')).map(addressMarker))).some(mark=>marks.has(mark))?[id]:[]))
 return here.flat()
}

/** What the list says was erased and is here today: participant requests, imported records and originals, and addresses of people who said stop. */
export async function hereAgain(store:Store,list:Pick<Stops,'erased'|'erasedRequests'>){
 const {db}=store
 const present=(await db.prepare(`SELECT json_extract(value,'$.id') AS id FROM json_each(?) WHERE EXISTS(SELECT 1 FROM proof_requests WHERE id=json_extract(value,'$.id'))`)
  .bind(JSON.stringify(list.erasedRequests)).all<{id:string}>()).results.map(row=>row.id)
 const targets=async()=>{
  const marks=new Set(list.erased.map(row=>row.id))
  const people=await Promise.all((await importStates(store)).map(async({source,permissions})=>
   marks.has(source.id)||(await Promise.all(giverAddresses(source,permissions).map(addressMarker))).some(mark=>marks.has(mark))?[source.id]:[]))
  const imported=new Set(people.flat())
  const originals=(await db.prepare('SELECT id,source FROM studio_library_assets').all<{id:string;source:string}>()).results
  return [...[...imported].map(record=>({id:originals.find(row=>row.source==='import:'+record)?.id??record,imported:record as string|null})),
   ...originals.filter(row=>marks.has(row.id)&&!(row.source.startsWith('import:')&&imported.has(row.source.slice(7)))).map(row=>({id:row.id,imported:null}))]
 }
 return {present,targets,addressed:()=>erasedAmong(db,new Set(list.erased.map(row=>row.id)))}
}

// One erasure can take hundreds of statements, and one request to D1 can run 1,000.
async function forgetAgain(store:Store,input:Input,list:Stops,secret?:string){
 const {db}=store,own=new Store(db,store.actor,store.transition)
 const again=(target:Input)=>{
  // The current call keeps its own record in the door while the erasure clears the others.
  for(const key of Object.getOwnPropertySymbols(input))Object.defineProperty(target,key,Object.getOwnPropertyDescriptor(input,key)!)
  return target
 }
 const here=await hereAgain(store,list),{present}=here
 const pendingRemoval:unknown[]=[]
 for(const requestId of present.slice(0,2))pendingRemoval.push(...(await eraseParticipant(own,again({requestId}),secret)).pendingRemoval)
 const targets=await here.targets()
 const now=present.length?[]:targets.slice(0,20)
 if(now.length)await removeSources(own,again({}),secret,now)
 const addressed=await here.addressed(),taken=present.length?[]:addressed.slice(0,50)
 if(taken.length){
  const stopped=await forgetStops(db,JSON.stringify(taken))
  await db.batch([...await eraseCopies(own,again({}),secret,new Date().toISOString(),[],false,stopped),...stopped.statements])
 }
 const left={requests:Math.max(0,present.length-2),records:targets.length-now.length+addressed.length-taken.length}
 // Only then the marks: they must not make a person look erased who is still here. A stop that is here with its address needs none.
 if(!left.requests&&!left.records)await hearMarks(db,list.erased,list.madeAt)
 if(!left.requests&&!left.records)await db.batch([
  db.prepare(`INSERT INTO studio_erased SELECT json_extract(value,'$.id'),json_extract(value,'$.at') FROM json_each(?)
   WHERE json_extract(value,'$.id') NOT IN (SELECT id FROM studio_records WHERE kind='letters')
   ON CONFLICT(asset_id) DO UPDATE SET erased_at=excluded.erased_at WHERE asset_id GLOB 'refused_*' AND excluded.erased_at>erased_at`).bind(JSON.stringify(list.erased)),
  db.prepare(`INSERT OR IGNORE INTO proof_erased_digests SELECT json_extract(value,'$.id') FROM json_each(?)`).bind(JSON.stringify(list.erasedDigests)),
  db.prepare(`INSERT OR IGNORE INTO proof_erased_requests SELECT json_extract(value,'$.id'),json_extract(value,'$.at'),json_extract(value,'$.completedAt'),json_extract(value,'$.unconfirmedCopies') FROM json_each(?)`).bind(JSON.stringify(list.erasedRequests)),
 ])
 return {erased:{requests:Math.min(2,present.length),records:now.length+taken.length},pendingRemoval,left}
}

export async function stops(store:Store,action:string,input:Input,secret?:string){
 const {stops:_stops,...extra}=input
 if(Object.keys(extra).length)throw new Refusal('Send stops alone')
 if(action==='archive.restore')return applyStops(store,input,secret)
 if(input.stops!==true)throw new Refusal('Send stops:true to read the list')
 if(!await isOwner(store))throw new Refusal('Only the installation owner, or their agent, can read the stop list',403)
 return {stops:await readStops(store)}
}
