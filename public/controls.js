import {el,button} from './forms.js'
export const box=cls=>el('div','',cls)
export function go(label,view,asset,cut,cls=''){
 const a=el('a',label,cls)
 const query=new URLSearchParams({view})
 if(asset)query.set('source',asset.id)
 if(cut)query.set('cut',cut.id)
 a.href='/app?'+query
 return a
}
export function icon(label,content,action){
 const b=button('',action,'icon')
 b.setAttribute('aria-label',label)
 b.dataset.tip=label
 b.append(content)
 return b
}
const paths={
 Cuts:'M3 5h18v14H3zM7 5v14M17 5v14M3 10h4m10 0h4M3 14h4m10 0h4',
 Sources:'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
 Stories:'M4 4h16v13H9l-5 4zm6 4 5 3-5 3z',
 Where:'M2 4h20v13H2zm10 13v4m-5 0h10',
 Briefs:'M5 2h10l4 4v16H5zm4 8h6m-6 4h6m-6 4h3',
 Agents:'M12 2l9 4v6q0 6-9 10-9-4-9-10V6zM8 12l3 3 5-6',
 Connect:'M9 2v6m6-6v6M6 8h12v3q0 6-6 6-6 0-6-6zM12 17v5',
 Camera:'M2 6h13v12H2zm13 4 7-4v12l-7-4',
 Fit:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
 Audio:'M2 9h4l6-5v16l-6-5H2zm14 0q3 3 0 6m3-9q6 6 0 12',
}
export function glyph(name){
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),p=document.createElementNS(ns,'path')
 for(const [key,v] of Object.entries({viewBox:'0 0 24 24',width:21,height:21,fill:'none',stroke:'currentColor','stroke-width':1.7,'stroke-linejoin':'round','stroke-linecap':'round','aria-hidden':true}))svg.setAttribute(key,v)
 p.setAttribute('d',paths[name]);svg.append(p)
 return svg
}
function close(wrapper){
 wrapper.firstChild.setAttribute('aria-expanded','false')
 wrapper.lastChild.hidden=true
}
export function menu(label,items,mark='⋯'){
 const wrap=box('menu'),list=box('popup')
 const trigger=icon(label,mark,()=>{
  if(!list.hidden){close(wrap);return}
  list.hidden=false
  trigger.setAttribute('aria-expanded','true')
  const bounds=trigger.getBoundingClientRect()
  list.classList.toggle('left',bounds.right<list.offsetWidth+12)
  list.classList.toggle('above',innerHeight-bounds.bottom<list.offsetHeight+12&&bounds.top>list.offsetHeight+12)
 })
 trigger.setAttribute('aria-expanded','false')
 list.append(...items)
 wrap.append(trigger,list);close(wrap)
 list.addEventListener('click',()=>{trigger.focus();close(wrap)},true)
 wrap.onkeydown=e=>{if(e.key==='Escape'){close(wrap);trigger.focus()}}
 return wrap
}
for(const event of ['click','focusin'])document.addEventListener(event,e=>{
 for(const wrap of document.querySelectorAll('.menu'))if(!wrap.contains(e.target))close(wrap)
},true)
export const count=n=>n+(n===1?' place':' places')
export function status(value){
 // A working link says nothing about the page that should show it.
 return el('span',value==='available'?'link works':value,'pill '+(['ready','available','delivered','placed','permitted'].includes(value)?'ok':['removed','recorded','unplaced'].includes(value)?'off':'blocked'))
}
