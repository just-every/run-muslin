import { createPortability } from '@runeditrun/rer/modules/portability'
import { agentErasureStatements, type AgentArtifactMap } from '../../modules/agent-door/index.ts'
import policy from '../portability.json' with { type: 'json' }
import { Refusal, type Input, type Store } from '../store.ts'
import { agentAdmission } from './native.ts'

// Match only native identifiers and digests. A held upload can predate its
// asset ID, so compare its entire saved body with the original chunks too.
// Link the decision across approval, replay and audit before deleting media.
const scope = `WITH target AS MATERIALIZED (SELECT value AS ref FROM json_each(?)),
  uploads AS MATERIALIZED (
   SELECT group_concat(base64,'') AS bytes FROM (
    SELECT asset_id,base64 FROM studio_library_chunks
    WHERE asset_id IN (SELECT ref FROM target) ORDER BY asset_id,ordinal
   ) GROUP BY asset_id
  ), hits AS (
   SELECT decision_id AS decision FROM agent_door_calls
    WHERE EXISTS(SELECT 1 FROM target WHERE instr(outcome,ref) OR key=ref)
   UNION SELECT json_extract(saved,'$.decision_id') FROM agent_door_approvals
    WHERE EXISTS(SELECT 1 FROM target WHERE instr(saved,ref) OR instr(result,ref))
       OR EXISTS(SELECT 1 FROM uploads WHERE instr(saved,bytes))
   UNION SELECT json_extract(saved,'$.decision_id') FROM agent_door_reviews
    WHERE EXISTS(SELECT 1 FROM target WHERE instr(saved,ref))
   -- An approval execution has its own audit ID. Select its parent decision
   -- so the active deletion and its execution stay linked as one operation.
   UNION SELECT coalesce(json_extract(row,'$.decision_id'),id) FROM agent_door_audit
    WHERE EXISTS(SELECT 1 FROM target WHERE instr(row,ref) OR instr(evidence,ref))
  ), selected AS MATERIALIZED (SELECT decision FROM hits WHERE decision IS NOT ?)`
const match = (table: string, predicate: string) => ({
 sql: `rowid IN (${scope} SELECT rowid FROM agent_door_${table} WHERE ${predicate})`,
 params: ['refs','operation'],
})
const selected = ' IN (SELECT decision FROM selected)'
const map: AgentArtifactMap = {artifacts:[
  { table: 'agent_door_retired_refs', columns: ['digest','marker'], unrelated: 'Value-free suppression digests and erasure markers preserve retirement across restore.' },
  { table: 'agent_door_relay', columns: ['sequence','decision_id','business'], unrelated: 'Value-free decision ids and installation Business id only; projections are computed from the erasure-aware audit.' },
  { table: 'agent_door_access_revocations', columns: ['issuer','origin','business','installation_id','token_id','token_exp'], unrelated: 'Retirements identify a signed token and its installation. They contain no person identifiers.' },
  { table: 'agent_door_state', columns: ['id','envelope','local_document','local_revision','local_paused','decision_lock','decision_until'], unrelated: 'Installation policy and admission leases; customer subjects are not policy principals.' },
  { table: 'agent_door_agents', columns: ['id','name','specialist','sponsor','sponsor_name','revoked','window','requests','tombstone'], unrelated: 'Non-person agent identities and native operator sponsors; customer subjects are not operators.' },
  { table: 'agent_door_calls', columns: ['agent','key','digest','decision_id','created_at','state','outcome','expires_at'], match: match('calls',"decision_id"+selected) },
  { table: 'agent_door_audit', columns: ['sequence','id','at','agent','classes','row','evidence'], match: match('audit',"id"+selected+" OR json_extract(row,'$.decision_id')"+selected+" OR json_extract(row,'$.replay_of')"+selected) },
  { table: 'agent_door_approvals', columns: ['id','state','saved','approvals','result','version'], match: match('approvals',"json_extract(saved,'$.decision_id')"+selected) },
  { table: 'agent_door_reviews', columns: ['id','state','saved','marked_by','marked_at','version'], match: match('reviews',"json_extract(saved,'$.decision_id')"+selected) },
  { table: 'agent_door_events', columns: ['sequence','id','uri','event'], match: match('events',"json_extract(event,'$.decision_id')"+selected+" OR EXISTS(SELECT 1 FROM target WHERE instr(event,ref) OR instr(uri,ref))") },
  // Approved work charges usage to its execution audit, not the original hold.
  { table: 'agent_door_usage', columns: ['decision_id','at','seed','specialist','agent','classes'],
    match: match('usage',"decision_id"+selected+" OR decision_id IN (SELECT id FROM agent_door_audit WHERE json_extract(row,'$.decision_id')"+selected+")") },
  { table: 'agent_door_replay_aliases', columns: ['agent','alias','call_id','tombstone'], unrelated: 'Installation-private, value-free replay aliases; excluded from archives and exports.' },
  { table: 'agent_door_installer_grants', columns: ['id','token_hash','request_jti','kid','agent','agent_name','job','scopes','sponsor','issued_at','expires_at','revoked_at','revoked_by','revoked_person'], unrelated: 'Installer agent grants and native operator sponsors; customer subjects are not operators. Excluded from archives and exports.' },
  { table: 'agent_door_standing_approvals', columns: ['id','business','installation','owner','native_owner','surface','rule','classes','granted_at','granted_by_approval','revoked_at','revoked_by'], unrelated: 'The owner’s lasting yes to a kind of customer message, and its take-back. It names no customer. It travels in archives and exports.' },
]}

export async function eraseCopies(store:Store, input:Input, secret:string|undefined, at:string, ids:string[], participant=false, letters:{ids:string[];written:string[]}={ids:[],written:[]}) {
 if(!secret || secret.length<32)throw new Refusal('Installation erasure binding unavailable',503)
 const db=store.db
 const assets=participant
  ? "SELECT asset_id FROM studio_custody_assets WHERE request_id=? UNION SELECT 'proof:'||?"
  : 'SELECT value AS asset_id FROM json_each(?)'
 const [id]=ids,subject=participant?id:null
 const refs=await db.prepare(`WITH assets AS (${assets})
   SELECT asset_id AS ref FROM assets
   -- One term for the digest and the imported record's ID, because D1 joins at most five.
   UNION SELECT ref.value FROM studio_library_assets a,
    json_each(json_array(a.digest,iif(a.source GLOB 'import:*',substr(a.source,8),a.digest))) ref
    WHERE a.id IN (SELECT asset_id FROM assets)
   UNION SELECT record_id FROM studio_ingredients WHERE asset_id IN (SELECT asset_id FROM assets)
   UNION SELECT id FROM proof_sources WHERE request_id=?
   UNION SELECT id FROM proof_answers WHERE request_id=?`).bind(...(participant?[id,id]:[JSON.stringify(ids)]),subject,subject).all<{ref:string}>()
 const portability=await createPortability({db,policy})
 const imported=participant?[]:refs.results.map(row=>row.ref).filter(ref=>ref.startsWith('move_'))
 const statements=await agentErasureStatements({
  db,map,secret,subject:{refs:JSON.stringify([...ids,...letters.written,...refs.results.map(row=>row.ref)]),operation:agentAdmission(input)?.operationId??null},
  tombstone:{erasure_id:crypto.randomUUID(),at},
  checkpoint:()=>portability.redactionStatements(),
 })
 return [...statements,...await portability.invalidateTransfersStatements(),...(await Promise.all(ids.map(id=>portability.erasureStatements(
  participant?'proof_requests':'studio_library_assets',{id})))).flat(),
  // An installation archive made before this must not bring the imported record back either.
  ...(await Promise.all(imported.map(record=>portability.erasureStatements('studio_import',{id:record})))).flat(),
  ...(await Promise.all(letters.ids.map(id=>portability.erasureStatements('studio_records',{id})))).flat()]
}
