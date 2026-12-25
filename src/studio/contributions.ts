import {dispatchable,letter,type Packet} from './proof/requests.ts'
import {proof} from './proof/index.ts'
import {against,confirmRecord,recordedPermissions} from './proof/rights.ts'
import type {Evidence} from './proof/records.ts'
import {active,paused} from './admission.ts'
import {agentAdmission} from './agent/native.ts'
import {askRelay,sendLetter} from './letters/relay.ts'
import {refuseStopped,stopOf,whereAndWhen} from './letters/stops.ts'
import {importedNo,leaveOut,refuseAfterNo,saidStop,wasErased} from './import-consent.ts'
import {noesHere} from './closed-uses.ts'
import {requestsByContact,requestsOfOthers} from './imported.ts'
import {requestState} from './request-state.ts'
import {requester} from './company-name.ts'
import {mayWrite,ownLetter,refuseSpent} from './own-send.ts'
import type {Shown} from './viewer.ts'
import {neverLeft,noSender,outgoing} from './outgoing.ts'
import {MailValidationError} from '../modules/mail/index.mjs'
import type {Bindings} from '../auth.server.ts'
import {Refusal,Store,type Input} from './store.ts'

/** What the imported records say this person already answered. An agent does not ask somebody again who said no. */
async function heardBefore(store:Store,input:Input){
 // No address is this long, and the request below refuses it in its own words.
 if(String((input.participant as Input|undefined)?.contact??'').length>320)return {}
 const contact=String((input.participant as Input|undefined)?.contact??'')
 const [{sure,possible,erased,stopped,asked},said]=await Promise.all([importedNo(store,(input.participant??{}) as Input),stopOf(store.db,contact)])
 // The same key reads back a request that is already here.
 if((said||sure.length||erased||stopped)&&agentAdmission(input)&&!await store.db.prepare('SELECT 1 FROM proof_requests WHERE owner=? AND client_key=?').bind(store.actor,String(input.key)).first())
  throw new Refusal(said?`This person told the company not to write to them, ${whereAndWhen(said)}. Nothing was prepared. Do not write to them with another tool either.`:erased?`${wasErased} Nothing was prepared. Leave them out`:!sure.length?`${saidStop} Nothing was prepared. ${leaveOut}`:`This person already said no, in imported ${sure.join(', ')}. Nothing was prepared. Leave them out. If they said yes since, import that with its date, as a later version of the same evidence. Only a person signed in to the studio can decide to ask again`)
 const {results:known}=await store.db.prepare('SELECT id FROM proof_requests WHERE owner=? AND client_key=?').bind(store.actor,String(input.key)).all<{id:string}>()
 const earlier=(await requestsByContact(store))(contact).flatMap(({requestId,state,mail,opened})=>requestId===known[0]?.id?[]:[{requestId,state,...(mail&&{mail}),...(opened&&{opened})}])
 const declinedElsewhere=contact.trim()&&(await requestsOfOthers(store,contact)).some(({declined})=>declined)
 return {...(earlier.length&&{earlierRequests:earlier}),...(declinedElsewhere&&{declinedHere:'This address declined a request from a colleague here, or took back everything they gave for it. Check with the owner before you send'}),...(said&&{saidStop:said}),...(sure.length&&{saidNo:sure}),...(erased&&{erasedHere:true}),...(stopped&&{stoppedHere:true}),
  ...(asked&&{askedHere:'This person was already asked here, before an older backup was put back. Check with the owner before you send'}),
  ...(possible.length&&{possibleNo:{recordIds:possible,reason:'Somebody of the same name said no in these imported records. Check that this is another person before you send it'}})}
}

type Asked={id:string;scope:Shown}[]

export async function contribution(store:Store,env:Bindings,action:string,input:Input,managedIssue:()=>Promise<(use:Shown)=>string|null>){
 const standing=agentAdmission(input)?.standing
 const perform=(name:string,data:Input,from?:string)=>proof(env.DB,store.actor,name,data,env.AUTH_ORIGIN,from,standing,noesHere(env.DB))
 const issues=async(asked:Asked)=>{
  const issue=await managedIssue()
  return asked.flatMap(({id,scope})=>{const reason=issue(scope);return reason?[{id,issue:reason}]:[]})
 }
 if(action==='proof.request.prepare'||action==='rights.request'){
  const heard=action==='proof.request.prepare'?await heardBefore(store,input):{}
  // Say now, while the terms can still change, which uses a managed link could not carry after a yes.
  const result=await perform(action,input,await requester(store,env)) as {packet?:Packet},managedIssues=await issues(input.choices as Asked)
  // Whoever wrote the request reads the finished mail before they ask the owner to let it go.
  return {...result,...(action==='proof.request.prepare'&&result.packet&&{letter:letter(result.packet)}),managedIssues,...heard}
 }
 if(action==='proof.request.reissue')return perform(action,input,await requester(store,env))
 if(action==='proof.request.letter'){
  if(agentAdmission(input))throw new Refusal('proof.request.prepare already gave you the letter',403)
  // Whoever is about to send it reads this each time, not only when the request was made.
  const {uses,...read}=await ownLetter(store,env,input)
  return {...read,managedIssues:await issues(uses)}
 }
 if(action==='proof.request.status')return requestState(env.DB.withSession('first-primary'),store.actor,input,noesHere(env.DB))
 if(action==='proof.rights.inspect')return perform('rights.inspect',input)
 if(action==='rights.recorded'||action==='rights.confirm_evidence'){
  if(agentAdmission(input))throw new Refusal('Only a person signed in to the studio can say that a recorded yes is the customer\'s',403)
  const db=env.DB.withSession('first-primary')
  return action==='rights.recorded'?recordedPermissions(db,store.actor,input,noesHere(env.DB)):confirmRecord(db,store.actor,input,store.actor)
 }
 if(action==='rights.record_evidence'){
  // An agent can write down what it says a customer said. It becomes a yes when a person said so, by hand or by approving that call.
  const agent=agentAdmission(input),person=agent?agent.approvers[0]?.id:store.actor
  const saved=await perform(action,input) as {id:string;subject:string;evidence:Evidence}
  if(saved.evidence.outcome!=='granted')return saved
  const db=env.DB.withSession('first-primary'),requestId=String(input.requestId)
  if(person)await confirmRecord(db,store.actor,{requestId,recordId:saved.id},person)
  const [kind,id]=saved.subject.split(/:(.*)/s)
  const {refused,back,another}=await against(db,requestId,{kind,id},saved.evidence,noesHere(env.DB))
  if(another)return {...saved,confirmed:!!person,notTheirs:true,
   next:`This opens nothing. Only ${another} can say yes to their own words, and this record can have ended what they allowed for the same use of these words before. If this is ${another}, record it again with the name exactly as in the request. If it is a photographer or somebody else, record it with subject kind supporting and an id of its own, and then record the yes of ${another} again`}
  if(refused)return {...saved,confirmed:!!person,refusedSince:true,
   next:refused==='final'?'This opens nothing. This person took back everything they gave for this request on their page, and that is final for it. If they said yes again since, prepare a new request for them with proof.request.prepare and record that yes there':'This opens nothing. This person said no after the date of these words, on this or another request, or in an imported record without a clear date. If they said yes again since, attach that newer mail or letter with proof.source.attach and its own capturedAt, and record the yes for it. If the no stands in an imported record without a clear date, import their yes as a later version of the same evidence first'}
  return {...saved,confirmed:!!person,...(back.length&&{takenBack:`This person took this use back on ${new Date(Math.max(...back)).toISOString()}. Only a yes from after that counts. If this mail or letter is older, record outcome declined for the same use now`}),next:person&&kind!=='source'?'rights.check counts it from now on, for the uses it names. It puts no file anywhere'
   :person?'With proof.source.attach\'s sourceId and no receiptId, asset.ingest takes these words for a card. Words from the customer\'s own page keep their receiptId'
   :'This is on record and opens no use yet. Ask the owner to read it: they open '+env.AUTH_ORIGIN+'/app?view=stories&request='+input.requestId+' and press This is their yes'}
 }
 if(action==='proof.story.edit'&&(input.kind==='clip'||input.kind==='quote'))return perform('proof.excerpt.edit',input)
 if(action==='proof.request.reconcile'){
  const observed=await perform('proof.request.recheck',input) as {state:string;createdAt:number}
  // The sender answers or gives up within a minute. An attempt still pending long after that lost its receipt.
  const lost=observed.state==='uncertain'||observed.state==='pending'&&Date.now()-observed.createdAt>=600000
  if(!lost||!input.observation)return observed
  return perform('proof.request.receipt',input)
 }
 if(action!=='proof.request.send')return perform(action,input)
 if(agentAdmission(input)){await refuseAfterNo(store,input);await refuseSpent(store,input)}
 else await mayWrite(store,env,input)
 const mail=outgoing(env)
 await refuseStopped(store,input,mail?contact=>askRelay(env,contact):undefined)
 if(!mail)throw new Refusal(noSender)
 if(await paused(store))throw new Refusal('Sending is paused',403)
 const reservation=await perform(action,{...input,transport:env.MAIL_PROVIDER}) as {attemptId:string;requestId:string;disposition:string;packetSha256:string;packet?:{to:string;subject:string;body:string}}
 const {attemptId,requestId,packet}=reservation
 if(reservation.disposition!=='send'||!packet)return reservation
 await active(store)
 // The stop can have come while this was being prepared.
 const said=await stopOf(store.db,packet.to)
 if(said||await paused(store)||!await dispatchable(env.DB.withSession('first-primary'),store.actor,attemptId,reservation.packetSha256,standing)){
  return perform('proof.request.receipt',{attemptId,requestId,key:attemptId,reference:attemptId,observation:'not_sent',
   evidence:said?`Nothing left. This person told the company not to write to them, ${whereAndWhen(said)}.`:'Dispatch stopped before transport. Check Pause, whether the request was cancelled, the owner\'s lasting yes, the private link and the current response.'})
 }
 let sent
 try{sent=await sendLetter(env,mail,{deliveryId:attemptId,to:packet.to,subject:packet.subject,text:packet.body})}
 catch(error){
  const unsent=error instanceof MailValidationError&&neverLeft(error.code)
  return perform('proof.request.receipt',{attemptId,requestId,key:attemptId,reference:attemptId,...unsent
   ?{observation:'not_sent',evidence:'Nothing left. The sender refused the message or its settings: '+error.code}
   :{observation:'uncertain',evidence:'No acknowledgement from the configured sender. Verify the original attempt.'}})
 }
 const {report}=sent,heard=sent.stopped?await stopOf(store.db,packet.to):null
 const why=heard?`Nothing left. The mail relay refused the letter: this person told the company not to write to them, ${whereAndWhen(heard)}. Do not write to them with another tool either.`:sent.unsent
 if(why)return perform('proof.request.receipt',{attemptId,requestId,key:attemptId,reference:attemptId,observation:'not_sent',evidence:why})
 const observation=report.status==='accepted'?'sent':report.status==='rejected'||report.status==='rate_limited'?'not_sent':'uncertain'
 return perform('proof.request.receipt',{attemptId,requestId,key:attemptId,reference:report.providerMessageId??attemptId,observation,actualSender:mail.from,evidence:report.provider+' · '+report.status})
}
