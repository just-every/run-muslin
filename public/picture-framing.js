import {button,el} from './forms.js'
import {url} from './player.js'
import {shapes} from './shapes.js'

const sizes={landscape:'1920 × 1080',square:'1080 × 1080',portrait:'1080 × 1920'}

export function pictureSummary({format,width,height,crop}){
 const size=width&&height?width+' × '+height:sizes[format]
 if(!crop)return size+' · Whole picture'
 const percent=value=>Number((value*100).toFixed(2))+'%'
 return size+' · Crop from '+percent(crop.x)+' left, '+percent(crop.y)+' top · '+percent(crop.width)+' wide, '+percent(crop.height)+' high'
}

// The card renderer keeps whole pixels touching the upright, normalized selection.
function edges(start,length,size){
 const snap=n=>Math.abs(n-Math.round(n))<1e-8?Math.round(n):n
 const first=Math.min(size-1,Math.floor(snap(start*size)))
 const end=Math.max(first+1,Math.min(size,Math.ceil(snap((start+length)*size))))
 return [first,end-first]
}

// One review shares a brief. Don't borrow a crop from a different message or guess between revisions.
function relatedFrames(version,cards){
 const saved=new Map()
 if(!version)return saved
 saved.set(version.format,version)
 for(const c of cards){
  if(c.format===version.format||c.briefId!==version.briefId||c.use.assetIds[0]!==version.use.assetIds[0]||
   c.sourceDigest!==version.sourceDigest||c.use.channel!==version.use.channel||c.hook!==version.hook||c.cta!==version.cta)continue
  saved.set(c.format,saved.has(c.format)?null:c)
 }
 return saved
}

export function pictureFraming(asset,picker,cut,changed,cards=[]){
 const image=new Image(),field=el('section','','picture-framing'),grid=el('div')
 const note=el('p','Loading the original…'),reuse=el('p','','sub'),frames=new Map()
 field.dataset.step='1'
 note.id='picture-size'
 field.append(el('h3','Frame each picture'),note,reuse,grid)
 let width,height
 for(const shape of shapes){
  const check=picker.field.querySelector('[name=shape-'+shape+']')
  const item=el('div'),canvas=el('canvas'),label=el('label',sizes[shape]+' crop'),input=el('input')
  const tools=el('div','','tools'),hint=el('small','','sub')
  let original,crop,anchor,entry='',issue=''
  const reset=button('Whole picture',()=>set(undefined))
  const restore=button('Restore crop',()=>set(original))
  tools.append(reset,restore)
  input.name='shape-crop-'+shape
  input.dataset.note=note.id
  input.setAttribute('aria-describedby',note.id)
  label.append(input)
  item.append(el('strong',shape[0].toUpperCase()+shape.slice(1)),canvas,label,tools,hint)

  function pixels(){
   if(!crop)return [0,0,width,height]
   const [x,w]=edges(crop.x,crop.width,width),[y,h]=edges(crop.y,crop.height,height)
   return [x,y,w,h]
  }
  function paint(){
   if(!width)return
   const ctx=canvas.getContext('2d')
   ctx.clearRect(0,0,canvas.width,canvas.height)
   ctx.drawImage(image,0,0,canvas.width,canvas.height)
   if(!crop||issue)return
   const [x,y,w,h]=pixels().map((value,i)=>value*(i%2?canvas.height/height:canvas.width/width))
   ctx.fillStyle='rgba(0,0,0,.65)'
   ctx.beginPath()
   ctx.rect(0,0,canvas.width,canvas.height)
   ctx.rect(x,y,w,h)
   ctx.fill('evenodd')
   ctx.strokeStyle='white'
   ctx.lineWidth=3
   ctx.strokeRect(x,y,w,h)
  }
  function show(){
   canvas.hidden=tools.hidden=!width
   input.disabled=!width
   input.dataset.empty=crop?'Saved crop':'Whole picture'
   input.placeholder=input.dataset.empty
   input.value=entry
   input.setCustomValidity(issue)
   restore.hidden=!original
   paint()
  }
  function set(value,draft){
   crop=value
   issue=draft?.issue||''
   entry=issue?draft.entry:crop&&width?pixels().join(', '):''
   show()
   if(input.hasAttribute('aria-invalid'))input.dispatchEvent(new Event('input',{bubbles:true}))
  }
  input.oninput=()=>{
   if(input.value===entry)return
   entry=input.value
   const value=entry.trim()
   if(!value)return set(undefined)
   const parts=value.split(/\s*,\s*|\s+/)
   const [x,y,w,h]=parts.map(Number)
   const valid=parts.length===4&&parts.every(n=>/^\d+$/.test(n))&&w>0&&h>0&&x+w<=width&&y+h<=height
   issue=valid?'':'Enter left, top, width and height in whole pixels inside '+width+' × '+height+'.'
   input.setCustomValidity(issue)
   if(valid)crop={x:x/width,y:y/height,width:w/width,height:h/height}
   paint()
  }
  function point(event){
   const bounds=canvas.getBoundingClientRect()
   const edge=(at,size)=>Math.max(0,Math.min(size,Math.round(at*size)))
   return [edge((event.clientX-bounds.left)/bounds.width,width),edge((event.clientY-bounds.top)/bounds.height,height)]
  }
  canvas.onpointerdown=event=>{
   if(event.button!==0||!event.isPrimary)return
   canvas.setPointerCapture(event.pointerId)
   anchor={point:point(event),crop,entry,issue}
  }
  canvas.onpointermove=canvas.onpointerup=event=>{
   if(!anchor||!canvas.hasPointerCapture(event.pointerId))return
   const [x,y]=point(event),[a,b]=anchor.point
   if(x!==a&&y!==b)set({x:Math.min(x,a)/width,y:Math.min(y,b)/height,width:Math.abs(x-a)/width,height:Math.abs(y-b)/height})
   else set(anchor.crop,anchor)
   if(event.type==='pointerup')anchor=null
  }
  canvas.onpointercancel=()=>{if(anchor)set(anchor.crop,anchor);anchor=null}
  function load(saved,draft){
   original=saved?.crop
   hint.textContent=saved===null?'Several versions match. Check this crop or open a specific cut.':
    original?'Saved crop from cut '+saved.id:''
   hint.hidden=!hint.textContent
   set(draft?draft.crop:original,draft)
  }
  frames.set(shape,{item,check,canvas,load,get:()=>crop,draft:()=>({crop,entry,issue}),ready:()=>set(crop)})
 }
 function refresh(focus){
  // Only mounted inputs belong to Review. Keep the others in memory for re-selection.
  const active=[...frames.values()].filter(({check})=>check.checked&&!check.disabled)
  grid.replaceChildren(...active.map(frame=>frame.item))
  field.classList.toggle('no-pictures',!active.length)
  changed?.(focus)
 }
 function load(version,draft,focus){
  reuse.hidden=!version||version===cut
  if(!reuse.hidden)reuse.textContent='From cut '+version.id+'. Check the framing on this original before making a new version.'
  const saved=relatedFrames(version,cards)
  for(const [shape,frame] of frames)frame.load(saved.get(shape),draft?.[shape])
  refresh(focus)
 }
 picker.field.addEventListener('change',event=>refresh(event.target))
 picker.field.addEventListener('click',event=>{
  if(event.target.tagName==='BUTTON')refresh(picker.field.querySelector('input:enabled'))
 })
 image.onload=()=>{
  width=image.naturalWidth;height=image.naturalHeight
  note.textContent='Original '+width+' × '+height+' px. Drag to keep part of a picture or enter left, top, width and height in pixels. The card fits the whole selection.'
  const scale=Math.min(720/width,420/height)
  for(const {canvas} of frames.values()){
   canvas.width=Math.max(1,Math.round(width*scale))
   canvas.height=Math.max(1,Math.round(height*scale))
  }
  for(const frame of frames.values())frame.ready()
 }
 image.onerror=()=>{note.textContent='Original unavailable. You can still keep the saved framing.'}
 image.src=url(asset)
 load(cut)
 const collect=read=>Object.fromEntries(shapes.map(shape=>[shape,read(frames.get(shape))]))
 return {field,refresh,load,crops:()=>collect(frame=>frame.get()),draft:()=>collect(frame=>frame.draft())}
}
