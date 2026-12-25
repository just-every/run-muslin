import {el,button,call,modal} from './forms.js'
import {when,until,inline,edits} from './dates.js'

/** A list of facts that leaves out what nobody wrote down. */
export function facts(){
 const list=el('dl')
 return {list,fact:(name,value)=>value&&list.append(el('dt',name),el('dd',value))}
}

/** The terms of one permission that somebody wrote down, in the order a person checks them. */
export function terms(fact,{scope,outcome}){
 const granted=outcome==='granted'
 fact('Where',(granted?'Only ':'')+inline(scope.channel)+', '+scope.territory)
 fact('Shown by',scope.publisher===location.origin?scope.publisher+' (this Muslin, which serves the card to your pages)':scope.publisher)
 fact('How',scope.edits.map(edit=>edits[edit]||'only the exact version they confirmed').join(', '))
 fact('To whom and what for',scope.audience+', '+scope.purpose)
 fact('Who else may get the file',scope.handoffs?.join(', '))
 fact('Named as',scope.attribution)
 fact('Said beside it',scope.disclosure)
 fact('Until',granted?scope.endsAt?until(scope.endsAt):'They take it back':'')
}

/** A person says that they read a yes and that it is real. */
export function confirmed(requestId,recordId,then){
 const yes=button('This is their yes',async()=>{
  yes.disabled=true
  try{await call('rights.confirm_evidence',{requestId,recordId});await then(yes)}
  catch(error){yes.disabled=false;modal.querySelector('[role=alert]').textContent=error.message}
 })
 return yes
}

/** A yes or a no to a picture, a logo or another file for a story. The customer can have given it, or somebody else, such as a photographer. */
export function fileYes(record,row,refresh){
 const box=el('section'),granted=record.outcome==='granted',{holder,capacity,evidence}=record.authority,logo=record.kind==='logo',{list,fact}=facts()
 fact(logo?'The logo':'The picture or other file',record.about)
 fact(granted?'What they allowed, in their own words':'What they said',record.language)
 fact('How this is known',evidence)
 fact('Who gave it',holder+', '+capacity)
 terms(fact,record)
 box.append(el('h3',(granted?'A yes':'A no')+' to '+(logo?'a logo':'a picture or another file')+' your agent or a colleague wrote down'),el('p','Written down on '+when(record.recordedAt),'sub'),list)
 for(const at of record.withdrawnAt)box.append(el('strong',row.name+' took this use back on '+when(at)+'.'+(record.refusedSince?'':' Only a yes from after that counts.')))
 if(!granted)return box
 if(record.replaced)box.append(el('p','This yes no longer counts. Something later ended it.'))
 else if(record.refusedSince)box.append(el('p','This yes does not count. '+row.name+(record.final?' took back everything they gave for this request, and that is final for it.':' said no to this use since.')))
 else if(record.confirmed)box.append(el('p','A person confirmed this yes.','sub'))
 else if(record.shortens)box.append(el('p','This gives an earlier last day to a yes from before. It counts without you.','sub'))
 else{
  const note=el('p','This does not count yet. Look at the mail, letter or licence yourself first. If you press the button, your agent may use '+(logo?'this logo':'this file')+' as written above. Nothing goes online by itself.')
  box.append(note,confirmed(row.id,record.recordId,async yes=>{note.textContent='You confirmed this yes. Nothing is online yet.';yes.remove();await refresh()}))
 }
 return box
}
