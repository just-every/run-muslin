import {ask,button,call} from './forms.js'

/** The two steps that take down a copy somebody else looks after: ask them for it, then record that they did it. */
export function removalSteps(p,refresh){
 const removed=button('Record removal',()=>ask('Record removal',[
  ['custodianReceipt','Confirmation from '+p.controller,'','textarea']
 ],'Record evidence',async values=>{await call('placement.reconcile',{...values,placementId:p.id});await refresh()},{title:p.destination,detail:'Record this once they told you that it is down. It ends this reminder.'}))
 return p.status==='removal required'?[button('Record request',()=>ask('Record removal request',[
  ['request','What you asked '+p.controller+', how and when','','textarea']
 ],'Record request',async values=>{await call('placement.remove',{...values,placementId:p.id});await refresh()},{title:p.destination,detail:'Ask '+p.controller+' first. Muslin writes to nobody about it.'})),removed]:[removed]
}
export const canRemove=p=>['removal required','removal requested'].includes(p.status)&&!p.deliveryId
