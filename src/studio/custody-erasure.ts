import {heldCallErasure} from '../modules/agent-door/index.ts'
import {eraseCopies} from './agent/erase.ts'
import {addresses,personMark} from './import-consent.ts'
import {forgetStops,letterAddresses,stopIds} from './letters/stops.ts'
import {piecesOf} from './parts.ts'
import {digest,key} from './proof/data.ts'
import {Refusal,Store,type Input} from './store.ts'

const linkedRecords='SELECT record_id FROM studio_custody_erasure_records WHERE request_id=?'
const linkedAssets='SELECT asset_id FROM studio_custody_erasure_assets WHERE request_id=?'
const pendingCuts='SELECT cut_id FROM studio_custody_pending_removals WHERE request_id=?'
const originalText=`SELECT json_extract(evidence,'$.originalText') AS text FROM proof_answers WHERE request_id=?
 UNION SELECT json_extract(evidence,'$.originalText') FROM proof_sources WHERE request_id=?`
type ErasureReceipt={completed_at:string|null;unconfirmed_copies:number}
type Removal={id:string;kind:'placement'|'delivery';destination:string|null;controller:string|null;status:'removal_required'|'in_flight'}
const activeDelivery="SELECT id FROM studio_locks WHERE until_at>CAST(unixepoch('subsec') * 1000 AS INTEGER)"

function removeProof(db:D1Database,id:string){
 const answers='SELECT id FROM proof_answers WHERE request_id=?'
 const attempts='SELECT id FROM proof_transport WHERE request_id=?'
 const sources='SELECT id FROM proof_sources WHERE request_id=?'
 return [
  'DELETE FROM proof_withdrawals WHERE answer_id IN ('+answers+')',
  'DELETE FROM proof_transport_receipts WHERE attempt_id IN ('+attempts+')',
  'DELETE FROM proof_transport WHERE request_id=?',
  'DELETE FROM proof_transcripts WHERE source_id IN ('+sources+')',
  'DELETE FROM proof_grants WHERE request_id=?',
  'DELETE FROM proof_sources WHERE request_id=?',
  'DELETE FROM proof_answers WHERE request_id=?',
  'DELETE FROM proof_links WHERE request_id=?',
  'DELETE FROM proof_reviews WHERE request_id=?',
  'DELETE FROM proof_revisions WHERE request_id=?',
  'DELETE FROM proof_original_objects WHERE request_id=?',
  'DELETE FROM proof_requests WHERE id=?',
 ].map(sql=>db.prepare(sql).bind(id))
}

// What the company stored and had permission for before this person answered did not come from them, even when
// they sent the same file. Anything stored or permitted later can be a copy of theirs and goes with it.
const companyOwn=(request:string)=>`SELECT a.id,a.digest,a.name FROM studio_library_assets a
  WHERE a.origin IN ('company','product','third-party','generated') AND a.source NOT GLOB 'proof:*' AND a.source NOT GLOB 'import:*'
   AND EXISTS(SELECT 1 FROM studio_records g JOIN studio_ingredients i ON i.record_id=g.id AND i.asset_id=a.id
    WHERE g.kind='grant' AND unixepoch(g.created_at,'subsec')*1000<(SELECT min(created_at) FROM proof_answers WHERE request_id=${request}))`

// Two people can give the same sentence or file. Erasing one leaves the other's contribution in place.
function fence(db:D1Database,id:string,at:string,texts:{text:string;digest:string}[]){
 const words=JSON.stringify(texts),request='(SELECT id FROM erasing)'
 const erasing="WITH RECURSIVE erasing(id,words) AS (SELECT ?1,?2),said AS (SELECT value->>'$.digest' AS digest,value->>'$.text' AS text FROM erasing,json_each(words))"
 const others=`SELECT digest FROM (${companyOwn(request)})
   UNION SELECT digest FROM proof_protected_digests WHERE request_id<>${request} AND digest IS NOT NULL
   UNION SELECT s.digest FROM said s JOIN proof_answers a ON a.request_id<>${request} AND json_extract(a.evidence,'$.originalText')=s.text
   UNION SELECT s.digest FROM said s JOIN proof_sources o ON o.request_id<>${request} AND json_extract(o.evidence,'$.originalText')=s.text`
 const forbid=(digests:string)=>db.prepare(`${erasing} INSERT OR IGNORE INTO proof_erased_digests
  SELECT digest FROM (${digests}) WHERE length(digest)=64 AND digest NOT IN (${others})`).bind(id,words)
 const own=`NOT EXISTS(SELECT 1 FROM studio_custody_assets o WHERE o.asset_id=a.id AND o.request_id<>${request})
   AND a.id NOT IN (SELECT id FROM (${companyOwn(request)}))`
 return [
  db.prepare('INSERT OR IGNORE INTO proof_erased_requests(request_id,erased_at) VALUES(?,?)').bind(id,at),
  forbid(`SELECT digest FROM proof_protected_digests WHERE request_id=${request} UNION SELECT digest FROM said`),
  db.prepare(`${erasing},linked(asset_id) AS (
   SELECT 'proof:'||${request}
   UNION SELECT asset_id FROM studio_custody_assets WHERE request_id=${request}
   UNION SELECT a.id FROM studio_library_assets a WHERE (a.source='proof:'||${request}
      OR a.digest IN (SELECT digest FROM proof_protected_digests WHERE request_id=${request})
      OR a.digest IN (SELECT digest FROM said)) AND ${own}
   UNION SELECT a.id FROM linked JOIN studio_ingredients i USING(asset_id)
    JOIN studio_records c ON c.id=i.record_id AND c.kind='cut'
    JOIN studio_library_assets a ON a.digest=json_extract(c.body,'$.digest') AND ${own}
  ) INSERT OR IGNORE INTO studio_custody_erasure_assets SELECT ${request},asset_id FROM linked`).bind(id,words),
  forbid(`SELECT digest FROM studio_library_assets
    WHERE id IN (SELECT asset_id FROM studio_custody_erasure_assets WHERE request_id=${request})
   UNION SELECT json_extract(body,'$.digest') FROM studio_records
    WHERE kind='cut' AND id IN (SELECT record_id FROM studio_custody_erasure_records WHERE request_id=${request})`),
 ]
}

function removeImports(db:D1Database,id:string){
 const affected=`SELECT DISTINCT i.id FROM studio_import i
  LEFT JOIN json_each(i.body,'$.source.attachments') a
  WHERE i.id IN (${linkedAssets}) OR json_extract(i.body,'$.source.id') IN (${linkedAssets})
   OR json_extract(i.body,'$.source.original.sha256') IN (SELECT digest FROM proof_erased_digests)
   OR json_extract(a.value,'$.sha256') IN (SELECT digest FROM proof_erased_digests)`
 const files=(comparison:'IN'|'NOT IN')=>`SELECT json_extract(i.body,'$.source.original.sha256') AS sha FROM studio_import i
   WHERE i.id ${comparison} (${affected})
   UNION SELECT json_extract(a.value,'$.sha256') FROM studio_import i JOIN json_each(i.body,'$.source.attachments') a
   WHERE i.id ${comparison} (${affected})`
 return [
  db.prepare(`DELETE FROM studio_files WHERE digest IN (${files('IN')})
    AND digest NOT IN (SELECT sha FROM (${files('NOT IN')}) WHERE sha IS NOT NULL)`).bind(id,id,id,id,id,id,id,id),
  db.prepare(`DELETE FROM studio_import WHERE id IN (${affected})`).bind(id,id),
  db.prepare('DELETE FROM studio_files WHERE digest IN (SELECT digest FROM proof_erased_digests)'),
  db.prepare(piecesOf('SELECT digest FROM proof_erased_digests')),
 ]
}

function removeStudio(db:D1Database,id:string,at:string){
 return [
  ...removeImports(db,id),
  db.prepare(`DELETE FROM studio_outputs WHERE cut_id IN (${linkedRecords})`).bind(id),
  db.prepare(`DELETE FROM studio_records WHERE id IN (${linkedRecords})
    AND kind NOT IN ('cut','placement','removal')`).bind(id),
  db.prepare(`DELETE FROM studio_library_assets WHERE id IN (${linkedAssets})`).bind(id),
  db.prepare('DELETE FROM studio_custody_assets WHERE request_id=?').bind(id),
  db.prepare(`UPDATE proof_erased_requests SET unconfirmed_copies=unconfirmed_copies+(
    SELECT count(*) FROM studio_records WHERE kind='placement' AND id IN (${linkedRecords})
    AND json_extract(body,'$.kind')='download'
    AND id NOT IN (SELECT json_extract(body,'$.placementId') FROM studio_records WHERE kind='removal'))+(
    SELECT count(*) FROM studio_delivery WHERE cut_id IN (${linkedRecords})
    AND id NOT IN (${activeDelivery}) AND json_type(body,'$.exportedAt')='integer')
   WHERE request_id=?`).bind(id,id,id),
  db.prepare(`DELETE FROM studio_records WHERE kind='placement' AND id IN (${linkedRecords})
    AND id NOT IN (SELECT id FROM studio_custody_pending_removals WHERE request_id=? AND kind='placement')
    AND COALESCE(json_extract(body,'$.deliveryId'),'') NOT IN
      (SELECT id FROM studio_custody_pending_removals WHERE request_id=? AND kind='delivery')`).bind(id,id,id),
  db.prepare(`UPDATE studio_records SET body=json_remove(body,'$.url','$.campaignId','$.utm')
    WHERE kind='placement' AND id IN (${linkedRecords})`).bind(id),
  db.prepare(`DELETE FROM studio_delivery WHERE cut_id IN (${linkedRecords})
    AND id NOT IN (SELECT id FROM studio_custody_pending_removals WHERE request_id=? AND kind='delivery')`).bind(id,id),
  db.prepare(`DELETE FROM studio_records WHERE kind='cut' AND id IN (${linkedRecords})
    AND id NOT IN (${pendingCuts})`).bind(id,id),
  // Retain only the protocol binding required for removal. An active operation
  // may still be recording readback, so it keeps its ledger until it releases the lock.
  db.prepare(`UPDATE studio_delivery SET body=json_set(json_remove(body,'$.recipientId','$.permission','$.exportedAt',
    '$.handoff.receipt.evidence','$.handoff.receipt.placement.url','$.removal.receipt.evidence','$.removal.receipt.placement.url'),
    '$.manifest',json_object('deliveryId',id,'revisionId',cut_id,'destination',json_extract(body,'$.manifest.destination')))
    WHERE cut_id IN (${linkedRecords}) AND id NOT IN (${activeDelivery})`).bind(id),
  db.prepare(`DELETE FROM studio_delivery_events WHERE id IN (
    SELECT id FROM studio_delivery WHERE cut_id IN (${linkedRecords}) AND id NOT IN (${activeDelivery}))`).bind(id),
  db.prepare(`UPDATE studio_records SET body=json_object('use',json_extract(body,'$.use'),
    'grantIds',json('[]'),'digest',json_extract(body,'$.digest'))
    WHERE kind='cut' AND id IN (${linkedRecords})
    AND id NOT IN (SELECT cut_id FROM studio_delivery WHERE id IN (${activeDelivery}))`).bind(id),
  db.prepare(`DELETE FROM studio_records WHERE kind='removal' AND id IN (${linkedRecords})
    AND json_extract(body,'$.placementId') NOT IN (SELECT id FROM studio_records WHERE kind='placement')`).bind(id),
  db.prepare(`INSERT OR IGNORE INTO studio_erased
    SELECT asset_id,? FROM studio_custody_erasure_assets WHERE request_id=?
    AND NOT EXISTS(SELECT 1 FROM studio_custody_pending_removals WHERE request_id=?)`).bind(at,id,id),
  db.prepare(`UPDATE proof_erased_requests SET completed_at=COALESCE(completed_at,?) WHERE request_id=?
    AND NOT EXISTS(SELECT 1 FROM studio_custody_pending_removals WHERE request_id=?)`).bind(at,id,id),
  db.prepare(`DELETE FROM studio_custody_erasure_assets WHERE request_id=?
    AND EXISTS(SELECT 1 FROM proof_erased_requests WHERE request_id=? AND completed_at IS NOT NULL)`).bind(id,id),
 ]
}

export async function eraseParticipant(store:Store,input:Input,secret?:string){
 const id=key(input.requestId,'Request ID')
 if(input.assetId!==undefined)throw new Refusal('Supply a participant request ID for this erasure')
 const db=store.db
 if(!await db.prepare("SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active'").bind(store.actor).first()){
  throw new Refusal('Participant erasure requires the installation owner',403)
 }
 const [request,status]=await db.batch<{contact?:string;completed_at?:string|null;unconfirmed_copies?:number}>([
  db.prepare("SELECT json_extract(specification,'$.participant.contact') AS contact FROM proof_requests WHERE id=?").bind(id),
  db.prepare('SELECT completed_at,unconfirmed_copies FROM proof_erased_requests WHERE request_id=?').bind(id),
 ])
 const existing=status.results[0]
 if(!request.results.length&&!existing)throw new Refusal('Participant request is unavailable',404)
 if(existing?.completed_at)return {erased:true,unconfirmedCopies:existing.unconfirmed_copies,pendingRemoval:[]}

 const contact=request.results[0]?.contact??'',letters=await forgetStops(db,await stopIds(contact))
 const theirs=[...new Set([...addresses(contact),...letterAddresses(contact)])]
 const marks=JSON.stringify(await Promise.all(theirs.map(address=>personMark('erased',address))))
 // A call still waiting for a yes can name the person by address alone. The door looks for no text shorter than this.
 const named=theirs.filter(address=>address.length>=5),held=named.length?heldCallErasure(db,named):[]
 const readText=async()=>(await db.prepare(originalText).bind(id,id).all<{text:string|null}>()).results
  .flatMap(row=>row.text?[row.text]:[])
 const owner=db.prepare(`SELECT CASE WHEN EXISTS(
   SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active'
  ) THEN 1 ELSE json_extract('[]','invalid owner') END`).bind(store.actor)

 async function commit(text:string[]) {
  const texts=await Promise.all(text.map(async value=>({text:value,digest:await digest(value)})))
  // A concurrently accepted response must be included in the permanent digest denial.
  const unchanged=db.prepare(`SELECT CASE WHEN EXISTS(
   SELECT text FROM (${originalText}) WHERE COALESCE(text,'')<>'' EXCEPT SELECT value FROM json_each(?)
  ) THEN json_extract('[]','intake changed') ELSE 1 END`).bind(id,id,JSON.stringify(text))
  const at=new Date().toISOString()
  const [claim,...digests]=fence(db,id,at,texts)
  const guards=[owner,unchanged,...await eraseCopies(store,input,secret,at,[id],true,letters),...letters.statements,...held,
   db.prepare('INSERT OR IGNORE INTO studio_erased SELECT value,? FROM json_each(?)').bind(at,marks)]
  const deletes=[...digests,...removeProof(db,id),...removeStudio(db,id,at)]
  if(store.writeBatch)await store.writeBatch(claim,[...guards,...deletes])
  else await db.batch([...guards,claim,...deletes])
 }
 const {results:kept}=await db.prepare(`SELECT id AS assetId,name FROM (${companyOwn('?1')})
  WHERE digest IN (SELECT digest FROM proof_protected_digests WHERE request_id=?1)`).bind(id).all<{assetId:string;name:string}>()
 const text=await readText()
 try{await commit(text)}
 catch(error){
  const refreshed=await readText()
  if(JSON.stringify(text)===JSON.stringify(refreshed))throw error
  await commit(refreshed)
 }
 const [result,pending]=await db.batch<ErasureReceipt|Removal>([
  db.prepare('SELECT completed_at,unconfirmed_copies FROM proof_erased_requests WHERE request_id=?').bind(id),
  db.prepare('SELECT id,kind,destination,controller,status FROM studio_custody_pending_removals WHERE request_id=?').bind(id),
 ])
 const receipt=result.results[0] as ErasureReceipt|undefined
 if(!receipt)throw new Refusal('The erasure receipt is unavailable',503)
 return {erased:!!receipt.completed_at,unconfirmedCopies:receipt.unconfirmed_copies,pendingRemoval:pending.results as Removal[],
  ...(kept.length&&{companyFiles:kept,companyFilesNote:'This person sent the same file as these. They stay, because they were stored here with a permission before the answer. Erase one with its assetId if it did come from this person.'})}
}
