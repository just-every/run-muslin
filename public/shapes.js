import {el,button,call} from './forms.js'

export const shapes=['landscape','square','portrait']
const named=list=>list.length>1?list.slice(0,-1).join(', ')+' and '+list.at(-1):list[0]

/** One box for each shape. A finished shape stays finished, so another try makes only what is missing. */
export function shapePicker(ticked=shapes){
 const field=el('fieldset','','shapes'),made=new Map()
 const boxes=new Map(shapes.map(shape=>{
  const label=el('label',shape[0].toUpperCase()+shape.slice(1)),box=el('input')
  box.type='checkbox';box.name='shape-'+shape;box.checked=ticked.includes(shape)
  label.append(box)
  return [shape,box]
 }))
 field.append(el('legend','Shapes'),...[...boxes.values()].map(box=>box.parentElement))
 if(ticked.length<shapes.length)field.append(button('All three shapes',()=>{for(const box of boxes.values())if(!box.disabled)box.checked=true}))
 async function make(input){
  const wanted=shapes.filter(shape=>boxes.get(shape).checked&&!made.has(shape)),problems=new Set()
  if(!wanted.length&&!made.size)throw Error('Tick at least one shape.')
  for(const shape of wanted){
   try{
    made.set(shape,await call('variant.make',input(shape)))
    boxes.get(shape).disabled=true
    boxes.get(shape).after(el('small','Finished'))
   }catch(error){problems.add(error.message)}
  }
  if(!problems.size)return [...made.values()]
  const done=[...made.keys()]
  throw Object.assign(Error([...problems].join(' ')+(done.length?' '+named(done).replace(/^./,c=>c.toUpperCase())+(done.length>1?' are':' is')+' finished and stay'+(done.length>1?'':'s')+' as made. Try again for the rest.':'')),{finished:done.length>0})
 }
 return {field,make}
}
