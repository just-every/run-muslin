import {ask,button,call,el,modal} from './forms.js'
import {box} from './controls.js'
import {original} from './contributions.js'
import {lastDay,when,where} from './dates.js'

const mailed={sent:'mailed',unknown:'perhaps mailed',not_sent:'not mailed'}
const by=row=>row.askedBy||'somebody who left'
const several=(n,one,many)=>n===1?one:n+' '+many

/** Private links that somebody made who cannot open this studio any more, above every view until the owner ends them. */
export function leftOpen(place,{data,refresh}){
 const open=data.left.filter(row=>row.link?.ends)
 if(!open.length){place.replaceChildren();return}
 const card=box('card'),writing=open.filter(row=>row.link.opened).length
 card.append(el('h2',several(open.length,'A private link','private links')+' of somebody who left '+(open.length===1?'is':'are')+' still open'),
  el('p','Whoever asked these customers cannot open Muslin any more. Anybody who has such a link can answer it.'))
 for(const row of open)card.append(el('p',row.name+' · asked by '+by(row)+' · '+mailed[row.mail]+(row.link.opened?', opened':'')+' · takes an answer until '+when(row.link.until)))
 const tools=box('tools')
 tools.append(button('End '+several(open.length,'this link','links'),()=>ask('End the links of people who left',[],'End '+several(open.length,'this link','links'),async()=>{
  await call('links.left.end');await refresh()
 },{title:'This cannot be undone.',detail:'Who has not opened the page yet then reads that the question was called off and that they need not do anything.'
  +(writing?' '+several(writing,'One customer has','customers have')+' opened it and may be writing. They can still send an answer for 24 hours.':'')
  +' You can ask them again yourself in a new request.'}),'primary'))
 card.append(tools)
 place.replaceChildren(card)
}

/** What customers answered to somebody who left. The owner reads it here, and their pages stay open. */
export function leftStories(rows){
 const section=el('section')
 if(!rows.length)return section
 section.append(el('h2','Asked by people who left'),el('p','You can read these answers. To use one in something new, ask that customer yourself. Pages they answered stay open, so that they can take back what they allowed.','sub'))
 for(const row of rows){
  const item=box('tools')
  item.append(el('strong',row.name),el('span','Asked by '+by(row)+' · '+(row.answered?'answered':row.link.ends?'no answer yet':'can finish until '+when(row.link.until)),'sub'))
  if(row.answered){
   const look=button('Read the answer',()=>readLeft(row))
   look.setAttribute('aria-label','Read the answer: '+row.name)
   item.append(look)
  }
  section.append(item)
 }
 return section
}

const said=(list,language,{channel,endsAt},stands)=>
 list.append(el('p',(!stands||endsAt&&Date.parse(endsAt)<=Date.now()?'No longer allowed: ':'')+language),el('p',where(channel)+' · '+(endsAt?'Last day: '+lastDay(endsAt):'No end date'),'sub'))

/** One answer to a request of somebody who left, to read only. */
export function readLeft(row){
 const requestId=row.id
 ask('Customer story',[],'Read',async()=>{
  const status=await call('proof.request.status',{requestId}),{records,material}=await call('rights.recorded',{requestId}),list=modal.querySelector('.fields')
  list.append(el('h3',row.name+' · asked by '+by(row)))
  for(const {review_id:reviewId,outcome,created_at:at} of status.answers){
   const {response,stillAllowed}=await call('proof.response.read',{requestId,...reviewId&&{reviewId}})
   list.append(el('strong',(outcome==='declined'?'Said no':outcome==='changes_requested'?'Asked for changes to a piece':reviewId?'Confirmed a piece':'Answered')+' · '+when(at)))
   for(const words of [response.originalText,response.comment])if(words)list.append(el('p',words))
   for(const term of response.choices){
    // A use also ends by a letter or a call that somebody wrote down, not only on their page.
    said(list,term.language,term.scope,stillAllowed.includes(term.id))
   }
   if(response.original)list.append(original(requestId,response))
  }
  for(const {outcome,language,scope,period,recordedAt,authority,confirmed,shortens,replaced,refusedSince,about} of [...records,...material]){
   const yes=outcome==='granted'
   list.append(el('strong',(yes?'A yes':'A no')+' somebody wrote down'+(about?' for '+about:'')+' · '+when(recordedAt)),el('p','From '+authority.holder+'. '+authority.evidence,'sub'))
   said(list,language,{...scope,...period},!yes||!replaced&&!refusedSince)
   if(yes&&!confirmed&&!shortens)list.append(el('p','Nobody has read this yes, so it opens nothing.'))
  }
  modal.querySelector('[type=submit]').hidden=true
  return list
 })
 modal.querySelector('[type=submit]').click()
}
