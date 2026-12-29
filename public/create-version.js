import {ask,call,channels} from './forms.js'
import {shapePicker,shapes} from './shapes.js'
import {pictureFraming} from './picture-framing.js'
import {choices} from './dates.js'

export function cutDialog(asset,grant,refresh,brief,cut,data){
 const {id:assetId,name}=asset
 const one=key=>grant[key].find(v=>v!=='*')||''
 // An edit of one version starts with its own shape.
 const picker=shapePicker(cut?[cut.format]:undefined)
 let steps,saved
 const pictures=new Map(data.assets.filter(a=>a.mime==='image/png'||a.mime==='image/jpeg').map(a=>[a.id,a.name]))
 const briefs=new Map(data.briefs.map(b=>[b.id,b]))
 const cards=data.cuts.filter(c=>shapes.includes(c.format)&&!c.manifest&&c.use.assetIds.length===1&&
  pictures.has(c.use.assetIds[0])&&briefs.has(c.briefId))
 const framing=pictureFraming(asset,picker,cut,input=>steps?.changed(input),cards)
 const layouts=cut?[]:cards.filter(c=>c.use.assetIds[0]!==assetId)
 const from=layouts.map(c=>[[pictures.get(c.use.assetIds[0]),c.format,c.hook,'Cut '+c.id].join(' · '),c.id])
 steps=ask(cut?'Edit as new version':'Create a channel asset',[
  ...from.length?[['shape-layout','Reuse a layout from another original','',[['New layout',''],...from],true]]:[],
  ['brand','Brand',brief?.brand||one('publishers')],['product','Product',brief?.product],['colour','Brand colour',brief?.colour||'#691948','color'],
  ['hook','Headline',cut?.hook||brief?.hook,'textarea'],['cta','Call to action',cut?.cta||brief?.cta],['claimEvidence','Claim source',brief?.claimEvidence,'textarea'],
  ['alt','Accessible description',cut?.alt],['shapes','Shapes','',picker.field],['framing','Framing','',framing.field],
  ['channel','Channel',cut?.use.channel||one('channels'),choices([...new Set([...grant.channels.filter(v=>v!=='*'),...channels])])],
  ['publisher','Publisher',one('publishers')],['purpose','Purpose',one('purposes')],['territory','Territory',one('territories')],['audience','Audience',one('audiences')]
 ],'Make pictures',async entered=>{
  // The shape boxes belong to the picker. A finished one is disabled and would look like a change of words.
  const values=Object.fromEntries(Object.entries(entered).filter(([name])=>!name.startsWith('shape-')))
  const crops=framing.crops()
  await call('rights.check',{...values,assetId}).then(result=>{if(!result.allowed)throw Error(result.reasons.join(' · '))})
  // Trying the missing shapes again with the same words keeps the same brief.
  const words=JSON.stringify(values)
  if(saved?.words!==words)saved={words,id:(await call('brief.save',values)).id}
  try{
   const made=await picker.make(format=>({...values,format,assetId,briefId:saved.id,crop:crops[format]}))
   await refresh(assetId,made.length>1?undefined:made[0].id,made.length>1?'variants':'edit')
  }catch(error){
   if(error.finished){
    if(layout)layout.disabled=true
    framing.refresh()
    await refresh(assetId,undefined,'variants')
   }
   throw error
  }
 },{subject:[name,'Source '+assetId,cut&&'From cut '+cut.id].filter(Boolean).join(' · '),
  steps:[['Creative',from.length?'shape-layout':'brand'],['Claim and shapes','claimEvidence'],['Allowed use','channel']]})
 const fields=picker.field.closest('form').elements,layout=fields.namedItem('shape-layout')
 if(!layout)return
 const drafts=new Map()
 const creative=['brand','product','colour','hook','cta','claimEvidence','alt']
 let current=''
 layout.onchange=()=>{
  const words=Object.fromEntries(creative.map(key=>[key,fields.namedItem(key).value]))
  const picked=shapes.filter(shape=>fields.namedItem('shape-'+shape).checked)
  drafts.set(current,{words,picked,framing:framing.draft()})
  current=layout.value
  const draft=drafts.get(current)
  const selected=layouts.find(c=>c.id===current)
  const prior=briefs.get(selected?.briefId)
  // Only reuse creative choices. The new original needs its own evidence and description.
  const copy=draft?.words??{...prior,hook:selected.hook,cta:selected.cta||prior.cta,claimEvidence:'',alt:''}
  const chosen=draft?.picked??[selected.format]
  for(const key of creative)fields.namedItem(key).value=copy[key]??''
  for(const shape of shapes)fields.namedItem('shape-'+shape).checked=chosen.includes(shape)
  framing.load(selected,draft?.framing,layout)
 }
}
