// The company's mail relay: it is told who said stop here, asked before a letter leaves, and knows each letter as one.
import type {Bindings} from '../../auth.server.ts'
import {createMailSender} from '../../modules/mail/index.mjs'
import type {outgoing} from '../outgoing.ts'
import {hash,Refusal} from '../store.ts'
import {RELAY_STOPS,relayStops,stopTime,STOPS_AT_ONCE,type RelayProblem,type Stop} from './company-stops.ts'
import {hearStops,letterAddresses,stopIds,stopsOfErased} from './stops.ts'

const relaySaid='The company’s mail relay'
const companyRelay=(env:Bindings)=>env.AUTH_LOCAL==='true'?undefined:relayStops(env)
/** Whether the relay can carry stops. With other settings nothing can be asked, so letters wait and agents carry the stops. */
export const throughRelay=(env:Bindings)=>!!companyRelay(env)&&!!env.MAIL_API_KEY&&/^https:\/\/[^/]+\/api\/managed-mail\/send$/.test(env.MAIL_RELAY_URL??'')

/** A Business that is stopped has ended the connection to the relay. */
const businessStopped=(db:D1Database)=>db.prepare('SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=1').first()
/** Tells the relay each stop it does not know from Muslin yet. */
export async function tellStops(env:Bindings){
 const relay=companyRelay(env),{DB:db}=env
 if(!relay||await businessStopped(db))return
 // Another relay or key starts from the first stop again. The relay takes a repeat without a change.
 const to=await hash(new TextEncoder().encode(`muslin-letters-told/1\n${env.MAIL_RELAY_URL}\n${env.MAIL_API_KEY}`))
 for(;;){
  const {results}=await db.prepare(`SELECT json_extract(body,'$.email') AS email,json_extract(body,'$.at') AS at,json_extract(body,'$.seq') AS seq FROM studio_records
   WHERE kind='letters' AND json_extract(body,'$.source')<>'relay'
    AND json_extract(body,'$.seq')>coalesce((SELECT json_extract(body,'$.seq') FROM studio_records WHERE id='letters-told' AND json_extract(body,'$.to')=?),0)
   ORDER BY json_extract(body,'$.seq') LIMIT ?`).bind(to,STOPS_AT_ONCE).all<{email:string;at:string;seq:number}>()
  if(!results.length)return
  const answer=await relay.tell(results)
  if('problem' in answer){
   console.warn('The mail relay was not told of every stop yet. Muslin tries again with the next schedule.',answer.problem)
   return {problem:answer.problem,to}
  }
  await db.prepare(`INSERT INTO studio_records(id,kind,actor,created_at,body) VALUES('letters-told','letters-told','relay',?,?)
   ON CONFLICT(id) DO UPDATE SET created_at=excluded.created_at,body=excluded.body`).bind(new Date().toISOString(),JSON.stringify({to,seq:results.at(-1)!.seq})).run()
 }
}

/** Somebody who was erased here says stop. Muslin keeps no address of theirs, so the relay hears of it now, or nothing is
 * recorded and the stop is asked for again. Wrong mail settings hold no stop up. */
export async function tellOfErased(env:Bindings,stops:readonly Stop[]){
 const relay=companyRelay(env)
 if(!relay||await businessStopped(env.DB))return
 const theirs=await stopsOfErased(env.DB,stops)
 if(!theirs.length)return
 const answer=await relay.tell(theirs)
 if(!('problem' in answer))return
 console.warn('The mail relay was not told that somebody erased here said stop.',answer.problem)
 if(answer.problem==='unreachable'||answer.problem==='wait')throw new Refusal('Nothing was taken yet. Among these are people who were erased here, so Muslin keeps no address of theirs, and the company’s mail relay could not be reached to tell it. Take the same stops again in a few minutes')
}

/** An erasure takes the address that the relay needs. So it waits while the relay is only out of reach and does not know
 * this person's stop yet: the company's other tools would go on writing. Wrong mail settings never hold an erasure up. */
export async function toldBeforeErasure(env:Bindings,contact:string){
 const untold=await tellStops(env)
 if(untold?.problem!=='unreachable'&&untold?.problem!=='wait')return
 const waiting=await env.DB.prepare(`SELECT 1 FROM studio_records WHERE id IN (SELECT value FROM json_each(?)) AND json_extract(body,'$.source')<>'relay'
  AND json_extract(body,'$.seq')>coalesce((SELECT json_extract(body,'$.seq') FROM studio_records WHERE id='letters-told' AND json_extract(body,'$.to')=?),0)`)
  .bind(await stopIds(contact),untold.to).first()
 if(waiting)throw new Refusal('Nothing was erased yet. This person told the company not to write to them, and the company’s mail relay does not know it: it could not be reached. Erase again in a few minutes')
}

const problems:Record<RelayProblem['problem'],string>={unreachable:'did not answer',wait:'asked to wait',
 key:'no longer accepts this installation’s key. The owner checks the mail connection',absent:'gave no answer that can be used. The owner checks the mail connection'}
/** Keeps what the relay knows of this person. Without an answer it returns why, and the letter waits: silence is no permission. */
export async function askRelay(env:Bindings,contact:string):Promise<string|undefined>{
 const relay=companyRelay(env),emails=letterAddresses(contact)
 if(!relay||!emails.length)return
 const answer=await relay.ask(emails)
 if('problem' in answer)return `the company’s mail relay ${problems[answer.problem]}${answer.seconds?` for ${answer.seconds} seconds`:''}`
 const now=Date.now()
 await hearStops(env.DB,[...answer.stopped].map(([email,at])=>({email,at:stopTime(at,now)??new Date(now).toISOString(),said_to:relaySaid})),'relay')
}

const unsent=(code:unknown,reason:unknown)=>
 code==='business_mail_recipient_forbidden'&&reason==='outside_mail_off'?'Nothing left. Mail to people outside your company is off. The owner turns it on once in Run Edit Run: Business > Settings > Domain, "Mail to customers and prospects". No agent can turn it on.'
 :code==='business_mail_domain_unsigned'?'Nothing left. The company domain is not set up to send yet. The owner finds the next step in Run Edit Run: Business > Settings > Domain.':undefined

type Outgoing=NonNullable<ReturnType<typeof outgoing>>
/** Sends one letter. `unsent` says why nothing left where the relay says so, `stopped` that the person told the company to stop. */
export async function sendLetter(env:Bindings,mail:Outgoing,letter:{deliveryId:string;to:string;subject:string;text:string}):Promise<{report:Awaited<ReturnType<Outgoing['sender']['send']>>;unsent?:string;stopped?:boolean}>{
 const message={...letter,from:mail.from,to:[letter.to]}
 if(env.MAIL_PROVIDER!=='rer')return {report:await mail.sender.send(message)}
 let refusal:{code?:unknown;reason?:unknown}|null=null
 const sender=createMailSender({provider:'rer',mode:'production',apiKey:env.MAIL_API_KEY,relayUrl:env.MAIL_RELAY_URL},{async fetch(...request:Parameters<typeof fetch>){
  const response=await fetch(...request)
  if(response.status>=400)refusal=await response.clone().json<{code?:unknown;reason?:unknown}|null>().catch(()=>null)
  return response
 }})
 // Only the relay takes a message key. Without List-Unsubscribe it counts a mail as sign-in mail, which also reaches
 // people who said stop. It puts its own one-click link and footer in its place.
 const report=await sender.send({...message,messageKey:letter.deliveryId,headers:{'List-Unsubscribe':`<${env.AUTH_ORIGIN}/>`}})
 const {code,reason}=(refusal??{}) as {code?:unknown;reason?:unknown}
 if(!RELAY_STOPS.includes(String(code)))return {report,unsent:unsent(code,reason)}
 await askRelay(env,letter.to)
 // It names the day only of some. The refusal itself is a stop too.
 await hearStops(env.DB,letterAddresses(letter.to).map(email=>({email,at:new Date().toISOString(),said_to:relaySaid})),'relay')
 return {report,stopped:true}
}
