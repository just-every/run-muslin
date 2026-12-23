import {el} from './forms.js'
import {box,glyph,icon} from './controls.js'
export const url=(asset,cut)=>'/api/studio/'+(cut?'preview/':'source/')+encodeURIComponent((cut||asset).id)
// Studio serves authenticated files as complete responses. Blob URLs give
// the media element byte-range seeking without another copy on the server.
let playing
export function resetPlayer(){
 if(!playing)return
 playing.pause()
 if(playing.src)URL.revokeObjectURL(playing.src)
 playing=null
}
async function loadClip(media,path,message){
 playing=media
 try{
  const response=await fetch(path)
  if(!response.ok)throw Error()
  const file=await response.blob()
  if(playing===media)media.src=URL.createObjectURL(file)
 }catch{message('Preview unavailable')}
}
export function preview(asset,cut,compact=false){
 const stage=box('stage')
 const message=text=>stage.replaceChildren(el('span',text))
 if(cut&&!cut.allowed)message('This use is restricted.')
 else if(!cut&&asset.source.startsWith('proof:'))message('Inspect the original in Customer stories.')
 else {
  const mime=cut?cut.mime||'image/png':asset.mime
  const kind=mime.split('/')[0]
  if(kind==='text'&&cut&&!compact){
   const frame=el('iframe')
   const recorded=cut.format==='recording'
   frame.title=recorded?cut.hook:'Participant contribution';frame.className=recorded?'page':'';frame.setAttribute('sandbox','');frame.src=url(asset,cut)
   stage.append(frame)
  }else if(['video','audio','image'].includes(kind)){
   const media=el(kind==='image'?'img':kind)
   media.alt=cut?.alt||asset.name
   media.preload=compact?'metadata':'auto'
   media.playsInline=true
   media.onerror=()=>message('Preview unavailable')
   stage.append(media)
   if(!compact&&kind!=='image'){
    transport(stage,media,asset,cut)
    loadClip(media,url(asset,cut),message)
   }else media.src=url(asset,cut)
  }else message(cut?.hook||asset.name)
 }
 return stage
}
const clock=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0')
function transport(stage,media,asset,cut){
 const player=box('player'),tools=box('tools'),timeline=box('timeline'),tracks=box('tracks')
 const read=el('output'),range=el('input'),pin=el('i','','pin')
 range.type='range';range.min=0;range.step='any';range.value=0
 range.setAttribute('aria-label','Playhead')
 const play=icon('Play clip','▶',async()=>{
  if(!media.paused)return media.pause()
  try{await media.play()}catch{read.textContent='Playback unavailable'}
 })
 function sync(){
  const total=media.duration,t=media.currentTime
  play.disabled=media.readyState<1
  play.textContent=media.paused?'▶':'Ⅱ'
  play.dataset.tip=media.paused?'Play clip':'Pause clip'
  play.setAttribute('aria-label',play.dataset.tip)
  read.textContent=clock(t)
  if(!(Number.isFinite(total)&&total>0)){timeline.hidden=true;return}
  timeline.hidden=false
  read.textContent+=' / '+clock(total)
  range.max=total;range.value=t;range.setAttribute('aria-valuetext',clock(t))
  pin.style.left=100*t/total+'%'
 }
 // A MediaRecorder WebM can lack a duration header. Read its last
 // timestamp from the local file before exposing a seekable track.
 media.addEventListener('loadedmetadata',()=>{
  if(media.duration!==Infinity)return
  media.addEventListener('seeked',()=>{media.currentTime=0},{once:true})
  media.currentTime=Number.MAX_SAFE_INTEGER
 },{once:true})
 range.oninput=()=>{media.currentTime=Number(range.value);sync()}
 for(const event of ['loadedmetadata','timeupdate','durationchange','play','pause','seeked','ended'])media.addEventListener(event,sync)
 const sound=icon('Mute clip',glyph('Audio'),()=>{
  media.muted=!media.muted;sound.setAttribute('aria-pressed',String(media.muted))
  sound.dataset.tip=media.muted?'Unmute clip':'Mute clip';sound.setAttribute('aria-label',sound.dataset.tip)
 })
 tools.append(play,read,sound)
 if(document.fullscreenEnabled)tools.append(icon('Toggle fullscreen',glyph('Fit'),()=>document.fullscreenElement?document.exitFullscreen():stage.requestFullscreen()))
 const manifest=cut?.manifest
 const uses=manifest?.uses.filter(u=>u.role!=='font')||[]
 const labels=box('trackNames')
 function track(name,start,end){
  const label=el('span',name)
  label.title=name
  labels.append(label)
  const lane=box('lane'),clip=box('clip')
  clip.style.marginLeft=start+'%';clip.style.width=(end-start)+'%'
  lane.append(clip);tracks.append(lane)
 }
 if(uses.length)for(const u of uses)track(u.role==='shot'?u.source:u.role+' · '+u.source,100*u.timeline.startMs/manifest.durationMs,100*u.timeline.endMs/manifest.durationMs)
 else track(cut?.hook||asset.name,0,100)
 tracks.prepend(range,pin)
 timeline.append(labels,tracks);player.append(tools,timeline);stage.append(player);sync()
}
