import {ask,button,call} from './forms.js'

/** The two steps that take down a copy somebody else looks after: ask them for it, then record that they did it. */
export function removalSteps(p,refresh,label){
 const context=detail=>label?{title:p.destination+' · '+p.controller,detail:detail+' '+label}:{title:p.destination,detail}
 const removed=button('Record removal',()=>ask('Record removal',[
  ['custodianReceipt','Confirmation from '+p.controller,'','textarea']
 ],'Record removal',async values=>{await call('placement.reconcile',{...values,placementId:p.id});await refresh()},context('Record this only once they confirm this copy is down. Other copies stay on record separately.')))
 const canAsk=p.status==='removal required'||p.kind==='download'&&p.status==='delivered'
 return canAsk?[button('Record request',()=>ask('Record removal request',[
  ['request','What you asked '+p.controller+', how and when','','textarea']
 ],'Record request',async values=>{await call('placement.remove',{...values,placementId:p.id});await refresh()},context('Ask '+p.controller+' first. Muslin writes to nobody about it.'))),removed]:[removed]
}
export const canRemove=p=>['removal required','removal requested'].includes(p.status)&&!p.deliveryId
