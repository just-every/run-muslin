// Who told the company not to write to them, as Muslin knows it. A stop is only ever added. Muslin takes no yes to
// letters: a permission is about what a person gave, and never says that they want mail.
import {agentAdmission} from '../agent/native.ts'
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
/** Why Muslin writes no mail to the person of this request. Every mail Muslin writes to a customer is its own idea, so a stop
 * ends all of them, for agents and for people. With `ask` the company's relay is asked too, and its silence holds the mail. */
export async function heldLetter(store:Store,input:Input,ask?:(contact:string)=>Promise<string|undefined>){
 const who=agentAdmission(input)?`The person of request ${String(input.requestId)}`:'This person'
 let found=await stopOfSend(store,input)
 if(found&&!found.said&&ask){
  const unanswered=await ask(found.contact)
  found=await stopOfSend(store,input)
  if(unanswered&&found&&!found.said)return {code:'relay',says:`Whether ${who[0].toLowerCase()+who.slice(1)} told this company not to write to them is not known: ${unanswered}. Nothing was sent, and the request can be sent later`}
 }
 if(found?.said)return {code:'no_mail_wanted',says:`${who} told this company not to write to them, ${whereAndWhen(found.said)}. Nothing was sent. ${leaveOut}`}
 if(found&&await erasedAddress(store.db,spellings(found.contact)))return {code:'erased',says:`${wasErased} Nothing was sent. ${leaveOut}`}
 return null
}
export async function refuseStopped(...of:Parameters<typeof heldLetter>){
 const held=await heldLetter(...of)
 if(held)throw new Refusal(held.says)
}

/** Statements that keep these stops. One said on a later day takes the place of the one kept, and is handed on again: the
 * person can have said yes to another tool in between. What the relay says it knows already. Whoever was erased is not written
 * down again. A mark without an address that an older backup left of anybody else goes once they say it again. */
async function keep(db:Pick<Db,'prepare'>,stops:readonly Stop[],actor:string,source:Source){
 const rows=JSON.stringify(await Promise.all(stops.map(async stop=>({...stop,id:await mark(stop.email),erased:await erasedMarks([stop.email])}))))
 const v=(name:string)=>`json_extract(j.value,'$.${name}')`
 const laterDay=(one:string,other:string)=>`substr(${one},1,10)>substr(${other},1,10)`
 const erased="EXISTS(SELECT 1 FROM studio_erased WHERE asset_id IN (SELECT value FROM json_each(j.value,'$.erased')))"
 return [
  db.prepare(`INSERT INTO studio_erased SELECT ${v('id')},${v('at')} FROM json_each(?) j WHERE ${erased}
   ON CONFLICT(asset_id) DO UPDATE SET erased_at=excluded.erased_at WHERE ${laterDay('excluded.erased_at','studio_erased.erased_at')}`).bind(rows),
  db.prepare(`INSERT INTO studio_records(id,kind,actor,created_at,body) SELECT ${v('id')},'letters',?,?,
   json_object('seq',(SELECT coalesce(max(${seq}),0) FROM studio_records WHERE kind IN ('letters','letters-told'))+j.key+1,'email',${v('email')},'at',${v('at')},'said_to',${v('said_to')},'source',?)
   FROM json_each(?) j WHERE NOT ${erased} AND NOT EXISTS(SELECT 1 FROM studio_erased WHERE asset_id=${v('id')} AND ${laterDay('erased_at',v('at'))})
   ON CONFLICT(id) DO UPDATE SET actor=excluded.actor,created_at=excluded.created_at,body=excluded.body
    WHERE json_extract(excluded.body,'$.source')<>'relay' AND ${laterDay("json_extract(excluded.body,'$.at')","json_extract(studio_records.body,'$.at')")}`).bind(actor,new Date().toISOString(),source,rows),
  db.prepare(`DELETE FROM studio_erased WHERE asset_id IN (SELECT json_extract(value,'$.id') FROM json_each(?)) AND asset_id IN (SELECT id FROM studio_records WHERE kind='letters')`).bind(rows),
 ]
}
/** Keeps what the person said on their own page, what the relay knows of them, or the later days of a stop list. */
export async function hearStops(db:Db,stops:readonly Stop[],source:Source){
 if(stops.length)await db.batch(await keep(db,stops,source,source))
}

/** Those of these stops that come from somebody who was erased here, on a day that is new. Muslin keeps no address of theirs. */
export async function stopsOfErased(db:Pick<Db,'prepare'>,stops:readonly Stop[]){
 const rows=await Promise.all(stops.map(async({email,at})=>({email,at,id:await mark(email),erased:await erasedMarks([email])})))
 return (await db.prepare(`SELECT json_extract(j.value,'$.email') AS email,json_extract(j.value,'$.at') AS at FROM json_each(?) j
  WHERE EXISTS(SELECT 1 FROM studio_erased WHERE asset_id IN (SELECT value FROM json_each(j.value,'$.erased')))
   AND NOT EXISTS(SELECT 1 FROM studio_erased WHERE asset_id=json_extract(j.value,'$.id') AND substr(erased_at,1,10)>=substr(json_extract(j.value,'$.at'),1,10))`)
  .bind(JSON.stringify(rows)).all<{email:string;at:string}>()).results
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
 const rows=found.results.slice(0,STOPS_AT_ONCE),end=rows.at(-1),given=new Map(without.map(stop=>[stop.email,stop.at.slice(0,10)]))
 // Whoever gave an earlier day than the one kept here does not know the later one.
 return {stops:rows.flatMap(({email,at,said_to})=>(given.get(email)??'')>=at.slice(0,10)?[]:[{email,at,said_to}]),
  mark:end?`${end.seq}.${end.id.slice('letters_'.length)}`:typeof from==='string'?from:'',more:found.results.length>rows.length,address_unknown:lost.results[0].n}
}

/** When people said on their own page here that they want no more mail, without who. */
export async function pageStops(db:Pick<Db,'prepare'>,from:string,limit:number){
 return (await db.prepare(`SELECT ${seq} AS seq,created_at AS at FROM studio_records WHERE kind='letters' AND created_at>=? AND json_extract(body,'$.source')='page'
  ORDER BY created_at LIMIT ?`).bind(from,limit).all<{seq:number;at:string}>()).results
}

/** The same for people who were erased: which request that is still here is theirs. Only that request holds their address. */
export async function pageStopsOfErased(db:Pick<Db,'prepare'>,owner:string,from:string,limit:number){
 const {results:marks}=await db.prepare("SELECT asset_id AS id,erased_at AS at FROM studio_erased WHERE asset_id GLOB 'letters_*' AND erased_at>=? ORDER BY erased_at LIMIT ?").bind(from,limit).all<{id:string;at:string}>()
 if(!marks.length)return []
 const {results}=await db.prepare("SELECT id,json_extract(specification,'$.participant.contact') AS contact FROM proof_requests WHERE owner=? ORDER BY rowid DESC").bind(owner).all<{id:string;contact:string}>()
 const requests=await Promise.all(results.map(async row=>({id:row.id,marks:JSON.parse(await stopIds(row.contact)) as string[]})))
 return marks.flatMap(({id,at})=>requests.filter(row=>row.marks.includes(id)).slice(0,1).map(row=>({requestId:row.id,at})))
}

/** muslin.stops.read and muslin.stops.take. `tell` hears each stop of somebody erased before it is kept without an address. */
export async function letterStops(store:Store,action:string,input:Input,tell:(stops:readonly Stop[])=>Promise<void>){
 if(action==='stops.read')return since(store.db,input.since)
 if(!Array.isArray(input.stops)||input.stops.length>STOPS_AT_ONCE)throw new Refusal(`Check stops: a list of at most ${STOPS_AT_ONCE}`)
 const now=Date.now(),{stops,unreadable}=readStops(input.stops,now)
 await tell(stops)
 // An approved call commits only if its first statement changes exactly one row. This one says when stops last came in.
 const round=store.db.prepare("INSERT INTO studio_locks VALUES('stops-taken',?,?) ON CONFLICT(id) DO UPDATE SET holder=excluded.holder,until_at=excluded.until_at").bind(store.actor,now)
 const [,erased,named]=await store.commit([round,...await keep(store.db,stops,store.actor,'carried')])
 const taken=erased.meta.changes+named.meta.changes
 return {taken,already:stops.length-taken,newer_yes:[],unreadable,...(input.since!==undefined&&await since(store.db,input.since,stops))}
}

/** The stops here with an address that these marks name as erased, as an older backup brings them back. */
export async function erasedAmong(db:Pick<Db,'prepare'>,marks:ReadonlySet<string>){
 const {results}=await db.prepare("SELECT id,json_extract(body,'$.email') AS email FROM studio_records WHERE kind='letters'").all<{id:string;email:string}>()
 return (await Promise.all(results.map(async({id,email})=>(await erasedMarks([email])).some(mark=>marks.has(mark))?[id]:[]))).flat()
}
/** Brings the marks of a stop list here: a later day to a stop that is here with its address, and else the mark. */
export async function hearMarks(db:Db,marks:readonly {id:string;at?:unknown}[],madeAt:string){
 const {results}=await db.prepare(`SELECT json_extract(body,'$.email') AS email,json_extract(j.value,'$.at') AS at FROM json_each(?) j JOIN studio_records r ON r.id=json_extract(j.value,'$.id') AND r.kind='letters'`)
  .bind(JSON.stringify(marks.filter(({id})=>id.startsWith('letters_')))).all<{email:string;at:string}>()
 await hearStops(db,results.map(row=>({...row,said_to:'Muslin, a stop list made on '+madeAt.slice(0,10)})),'carried')
}

/** What an erasure takes and leaves: the address goes, and a mark that names nobody keeps the stop. `stopped` holds the IDs of the stops. */
export async function forgetStops(db:Pick<Db,'prepare'>,stopped:string){
 const {results}=await db.prepare("SELECT id,json_extract(body,'$.email') AS email FROM studio_records WHERE kind='letters' AND id IN (SELECT value FROM json_each(?))")
  .bind(stopped).all<{id:string;email:string}>()
 const ids=JSON.stringify(results.map(row=>row.id))
 return {ids:results.map(row=>row.id),
  // The door keeps the answers in which a stop was handed on.
  written:results.map(row=>JSON.stringify(row.email)),
  statements:results.length?[
   db.prepare(`INSERT OR IGNORE INTO studio_erased SELECT id,${at} FROM studio_records WHERE id IN (SELECT value FROM json_each(?))`).bind(ids),
   db.prepare('DELETE FROM studio_records WHERE id IN (SELECT value FROM json_each(?))').bind(ids),
  ]:[]}
}
