import {ask,call,channels} from './forms.js'
import {shapePicker} from './shapes.js'
import {choices} from './dates.js'

export function cutDialog({id:assetId,name},grant,refresh,brief,cut){
 const one=key=>grant[key].find(v=>v!=='*')||''
 // An edit of one version starts with its own shape.
 const picker=shapePicker(cut?[cut.format]:undefined)
 let saved
 ask(cut?'Edit as new version':'Create a channel asset',[
  ['brand','Brand',brief?.brand||one('publishers')],['product','Product',brief?.product],['colour','Brand colour',brief?.colour||'#691948','color'],
  ['hook','Headline',cut?.hook||brief?.hook],['cta','Call to action',brief?.cta],['claimEvidence','Claim source',brief?.claimEvidence,'textarea'],
  ['alt','Accessible description',cut?.alt],['shapes','Shapes','',picker.field],
  ['channel','Channel',cut?.use.channel||one('channels'),choices([...new Set([...grant.channels.filter(v=>v!=='*'),...channels])])],
  ['publisher','Publisher',one('publishers')],['purpose','Purpose',one('purposes')],['territory','Territory',one('territories')],['audience','Audience',one('audiences')]
 ],'Make pictures',async entered=>{
  // The shape boxes belong to the picker. A finished one is disabled and would look like a change of words.
  const values=Object.fromEntries(Object.entries(entered).filter(([name])=>!name.startsWith('shape-')))
  await call('rights.check',{...values,assetId}).then(result=>{if(!result.allowed)throw Error(result.reasons.join(' · '))})
  // Trying the missing shapes again with the same words keeps the same brief.
  const words=JSON.stringify(values)
  if(saved?.words!==words)saved={words,id:(await call('brief.save',values)).id}
  try{
   const made=await picker.make(format=>({...values,format,assetId,briefId:saved.id}))
   await refresh(assetId,made.length>1?undefined:made[0].id,made.length>1?'variants':'edit')
  }catch(error){
   if(error.finished)await refresh(assetId,undefined,'variants')
   throw error
  }
 },{subject:name,steps:[['Creative','brand'],['Claim and shapes','claimEvidence'],['Allowed use','channel']]})
}
