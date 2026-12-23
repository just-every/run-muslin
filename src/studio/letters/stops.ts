// Who told the company not to write to them, as Muslin knows it. A stop is only ever added. Muslin takes no yes to
// letters: a permission is about what a person gave, and never says that they want mail.
import {addresses,erasedAddress,erasedMarks,spellings,wasErased} from '../import-consent.ts'
import {hash,Refusal,type Input,type Store} from '../store.ts'
import {readStops,stopAddress,STOPS_AT_ONCE,type Stop} from './company-stops.ts'

type Db=Pick<D1Database,'prepare'|'batch'>
/** Where Muslin has it from. What the relay said is not told to the relay again. */
export type Source='page'|'carried'|'relay'
/** `said_to` is null when the person was erased since, or an older backup was put back: only a one-way mark is left. */
export type Said={at:string;said_to:string|null}

/** The ID of a stop, and the mark that stays in studio_erased without the address. */
const mark=async(email:string)=>'letters_'+await hash(new TextEncoder().encode('muslin-letters-stopped/1\n'+email))
/** A contact can hold a name, or several addresses. A stop of one of them counts for all. */
export const letterAddresses=(contact:string)=>[...new Set([contact,...addresses(contact)].flatMap(value=>stopAddress(value)??[]))]
export const stopIds=async(contact:string)=>JSON.stringify(await Promise.all(letterAddresses(contact).map(mark)))
const at="json_extract(body,'$.at')",seq="json_extract(body,'$.seq')"

/** The stop that holds for this contact. */
export async function stopOf(db:Pick<Db,'prepare'>,contact:string){
 return db.prepare(`SELECT ${at} AS at,json_extract(body,'$.said_to') AS said_to FROM studio_records WHERE id IN (SELECT value FROM json_each(?1))
  UNION ALL SELECT erased_at,NULL FROM studio_erased WHERE asset_id IN (SELECT value FROM json_each(?1)) LIMIT 1`).bind(await stopIds(contact)).first<Said>()
}

/** The stop that holds for the person of a request, unless this very send was already attempted. */
async function stopOfSend(store:Store,input:Input){
 const row=await store.db.prepare(`SELECT json_extract(specification,'$.participant.contact') AS contact FROM proof_requests r WHERE id=? AND owner=?
  AND NOT EXISTS(SELECT 1 FROM proof_transport WHERE request_id=r.id AND client_key=?)`)
  .bind(String(input.requestId),store.actor,String(input.key)).first<{contact:string}>()
 return row&&{contact:row.contact,said:await stopOf(store.db,row.contact)}
}
export const whereAndWhen=({at,said_to}:Said)=>`on ${at.slice(0,10)}. ${said_to?`Where they said it: ${said_to.replace(/\.$/,'')}`:'Where they said it is not kept here any more'}`
const leaveOut='Do not write to them with another tool either.'
/** Every mail Muslin writes to a customer is its own idea, so a stop ends all of them, for agents and for people. */
export async function refuseStopped(store:Store,input:Input,ask?:(contact:string)=>Promise<string|undefined>){
 let found=await stopOfSend(store,input)
 if(found&&!found.said&&ask){
  const unanswered=await ask(found.contact)
  found=await stopOfSend(store,input)
  if(unanswered&&found&&!found.said)throw new Refusal(`Whether the person of request ${String(input.requestId)} told this company not to write to them is not known: ${unanswered}. Nothing was sent, and the request can be sent later`)
 }
 if(found?.said)throw new Refusal(`The person of request ${String(input.requestId)} told this company not to write to them, ${whereAndWhen(found.said)}. Nothing was sent. ${leaveOut}`)
 if(found&&await erasedAddress(store.db,spellings(found.contact)))throw new Refusal(`${wasErased} Nothing was sent. ${leaveOut}`)
}

/** Statements that keep these stops. One said on a later day takes the place of the one kept, and is handed on again: the
 * person can have said yes to another tool in between. What the relay says it knows already. Whoever was erased is not written down again. */
async function keep(db:Pick<Db,'prepare'>,stops:readonly Stop[],actor:string,source:Source){
 const rows=JSON.stringify(await Promise.all(stops.map(async stop=>({...stop,id:await mark(stop.email),erased:await erasedMarks([stop.email])}))))
 const v=(name:string)=>`json_extract(j.value,'$.${name}')`
 return [
  db.prepare(`INSERT OR IGNORE INTO studio_erased SELECT ${v('id')},${v('at')} FROM json_each(?) j
   WHERE EXISTS(SELECT 1 FROM studio_erased WHERE asset_id IN (SELECT value FROM json_each(j.value,'$.erased'))) AND NOT EXISTS(SELECT 1 FROM studio_records WHERE id=${v('id')})`).bind(rows),
  db.prepare(`INSERT INTO studio_records(id,kind,actor,created_at,body) SELECT ${v('id')},'letters',?,?,
   json_object('seq',(SELECT coalesce(max(${seq}),0) FROM studio_records WHERE kind IN ('letters','letters-told'))+j.key+1,'email',${v('email')},'at',${v('at')},'said_to',${v('said_to')},'source',?)
   FROM json_each(?) j WHERE NOT EXISTS(SELECT 1 FROM studio_erased WHERE asset_id=${v('id')})
   ON CONFLICT(id) DO UPDATE SET actor=excluded.actor,created_at=excluded.created_at,body=excluded.body
    WHERE json_extract(excluded.body,'$.source')<>'relay' AND substr(json_extract(excluded.body,'$.at'),1,10)>substr(json_extract(studio_records.body,'$.at'),1,10)`).bind(actor,new Date().toISOString(),source,rows),
 ]
}
/** Keeps what the person said on their own page, or what the relay knows of them. */
export async function hearStops(db:Db,stops:readonly Stop[],source:'page'|'relay'){
 if(stops.length)await db.batch(await keep(db,stops,source,source))
}

/** Stops in the order Muslin learned of them. */
async function since(db:Db,from:unknown,without:readonly Stop[]=[]){
 // The mark names one row. When that row is gone (an erasure, an older backup), start again: a repeat is safe, a gap is not.
 const [,last,id]=/^(\d{1,15})\.([0-9a-f]{64})$/.exec(typeof from==='string'?from:'')??[null,'0','']
 type Kept=Stop&{seq:number;id:string}
 const [found,lost]=await db.batch<Kept&{n:number}>([
  db.prepare(`SELECT id,${seq} AS seq,json_extract(body,'$.email') AS email,${at} AS at,json_extract(body,'$.said_to') AS said_to FROM studio_records
   WHERE kind='letters' AND ${seq}>coalesce((SELECT ${seq} FROM studio_records WHERE id='letters_'||? AND ${seq}=?),0) ORDER BY ${seq} LIMIT ?`).bind(id,Number(last),STOPS_AT_ONCE+1),
  db.prepare("SELECT count(*) AS n FROM studio_erased WHERE asset_id GLOB 'letters_*' AND asset_id NOT IN (SELECT id FROM studio_records WHERE kind='letters')"),
 ])
 const rows=found.results.slice(0,STOPS_AT_ONCE),end=rows.at(-1),given=new Set(without.map(stop=>stop.email))
 return {stops:rows.flatMap(({email,at,said_to})=>given.has(email)?[]:[{email,at,said_to}]),
  mark:end?`${end.seq}.${end.id.slice('letters_'.length)}`:typeof from==='string'?from:'',more:found.results.length>rows.length,address_unknown:lost.results[0].n}
}

/** When people said on their own page here that they want no more mail, without who. */
export async function pageStops(db:Pick<Db,'prepare'>,from:string,limit:number){
 return (await db.prepare(`SELECT ${seq} AS seq,created_at AS at FROM studio_records WHERE kind='letters' AND created_at>=? AND json_extract(body,'$.source')='page'
  ORDER BY created_at LIMIT ?`).bind(from,limit).all<{seq:number;at:string}>()).results
}

/** muslin.stops.read and muslin.stops.take. */
export async function letterStops(store:Store,action:string,input:Input){
 if(action==='stops.read')return since(store.db,input.since)
 if(!Array.isArray(input.stops)||input.stops.length>STOPS_AT_ONCE)throw new Refusal(`Check stops: a list of at most ${STOPS_AT_ONCE}`)
 const now=Date.now(),{stops,unreadable}=readStops(input.stops,now)
 // An approved call commits only if its first statement changes exactly one row. This one says when stops last came in.
 const round=store.db.prepare("INSERT INTO studio_locks VALUES('stops-taken',?,?) ON CONFLICT(id) DO UPDATE SET holder=excluded.holder,until_at=excluded.until_at").bind(store.actor,now)
 const [,erased,named]=await store.commit([round,...await keep(store.db,stops,store.actor,'carried')])
 const taken=erased.meta.changes+named.meta.changes
 return {taken,already:stops.length-taken,newer_yes:[],unreadable,...(input.since!==undefined&&await since(store.db,input.since,stops))}
}

/** What an erasure takes and leaves: the address goes, and a mark that names nobody keeps the stop. */
export async function forgetStops(db:Pick<Db,'prepare'>,contact:string){
 const {results}=await db.prepare("SELECT id,json_extract(body,'$.email') AS email FROM studio_records WHERE kind='letters' AND id IN (SELECT value FROM json_each(?))")
  .bind(await stopIds(contact)).all<{id:string;email:string}>()
 const ids=JSON.stringify(results.map(row=>row.id))
 return {ids:results.map(row=>row.id),
  // The door keeps the answers in which a stop was handed on.
  written:results.map(row=>JSON.stringify(row.email)),
  statements:results.length?[
   db.prepare(`INSERT OR IGNORE INTO studio_erased SELECT id,${at} FROM studio_records WHERE id IN (SELECT value FROM json_each(?))`).bind(ids),
   db.prepare('DELETE FROM studio_records WHERE id IN (SELECT value FROM json_each(?))').bind(ids),
  ]:[]}
}
