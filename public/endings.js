import {el} from './forms.js'
import {box} from './controls.js'
import {copy,mail} from './withdrawals.js'
import {lastDay,where} from './dates.js'

/** Uses that end by themselves soon, and ended ones an outside copy of which is still up. */
export function ending(place,ctx){
 const {data}=ctx,{says,open}=data.endings
 const cards=open.map(use=>{
  const over=use.state==='ended',grant=use.grantId&&data.grants.find(g=>g.id===use.grantId),channels=use.channel.split(', ')
  const name=use.grantId?grant?.holder||'Your company':data.requests.find(r=>r.id===use.requestId)?.name||'A customer'
  const card=box('card'+(over?' over':'')),told=mail[use.ownerMail.state]?.(use.ownerMail)
   ??(use.ownerMail.otherDay?use.ownerMail.why:data.endings.mail&&'The owner has not been written to about this.')
  card.append(el('h2',name+': permission for '+(channels.includes('*')?'any use':channels.map(where).map(text=>text[0].toLowerCase()+text.slice(1)).join(', '))+(over?' ended':' ends')+' on '+lastDay(use.endsAt)),
   el('p',over?'This use passed its last day. What stands outside Muslin has to be taken down.'
    :use.allowedForLonger?'They have allowed this for longer since. What is up now still closes after that day. To go on, make a new version. You need not ask again.'
    :'This use ends by itself after that day. To go on, '+(use.grantId?'record the new permission, unless it is there already':'ask for a new yes in a new request')+', then make a new version.'),
   ...told?[el('p',told)]:[],...use.left.map(one=>copy(one,ctx,!over)))
  if(!use.left.length)card.append(el('p','Nothing recorded here shows it.'))
  if(use.stillAllowed?.length)card.append(el('p','Also allowed: '+use.stillAllowed.map(other=>where(other.channel)+(other.but?', '+other.but:'')+' ('+(other.lastDay==='no end date'?other.lastDay:'last day '+other.lastDay)+')').join(', ')))
  return card
 })
 // That no mail is set up holds for all of them, so it stands above them once.
 place.replaceChildren(...open.length&&!data.endings.mail?[el('p',says)]:[],...cards)
}
