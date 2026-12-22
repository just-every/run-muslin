import {dispatchable} from './proof/requests.ts'
import {proof} from './proof/index.ts'
import {publisher} from './viewer.ts'
import {active,paused} from './admission.ts'
import {operatorMail} from '../mail.server.mjs'
import type {MailSender} from '../modules/mail/index.mjs'
import type {Bindings} from '../auth.server.ts'
import {Refusal,Store,type Input} from './store.ts'

export async function contribution(store:Store,env:Bindings,action:string,input:Input){
 const requester=['proof.request.prepare','proof.request.reissue','rights.request'].includes(action)?await publisher(env):undefined
 const perform=(name:string,data:Input)=>proof(env.DB,store.actor,name,data,env.AUTH_ORIGIN,requester)
 if(action==='proof.rights.inspect')return perform('rights.inspect',input)
 if(action==='proof.story.edit'&&(input.kind==='clip'||input.kind==='quote'))return perform('proof.excerpt.edit',input)
 if(action==='proof.request.reconcile'){
  const observed=await perform('proof.request.recheck',input) as {state:string}
  if(observed.state!=='uncertain'||!input.observation)return observed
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
 const message={deliveryId:attemptId,messageKey:attemptId,from:env.MAIL_FROM,to:[packet.to],subject:packet.subject,text:packet.body}
 let report
 try{report=await sender.send(message)}
 catch{return perform('proof.request.receipt',{attemptId,requestId,key:attemptId,reference:attemptId,observation:'uncertain',evidence:'No acknowledgement from the configured sender. Verify the original attempt.'})}
 const observation=report.status==='accepted'?'sent':report.status==='rejected'||report.status==='rate_limited'?'not_sent':'uncertain'
 return perform('proof.request.receipt',{attemptId,requestId,key:attemptId,reference:report.providerMessageId??attemptId,observation,actualSender:env.MAIL_FROM,evidence:report.provider+' · '+report.status})
}
