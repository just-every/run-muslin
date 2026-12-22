import {dispatchable} from './proof/requests.ts'
import {proof} from './proof/index.ts'
import {active,paused} from './admission.ts'
import {publisher} from './viewer.ts'
import type {Use} from './rights/index.ts'
import {operatorMail} from '../mail.server.mjs'
import {MailValidationError,type MailSender} from '../modules/mail/index.mjs'
import {company,type Bindings} from '../auth.server.ts'
import {Refusal,Store,type Input} from './store.ts'

// The participant reads who is asking: the company, or the person before it has a name. Never an account ID.
async function requester(store:Store,env:Bindings){
 const {displayName}=await company(env).publicBrand()
 if(displayName)return displayName
 const person=await store.db.prepare('SELECT display_name AS name FROM oa_operators WHERE id=?').bind(store.actor).first<{name:string}>()
 return person?.name.trim()||publisher(env)
}

export async function contribution(store:Store,env:Bindings,action:string,input:Input,managedIssue:()=>Promise<(use:Use)=>string|null>){
 const perform=(name:string,data:Input,from?:string)=>proof(env.DB,store.actor,name,data,env.AUTH_ORIGIN,from)
 if(action==='proof.request.prepare'||action==='rights.request'){
  // Say now, while the terms can still change, which uses a managed link could not carry after a yes.
  const result=await perform(action,input,await requester(store,env)),issue=await managedIssue()
  const managedIssues=(input.choices as {id:string;scope:Use}[]).flatMap(({id,scope})=>{const reason=issue(scope);return reason?[{id,issue:reason}]:[]})
  return {...result as object,managedIssues}
 }
 if(action==='proof.request.reissue')return perform(action,input,await requester(store,env))
 if(action==='proof.rights.inspect')return perform('rights.inspect',input)
 if(action==='proof.story.edit'&&(input.kind==='clip'||input.kind==='quote'))return perform('proof.excerpt.edit',input)
 if(action==='proof.request.reconcile'){
  const observed=await perform('proof.request.recheck',input) as {state:string;createdAt:number}
  // The sender answers or gives up within a minute. An attempt still pending long after that lost its receipt.
  const lost=observed.state==='uncertain'||observed.state==='pending'&&Date.now()-observed.createdAt>=600000
  if(!lost||!input.observation)return observed
  return perform('proof.request.receipt',input)
 }
 if(action!=='proof.request.send')return perform(action,input)
 const sender=operatorMail(env) as MailSender|undefined
 if(!sender||!env.MAIL_FROM||env.RER_DEMO==='1'||env.AUTH_LOCAL==='true')throw new Refusal('No eligible sender is configured. The packet is still private. The person you work for can copy its link from this request in the studio and send it to the participant themselves')
 if(await paused(store))throw new Refusal('Sending is paused',403)
 const reservation=await perform(action,{...input,transport:env.MAIL_PROVIDER}) as {attemptId:string;requestId:string;disposition:string;packetSha256:string;packet?:{to:string;subject:string;body:string}}
 const {attemptId,requestId,packet}=reservation
 if(reservation.disposition!=='send'||!packet)return reservation
 await active(store)
 if(await paused(store)||!await dispatchable(env.DB.withSession('first-primary'),store.actor,attemptId,reservation.packetSha256)){
  return perform('proof.request.receipt',{attemptId,requestId,key:attemptId,reference:attemptId,observation:'not_sent',
   evidence:'Dispatch stopped before transport. Check Pause, the private link and the current response.'})
 }
 // Only the relay takes a message key. Every other provider refuses the whole message, so nothing would leave.
 const message={deliveryId:attemptId,...env.MAIL_PROVIDER==='rer'&&{messageKey:attemptId},from:env.MAIL_FROM,to:[packet.to],subject:packet.subject,text:packet.body}
 let report
 try{report=await sender.send(message)}
 catch(error){
  // The sender checks its settings and the message before it contacts anyone. Only a fault in a reply comes later.
  const unsent=error instanceof MailValidationError&&!/^invalid_(send_result|result_code|provider_message_id|recipient_)/.test(error.code)
  return perform('proof.request.receipt',{attemptId,requestId,key:attemptId,reference:attemptId,...unsent
   ?{observation:'not_sent',evidence:'Nothing left. The sender refused the message or its settings: '+error.code}
   :{observation:'uncertain',evidence:'No acknowledgement from the configured sender. Verify the original attempt.'}})
 }
 const observation=report.status==='accepted'?'sent':report.status==='rejected'||report.status==='rate_limited'?'not_sent':'uncertain'
 return perform('proof.request.receipt',{attemptId,requestId,key:attemptId,reference:report.providerMessageId??attemptId,observation,actualSender:env.MAIL_FROM,evidence:report.provider+' · '+report.status})
}
