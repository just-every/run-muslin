import {Refusal, type Store} from './store.ts'
export async function active(store:Store){
 const row=await store.db.prepare("SELECT role FROM oa_operators WHERE id=? AND status='active'").bind(store.actor).first<{role:string}>()
 if(!row||!['owner','admin'].includes(row.role))throw new Refusal('Studio access requires an active owner or administrator',403)
}
export async function paused(store:Store){
 return Boolean(await store.db.prepare("SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=1 UNION ALL SELECT 1 FROM agent_door_state WHERE local_paused=1 OR json_extract(envelope,'$.paused')=1").first())
}
