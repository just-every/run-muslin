import {cutTitle} from './placements.js'
import {ask,call,button,el,modal,notice} from './forms.js'

export function record(refresh){
 let recording,stream,take,preview,release
 ask('Record a demo',[
  ['source','Environment, build and source reference'],['rightsRef','Recording permission or licence']
 ],'Keep this take',async values=>{
  if(!take||recording?.state==='recording')throw Error('Finish the take before saving.')
  const bytesBase64=await new Promise((resolve,reject)=>{
   const reader=new FileReader()
   reader.onload=()=>resolve(reader.result.split(',')[1])
   reader.onerror=()=>reject(reader.error)
   reader.readAsDataURL(take)
  })
  const a=await call('asset.ingest',{...values,name:'Screen capture.webm',mime:take.type,bytesBase64,origin:'product',capturedAt:release})
  await refresh(a.id,undefined,'edit')
 })
 const keep=modal.querySelector('[type=submit]')
 keep.hidden=true
 const title=el('p','Choose the window or tab you have permission to record. Audio stays off. Review the clip before saving.','sub')
 const stop=()=>{if(recording?.state==='recording')recording.stop();stream?.getTracks().forEach(t=>t.stop())}
 const watch=el('video')
 watch.controls=true
 watch.hidden=true
 const start=button('Choose a window',async()=>{
  if(recording?.state==='recording'){stop();return}
  try{
   if(!navigator.mediaDevices?.getDisplayMedia||!window.MediaRecorder||!MediaRecorder.isTypeSupported('video/webm;codecs=vp8'))throw Error('Use a browser with WebM and window capture support.')
   stream=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:15,width:1280},audio:false})
   if(!start.isConnected||!modal.open){stop();return}
   const track=stream.getVideoTracks()[0]
   if(track.getSettings().displaySurface==='monitor')throw Error('Select a single application window or tab.')
   const parts=[]
   let size=0
   release=new Date().toISOString()
   recording=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8',videoBitsPerSecond:1200000})
   recording.ondataavailable=e=>{parts.push(e.data);size+=e.data.size;if(size>7000000)stop()}
   recording.onstop=()=>{
    stop()
    if(!start.isConnected||!modal.open)return
    if(!size){
     title.textContent='No video recorded. Choose a window to try again.'
     start.textContent='Choose a window'
     return
    }
    take=new Blob(parts,{type:'video/webm'})
    if(preview)URL.revokeObjectURL(preview)
    preview=URL.createObjectURL(take)
    watch.src=preview;watch.hidden=false
    title.textContent='Check the take for private information. A retake replaces this unsaved clip.'
    start.textContent='Retake'
    start.classList.remove('primary')
    keep.hidden=false
   }
   track.onended=stop
   recording.start(400)
   keep.hidden=true;watch.hidden=true;take=undefined
   start.classList.add('primary')
   title.textContent='Recording the selected source. Stops before the 8 MiB upload limit.'
   start.textContent='Stop recording'
  }catch(e){stop();title.textContent=e.message}
 },'primary')
 modal.querySelector('.fields').prepend(title,start,watch)
 start.focus()
 modal.addEventListener('close',()=>{stop();if(preview)URL.revokeObjectURL(preview)},{once:true})
}
export function tour(cut,cuts,refresh){
 const choices=cuts.filter(c=>c.allowed&&(!c.mime||c.mime.startsWith('image/'))&&c.use.channel===cut.use.channel)
 ask('Share a walkthrough',[
  ['title','Title',cut.hook],['steps','Step numbers in order',String(choices.indexOf(cut)+1)],
  ['cta','Call to action',cut.cta],['href','HTTPS destination','','url'],['destination','Placement'],['controller','Custodian']
 ],'Create link',async({steps,...values})=>{
  const ids=steps.split(',').map(n=>choices[Number(n)-1]?.id)
  if(!ids.length||ids.includes(undefined))throw Error('Use the displayed step numbers, separated by commas.')
  const sequence=await call('walkthrough.edit',{...values,cuts:ids})
  const release=await call('placement.publish',{...values,sequenceId:sequence.id})
  await refresh(cut.use.assetIds[0],cut.id)
  return new URL(release.url,location.origin).href
 })
 const order=el('ol')
 for(const c of choices)order.append(el('li',cutTitle(c,choices)+' · '+c.format))
 modal.querySelector('.fields').prepend(order)
}
