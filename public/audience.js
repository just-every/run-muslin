import {el} from './forms.js'

/** What a link of Muslin can check of whoever opens it. For anything else no link can be made. */
const kinds={
 audience:{works:/^(public|studio editors)$/i,
  help:'Public means everybody. Studio editors means people signed in to this studio. Links of Muslin work for these two only.',
  not:'Links of Muslin work only for Public, which means everybody, or Studio editors, which means people signed in to this studio. ',
  mend:' If the terms allow everybody, write Public.'},
 territory:{works:/^(worldwide|[a-z]{2})$/i,
  help:'Worldwide, or a two-letter country code such as DE. Links of Muslin work for these only.',
  not:'Links of Muslin work only for Worldwide or a two-letter country code such as DE. ',mend:''}
}

/** A text field that says, while it is filled in, whether links of Muslin can work with it. `list` takes several entries with commas. */
export function linkField(name,title,kind,{list=false,value=''}={}){
 const {works,help,not,mend}=kinds[kind],box=el('div','','advised'),label=el('label',title),input=el('input'),note=el('p','','sub')
 input.name=name
 input.required=true
 input.value=value
 note.id='about-'+name
 input.dataset.note=note.id
 input.setAttribute('aria-describedby',note.id)
 function say(){
  const wrong=(list?input.value.split(','):[input.value]).map(entry=>entry.trim()).filter(entry=>entry&&entry!=='*'&&!works.test(entry))
  input.dataset.warning=wrong.length?not+'No link can be made for '+wrong.map(entry=>'“'+entry+'”').join(', ')+'.'+mend:''
  note.textContent=input.dataset.warning||help
  note.classList.toggle('warned',!!wrong.length)
 }
 input.addEventListener('input',say)
 say()
 label.append(input)
 box.append(label,note)
 return {box,input}
}

/** To whom a use may be shown. The two audiences a link can check are a choice, anybody else is written out. */
export function audienceChoice(id,changed,value='Public'){
 const box=el('div','','advised'),label=el('label','To whom'),pick=el('select'),other=el('label','Who exactly'),who=el('input'),note=el('p','','sub')
 for(const [audience,text] of [['Public','Everybody'],['Studio editors','Only people in this studio'],['','Somebody else']])pick.add(new Option(text,audience))
 pick.name='audience-'+id
 who.name='audience-other-'+id
 who.required=true
 note.id='about-audience-'+id
 pick.value=[...pick.options].find(option=>option.value.toLowerCase()===value.trim().toLowerCase())?.value??''
 if(!pick.value)who.value=value
 label.append(pick)
 other.append(who)
 for(const input of [pick,who]){input.dataset.note=note.id;input.setAttribute('aria-describedby',note.id)}
 who.dataset.warning='No link of Muslin can be used for this, even after a yes, because Muslin cannot check who opens it.'
 function show(){
  if(pick.value)other.remove()
  else note.after(other)
  note.textContent=pick.value==='Public'?'':pick.value?'They have to be signed in here to open a link.':who.dataset.warning+' For a link that works, choose Everybody.'
  note.classList.toggle('warned',!pick.value)
 }
 pick.addEventListener('change',()=>{show();changed(pick)})
 box.append(label,note)
 show()
 return {box,value:()=>pick.value||who.value.trim()}
}
