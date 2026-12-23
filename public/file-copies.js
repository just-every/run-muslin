import {el,button} from './forms.js'

const most=20

/** Who gets the finished file itself: where it goes and who receives it. A download later has to name one of these pairs. */
export function fileCopies(id,changed,pairs=[]){
 const box=el('div','','copies'),title=el('strong','Who else may get the file (optional)'),note=el('p','','sub'),rows=[]
 let made=0
 title.id='copies-'+id
 box.setAttribute('role','group')
 box.setAttribute('aria-labelledby',title.id)
 const add=button('Add who gets the file',()=>changed(append().where))
 function append(pair){
  const row=el('div','','copy-pair'),[where='',...rest]=(pair??'').split('/'),place=++made
  function field(name,label,value,example){
   const wrap=el('label',label),input=el('input')
   input.name=name+'-'+id+'-'+place
   input.required=true
   input.maxLength=140
   input.placeholder=example
   input.addEventListener('input',()=>input.setCustomValidity(input.value.includes('/')?'Leave out the /.':''))
   input.value=value
   input.setCustomValidity(value.includes('/')?'Leave out the /.':'')
   wrap.append(input)
   row.append(wrap)
   return input
  }
  const entry={where:field('copy-where','Where the file goes',where,'For example: Google Ads'),who:field('copy-who','Who gets it',rest.join('/'),'For example: our ad agency')}
  const remove=button('Remove',()=>{
   const at=rows.indexOf(entry)
   rows.splice(at,1)
   row.remove()
   add.hidden=false
   changed(rows[Math.min(at,rows.length-1)]?.where)
   if(!rows.length)add.focus()
  })
  remove.setAttribute('aria-label','Remove who gets the file, '+place)
  row.append(remove)
  rows.push(entry)
  add.before(row)
  add.hidden=rows.length>=most
  return entry
 }
 box.append(title,note,add)
 for(const pair of pairs)append(pair)
 return {box,
  /** An ad cannot be a link of Muslin, so there the owner needs this part. */
  about(channel){note.textContent=(channel==='paid'?'An ad needs the file itself. You can only download it if they allow it here.':'Links of Muslin need none of this. To download the file, for example to put it somewhere yourself, you need it.')
   +' Name where the file goes and who gets it. When you download, write the same two under Destination and Recipient.'},
  value:()=>rows.map(({where,who})=>where.value.trim()+'/'+who.value.trim())}
}
