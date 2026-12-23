import {ask,button,call,el} from './forms.js'

/** A removed place and one with only written words show no version of the product. */
const counts=({shows})=>shows&&!['removed','no product'].includes(shows.state)

/** How many places show the current version. One without a note is never taken for current. */
export function versionSummary(places,show,refresh){
 const open=places.filter(counts),box=el('section','','product-versions')
 if(!open.length)return box
 const count=state=>open.filter(p=>p.shows.state===state).length
 const {current}=open[0].shows,now=count('current'),old=count('out of date'),unknown=count('not noted')
 box.append(el('p',current?[now+' of '+open.length+(open.length===1?' place ':' places ')+(now===1?'shows ':'show ')+current,...old?[old+' out of date']:[],...unknown?[unknown+' without a noted version']:[]].join(' · ')
  :'Say which product version is out now, and Muslin shows which places are out of date.'))
 const row=el('div','','tools'),filters=[['All places',''],...old?[['Out of date · '+old,'out of date']]:[],...unknown?[['Version not noted · '+unknown,'not noted']]:[]]
 if(filters.length>1)for(const [label,state] of filters){
  const filter=button(label,()=>{
   for(const other of row.querySelectorAll('[aria-pressed]'))other.setAttribute('aria-pressed',String(other===filter))
   show(state)
  })
  filter.setAttribute('aria-pressed',String(!state))
  row.append(filter)
 }
 row.append(button(current?'Change current version':'Set current version',()=>ask('Current product version',[
  ['version','The version that is out now, written as you note it on your screenshots',current,'text',true]
 ],'Save',async values=>{await call('product.version',values);await refresh()})))
 box.append(row)
 return box
}

/** What one place shows, with the way to note it. */
export function placeVersion({shows,status,use,cutId,destination},refresh){
 if(!counts({shows}))return ''
 const line=el('p','','sub place-version'),only=use.assetIds.length===1
 line.dataset.state=shows.state
 line.append(el('span',shows.says.replace(/^s/,'S')))
 // A copy that has to come down needs no note, and its source can be erased already.
 if(['removal required','removal requested'].includes(status))return line
 line.append(button(shows.versions.length?'Change version':'Note version',()=>ask('Which product version does it show?',[
  ['version','Product version or build',shows.versions.length===1?shows.versions[0]:'','text',true]
 ],'Save',async values=>{await call('product.version',{...values,...only?{assetId:use.assetIds[0]}:{cutId}});await refresh()},
 {title:destination,detail:only?'The note stays with the source, so it counts for everything made from it. Leave it empty if you do not know.'
  :'This version is made from several sources. The note is for this version alone. Leave it empty if you do not know.'})))
 return line
}
