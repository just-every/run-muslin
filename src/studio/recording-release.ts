import {publicLink} from './campaign.ts'
import type {Brief,Cut} from './cuts.ts'
import {custodyAsset} from './custody-source.ts'
import {describe,read} from './library/index.ts'
import {permissions,requireUse,useFor} from './permissions.ts'
import {escape,pageHead,pageWithPlayer} from './player-page.ts'
import {field,hash,Refusal,type Input,type Store} from './store.ts'

const films=['video/webm','video/mp4']
export async function isFilm(store:Store,assetId:string){
 return films.includes(await store.db.prepare('SELECT mime FROM studio_library_assets WHERE id=?').bind(assetId).first<string>('mime')??'')
}
const theirs='This is a customer\'s recording. Use format contribution, which carries exactly what they allowed'
/** A video has no picture format. This names the one that plays it. */
export async function notAPicture(store:Store,assetId:string){
 if(await isFilm(store,assetId))throw new Refusal(await custodyAsset(store,assetId)?theirs:'This is a video. Use format recording, which makes a page that plays it')
}
/** What a page changes about a recording: words stand beside it. The recording itself is shown whole. */
export const pageEdits=['text']

const css=`:root{color-scheme:light}body{font:1.05rem/1.55 system-ui,sans-serif;color:#211c25;background:#fff;margin:0;padding:clamp(1rem,5vw,3rem);overflow-wrap:anywhere}
main{max-width:60rem;margin:auto}h1{font-size:clamp(1.5rem,4vw,2.4rem);line-height:1.2;margin:.2rem 0 1.2rem}p{margin:0 0 1rem}
video{display:block;width:100%;max-height:65vh;background:#111;border-radius:.6rem;margin-bottom:1.2rem}
.brand{font-weight:650;margin:0}.notice{color:#5d5560;font-size:.88rem}
a{display:inline-block;padding:.7rem 1.3rem;border-radius:.55rem;font-weight:650;text-decoration:none}a:focus-visible,video:focus-visible{outline:3px solid #211c25;outline-offset:3px}`

/** Dark words on a light brand colour, white words on a dark one. */
function wordsOn(colour:string){
 const [red,green,blue]=[1,3,5].map(at=>{const part=parseInt(colour.slice(at,at+2),16)/255;return part<=.04045?part/12.92:((part+.055)/1.055)**2.4})
 return red*.2126+green*.7152+blue*.0722>.179?'#000':'#fff'
}

/** The company's own recording as a plain page with a player. Everything after this treats it like any other version. */
export async function renderRecording(store:Store,input:Input){
 const brief=await store.get<Brief>('brief',field(input,'briefId'))
 const assetId=field(input,'assetId'),facts=await describe(store.db,assetId)
 if(await custodyAsset(store,assetId))throw new Refusal(theirs)
 if(!films.includes(facts.mime))throw new Refusal('Select a WebM or MP4 video for a page with a player')
 if(facts.origin==='unverified')throw new Refusal('Nobody has said that your company made this recording, so it cannot be published')
 if(input.crop!=null||input.cardFormat!=null)throw new Refusal('A recording is shown whole. Leave out crop and cardFormat')
 const revision=crypto.randomUUID(),use=useFor({...input,audience:brief.audience},[assetId],revision,pageEdits)
 const {grantIds,disclosures}=requireUse(await permissions(store,assetId),use)
 const hook=input.hook?field(input,'hook',108):brief.hook,alt=field(input,'alt',1000)
 const href=input.href==null?'':publicLink(input,'href'),disclosure=disclosures.join(' · ')
 const {asset,bytes}=await read(store.db,assetId)
 const output=pageWithPlayer(pageHead(hook+' · '+brief.brand,css)+'<main><p class="brand">'+escape(brief.brand)+'</p><h1>'+escape(hook)+'</h1>',
  bytes,asset.mime,'playsinline aria-label="'+escape(hook)+'" aria-describedby="about" ',
  '<p id="about">'+escape(alt)+'</p>'+
  (href&&'<p><a rel="noopener noreferrer" href="'+escape(href)+'" style="background:'+brief.colour+';color:'+wordsOn(brief.colour)+'">'+escape(brief.cta)+'</a></p>')+
  (disclosure&&'<p class="notice">'+escape(disclosure)+'</p>')+'</main></html>')
 const cut:Cut={use,briefId:brief.id,format:'recording',hook,alt,cta:href&&brief.cta,...(href&&{href}),
  mime:'text/html; charset=utf-8',digest:await hash(output),origin:asset.origin,grantIds,disclosure,sourceDigest:asset.digest}
 requireUse(await permissions(store,assetId),use)
 return store.save('cut',cut,[assetId],output,revision)
}
