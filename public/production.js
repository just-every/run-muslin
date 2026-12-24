import {cutTitle} from './placements.js'
import {ask,call,el,modal} from './forms.js'

export function tour(cut,cuts,refresh){
 const choices=cuts.filter(c=>c.allowed&&(!c.mime||c.mime.startsWith('image/'))&&c.use.channel===cut.use.channel)
 ask('Share a walkthrough',[
  // The title goes public. The name a customer's card goes by here may not be the one they allowed.
  ['title','Title',cut.custody?'':cut.hook],['steps','Step numbers in order',String(choices.indexOf(cut)+1)],
  ['cta','Call to action',cut.cta],['href','HTTPS destination','','url'],['destination','Placement'],['controller','Custodian']
 ],'Create link',async({steps,...values})=>{
  const ids=steps.split(',').map(n=>choices[Number(n)-1]?.id)
  if(!ids.length||ids.includes(undefined))throw Error('Use the displayed step numbers, separated by commas.')
  const sequence=await call('walkthrough.edit',{...values,cuts:ids})
  const release=await call('placement.publish',{...values,sequenceId:sequence.id})
  await refresh(cut.use.assetIds[0],cut.id)
  return new URL(release.url,location.origin).href
 })
 const order=el('ol')
 for(const c of choices)order.append(el('li',cutTitle(c,choices)+' · '+c.format))
 modal.querySelector('.fields').prepend(order)
}
