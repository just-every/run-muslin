import {ask,button,call,channels,el,modal} from './forms.js'
import {box} from './controls.js'
import {choices} from './dates.js'

// The library holds no more than this in one original. At these rates two minutes stay below it.
const limit=8*1024*1024,longest=120,rates={videoBitsPerSecond:430000,audioBitsPerSecond:64000}
const megabytes=size=>Math.ceil(size/104857.6)/10+' MB'
const types=['video/webm;codecs=vp8,opus','video/webm','video/mp4']
const whose={'Our company made it':'company','I am not sure':'unverified'}
/** What to say about a customer's recording that is too large to publish. Nothing for one that fits. */
export const tooLarge=original=>original.size>limit?'Their recording is '+megabytes(original.size)+'. Muslin can publish one of up to '+megabytes(limit)+'. It stays private with their answer, and you can download it. To publish one, ask for a shorter one in a new request.':''

function asBase64(file){
 return new Promise((resolve,reject)=>{
  const reader=new FileReader()
  reader.onload=()=>resolve(reader.result.split(',')[1])
  reader.onerror=()=>reject(reader.error)
  reader.readAsDataURL(file)
 })
}

export function record(refresh){
 let recording,screen,microphone,clock,take,address,capturedAt
 ask('Record a tab or window',[
  ['whose','Whose recording is this?','',['',...Object.keys(whose)]],
  ['source','What it shows, for example the app and what happens in it'],
  ['productVersion','Product version or build it shows','','text',true],
  ['rightsRef','Who agreed to this recording, or what you still have to ask']
 ],'Keep this recording',async({whose:answer,...values})=>{
  if(!take)throw Error('Record something first.')
  const saved=await call('asset.ingest',{...values,name:'Screen recording.'+take.type.split('/')[1],mime:take.type,bytesBase64:await asBase64(take),origin:whose[answer],capturedAt})
  await refresh(saved.id,undefined,'edit')
 })
 const area=modal.querySelector('.fields'),keep=modal.querySelector('[type=submit]')
 const questions=[...area.children],intro=box('recording'),says=el('p'),state=el('p','','clock'),actions=box('tools'),watch=el('video')
 says.setAttribute('role','status')
 const sound=el('label','','tick'),agreed=el('input')
 agreed.type='checkbox'
 sound.append(agreed,'Record my voice with the microphone')
 intro.append(el('p','You choose one tab or one window next. Only what it shows is recorded, not its own sound. Do not choose your whole screen.'),sound,
  el('p','You can record up to '+longest/60+' minutes, '+megabytes(limit)+' at most. It then stops by itself.'),
  el('p','The recording stays private in this studio until you publish it. You see it before you save it.'))
 watch.controls=true
 questions[0].append(el('small','Only a recording your own company made can be published. You cannot change this answer later.'))
 area.prepend(intro,says,state,actions,watch)

 const release=()=>{
  clearInterval(clock)
  for(const track of [...screen?.getTracks()??[],...microphone?.getTracks()??[]]){track.onended=null;track.stop()}
  screen=microphone=undefined
 }
 const stop=()=>{if(recording?.state==='recording')recording.stop();release()}
 const drop=()=>{if(address)URL.revokeObjectURL(address);address=take=undefined;watch.removeAttribute('src')}
 // One step at a time: say what happens, record, then look at it and answer the questions.
 const show=(step,text,...buttons)=>{
  intro.hidden=step!=='before';state.hidden=step!=='running';watch.hidden=keep.hidden=step!=='after'
  for(const question of questions)question.hidden=step!=='after'
  says.textContent=text;actions.replaceChildren(...buttons)
  modal.scrollTop=0
  // After a recording the first button would drop it, so the keyboard starts at the player.
  ;(step==='after'?watch:buttons[0])?.focus()
 }
 const before=(text='')=>{stop();drop();show('before',text,button('Choose a tab or window',choose,'primary'))}
 function run(){
  const tracks=[...screen.getVideoTracks(),...microphone?.getAudioTracks()??[]],heard=!!microphone,parts=[]
  let size=0,why=''
  const mimeType=types.find(type=>MediaRecorder.isTypeSupported(type))
  recording=new MediaRecorder(new MediaStream(tracks),{mimeType,...rates})
  capturedAt=new Date().toISOString()
  const started=performance.now()
  const tick=()=>{
   const seconds=Math.max(0,longest-Math.floor((performance.now()-started)/1000))
   state.textContent=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')+' left · '+megabytes(size)+' of '+megabytes(limit)+' used'
   if(!seconds){why='The '+longest/60+' minutes are over.';stop()}
  }
  // What the recorder still holds comes after it stops.
  recording.ondataavailable=e=>{parts.push(e.data);size+=e.data.size;if(size>=limit-300000&&recording.state==='recording'){why='It reached '+megabytes(limit)+' and stopped.';stop()}}
  recording.onerror=()=>{why='The recording broke off.';stop()}
  recording.onstop=()=>{
   release()
   if(!modal.open||!says.isConnected)return
   if(!size||size>limit){before(size?'That recording was too large to keep. Record a shorter one.':'Nothing was recorded. Try again.');return}
   take=new Blob(parts,{type:mimeType.split(';')[0]})
   address=URL.createObjectURL(take)
   watch.src=address
   show('after',[why,'Watch it to the end. Is there anything private in it? '+(heard?'Your voice is on it.':'It has no sound.')].filter(Boolean).join(' '),
    button('Drop it and record again',()=>before()))
  }
  screen.getVideoTracks()[0].onended=stop
  if(microphone)microphone.getAudioTracks()[0].onended=()=>{why='The microphone went away, so the recording stopped.';stop()}
  recording.start(500)
  clock=setInterval(tick,500)
  tick()
  show('running',heard?'Recording. Your microphone is on.':'Recording without sound.',button('Stop recording',stop,'primary'))
 }
 async function choose(){
  actions.firstChild.disabled=true
  try{screen=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:15,width:1280},audio:false,monitorTypeSurfaces:'exclude'})}
  catch{before('You chose no tab or window, so nothing was recorded.');return}
  if(!modal.open||!says.isConnected){stop();return}
  const chosen=screen.getVideoTracks()[0],surface=chosen.getSettings().displaySurface
  if(surface==='monitor'){before('That was the whole screen. Choose a single tab or window, so that nothing private gets in.');return}
  chosen.onended=()=>before('You ended the sharing, so nothing was recorded.')
  if(surface)return voice()
  // Not every browser says what was chosen. Then only the person knows.
  show('asking','This browser does not tell Muslin what you chose. Is it a single tab or window, and not your whole screen? Nothing is being recorded yet.',
   button('It is one tab or window',voice,'primary'),button('Choose again',()=>before()))
 }
 async function voice(){
  if(agreed.checked){
   try{microphone=await navigator.mediaDevices.getUserMedia({audio:true})}
   catch(error){
    if(modal.open&&says.isConnected&&screen)show('asking',(error.name==='NotAllowedError'?'Your browser did not allow the microphone.':'No microphone could be used.')+' Nothing is being recorded yet.',
     button('Record without sound',run,'primary'),button('Stop here',()=>before('Nothing was recorded.')))
    else stop()
    return
   }
   if(!modal.open||!says.isConnected||!screen){stop();return}
  }
  run()
 }
 // Escape would throw away what is being recorded. The first one only stops.
 const pause=e=>{if(recording?.state==='recording'){e.preventDefault();stop()}}
 modal.addEventListener('cancel',pause)
 modal.addEventListener('close',()=>{modal.removeEventListener('cancel',pause);stop();drop()},{once:true})
 if(navigator.mediaDevices?.getDisplayMedia&&window.MediaRecorder&&types.some(type=>MediaRecorder.isTypeSupported(type)))before()
 else{show('asking','This browser cannot record a tab or window. Use Chrome, Edge, Firefox or Safari on a computer, or add a video with Add source.')}
}

/** A page that plays a video of the company. `cut` is an earlier page to start from. */
export function recordingDialog({id:assetId,name},grant,refresh,brief,cut){
 const one=key=>grant[key].find(v=>v!=='*')||''
 ask('Make a page for this recording',[
  ['brand','Brand',brief?.brand||one('publishers')],['product','Product',brief?.product],['colour','Brand colour',brief?.colour||'#691948','color'],
  ['hook','Title',cut?.hook],['alt','What it shows and says, also for people who cannot see or hear it',cut?.alt,'textarea'],
  ['cta','Words on a button below it',cut?.cta,'text',true],['href','Where the button leads, starting with https://',cut?.href,'url',true],
  ['claimEvidence','Where what you say here can be checked',brief?.claimEvidence,'textarea'],
  ['channel','Channel',cut?.use.channel||one('channels'),choices([...new Set([...grant.channels.filter(v=>v!=='*'),...channels])])],
  ['publisher','Publisher',one('publishers')],['purpose','Purpose',one('purposes')],['territory','Territory',one('territories')],['audience','Audience',one('audiences')]
 ],'Make the page',async({cta,href,...values})=>{
  if(!cta!==!href)throw Error('A button needs both its words and where it leads.')
  await call('rights.check',{...values,assetId}).then(result=>{if(!result.allowed)throw Error(result.reasons.join(' · '))})
  const saved=await call('brief.save',{...values,cta:cta||'Watch the recording'})
  const made=await call('variant.make',{...values,...(href&&{href}),assetId,briefId:saved.id,format:'recording'})
  await refresh(assetId,made.id,'edit')
 },{subject:name,steps:[['Page','brand'],['Button and evidence','cta'],['Allowed use','channel']]})
}
