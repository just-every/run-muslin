// What this version needs from the database. The build fills in the names, so a new migration is counted by itself.
const migrations=Object.keys(import.meta.glob('../../migrations/core/*.sql',{query:'?raw',import:'default'})).map(path=>path.split('/').pop()!).sort()
const ledgers=['d1_migrations','_rer_deploy_migrations','rer_migrations']
const every=15*60_000
type Settings={DB:D1Database;AUTH_ORIGIN?:string;OWNER_EMAIL?:string;SESSION_SECRET?:string;INSTALLATION_KEY?:string}

/** Rows of studio_locks that lie in the past lock nothing. They hold when each part of the scheduled job last finished. */
export type Part='scheduled-job'|'scheduled-rights'
export const finished=(db:D1Database,part:Part,at:number)=>
 db.prepare("INSERT INTO studio_locks VALUES(?,'scheduler',?) ON CONFLICT(id) DO UPDATE SET until_at=max(until_at,excluded.until_at)").bind(part,at)
export const lastFinished=async(db:D1Database,part:Part)=>
 (await db.prepare('SELECT until_at AS at FROM studio_locks WHERE id=?').bind(part).first<{at:number}>())?.at??null

/** What stops an installation that has an owner from working. Before setup nothing is missing yet. Names only, never a value. */
export async function readiness({DB:db,...settings}:Settings){
 const needs:string[]=[]
 let scheduledJob:{lastRun:string|null;late:boolean}|undefined
 try{
  const tables=new Set((await db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all<{name:string}>()).results.map(row=>row.name))
  if(!tables.has('oa_operators')||!await db.prepare("SELECT 1 FROM oa_operators WHERE role='owner' AND status='active'").first())return {ok:true,needs}
  // A store that moved between hosts can hold two ledgers. A migration counts when either says that it was applied.
  const kept=ledgers.filter(name=>tables.has(name))
  if(kept.length){
   const read=await db.batch<{name:string;state?:string}>(kept.map(name=>db.prepare('SELECT * FROM '+name)))
   const applied=new Set(read.flatMap(({results})=>results).filter(row=>(row.state??'applied')==='applied').map(row=>row.name.split('/').pop()))
   const missing=migrations.filter(name=>!applied.has(name))
   if(missing.length)needs.push(`An update stopped before its migrations were done. Missing: ${missing.join(', ')}. Run the same deploy again.`)
  }
  if(tables.has('studio_locks')){
   const at=await lastFinished(db,'scheduled-job'),late=at!==null&&Date.now()-at>4*every
   scheduledJob={lastRun:at===null?null:new Date(at).toISOString(),late}
  }
 }catch{
  needs.push('The database does not answer.')
 }
 const missing=(['AUTH_ORIGIN','OWNER_EMAIL','SESSION_SECRET','INSTALLATION_KEY'] as const).filter(name=>!settings[name])
 if(missing.length)needs.unshift(`Settings missing: ${missing.join(', ')}. Put back the same values from the private settings file. Do not make new ones.`)
 return {ok:!needs.length,needs:[...needs,...scheduledJob?.late?[`The scheduled job last finished at ${scheduledJob.lastRun}. Check the cron trigger, and the log for a part that fails. It catches up by itself on its next run.`]:[]],...(scheduledJob&&{scheduledJob})}
}
