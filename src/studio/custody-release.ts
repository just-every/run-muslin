import {read} from './library/index.ts'
import {type Brief,type Cut} from './cuts.ts'
import {permissions,requireUse,useFor} from './permissions.ts'
import type {CustodyReference} from './custody-rights.ts'
import {custodyAsset} from './custody-source.ts'
import {CardError,getCardLayout,type CardFormat} from './creative/index.ts'
import {encodePng} from './creative/png.ts'
import {Raster} from './creative/raster.ts'
import {drawText,planText} from './creative/typography.ts'
import {holdsPrivateLink} from './proof/data.ts'
import {withoutDetails} from './proof/media-formats.ts'
import {field,hash,Refusal,Store,type Input} from './store.ts'

const entities:Record<string,string>={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}
const escape=(value:string)=>value.replace(/[&<>"']/g,character=>entities[character])
const encoder=new TextEncoder()

function document(bytes:Uint8Array,mime:string,notice:string){
 let material
 if(mime==='text/plain'){
  material='<blockquote style="white-space:pre-wrap">'+escape(new TextDecoder().decode(bytes))+'</blockquote>'
 }else{
  const tag=mime.startsWith('video/')?'video':'audio'
  const shown=withoutDetails(bytes,mime)
  let binary=''
  for(let at=0;at<shown.length;at+=16384)binary+=String.fromCharCode(...shown.subarray(at,at+16384))
  material='<'+tag+' controls preload="metadata" src="data:'+escape(mime)+';base64,'+btoa(binary)+'"></'+tag+'>'
 }
 return encoder.encode('<!doctype html><html lang="en"><meta charset="utf-8">'+
  '<meta name="viewport" content="width=device-width, initial-scale=1">'+
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; media-src data:; style-src \'unsafe-inline\'">'+
  '<title>Customer contribution</title><style>body{font:1.1rem/1.55 system-ui;color:#391b2c;margin:0;padding:clamp(1rem,6vw,4rem);overflow-wrap:anywhere}blockquote{font-size:1.2em;margin:0}p{color:#702046;font-size:.9em}video,audio{max-width:100%}</style><main>'+material+'<p>'+escape(notice)+'</p></main></html>')
}

// The company's name only introduces the words. One the card cannot set is left out and never costs the customer's quote.
function brandLine(brand:string,width:number){
 try{return planText('brand',brand,{width,height:48,size:34,minSize:26,lines:1})}
 catch(error){if(error instanceof CardError)return null;throw error}
}
async function quoteCard(format:CardFormat,wording:string,notice:string,brief:Brief){
 const layout=getCardLayout(format)
 const frame=layout.safeArea,area=Math.floor(frame.height*0.65),above=Math.floor(frame.height*0.1)
 const quote=planText('hook',wording,{...frame,height:area,lines:14,size:120,minSize:32})
 const credit=planText('disclosure',notice,{...frame,height:Math.floor(frame.height*0.25),lines:5,size:36,minSize:24})
 const brand=brandLine(brief.brand,frame.width-32)
 const [red,green,blue]=[1,3,5].map(at=>parseInt(brief.colour.slice(at,at+2),16)),colour=[red,green,blue] as const
 const raster=new Raster(layout.width,layout.height,[249,248,244])
 raster.fill({x:0,y:0,width:24,height:layout.height},colour)
 if(brand){
  raster.rounded({x:frame.x,y:frame.y+Math.floor((brand.height-16)/2),width:16,height:16},4,colour)
  drawText(raster,brand,frame.x+32,frame.y,[62,70,81])
 }
 drawText(raster,quote,frame.x,frame.y+above+Math.floor((area-quote.height)/2),[20,26,36])
 drawText(raster,credit,frame.x,frame.y+frame.height-credit.height,[62,70,81])
 return encodePng(layout.width,layout.height,raster.rgb)
}

export async function renderParticipant(store:Store,input:Input){
 const assetId=field(input,'assetId')
 const binding=await custodyAsset(store,assetId)
 if(!binding)throw new Refusal('Select a studio source attached from participant proof',404)
 if(['editId','manifest','bytesBase64','hook','crop','timeline','proofRevision'].some(key=>input[key]!==undefined)){
  throw new Refusal('Use the exact participant contribution for this release')
 }
 const cardFormat=input.cardFormat===undefined?null:field(input,'cardFormat') as CardFormat
 const brief=cardFormat?await store.get<Brief>('brief',field(input,'briefId')):null
 if(cardFormat&&binding.medium!=='text')throw new Refusal('A quote card requires participant text')
 const revision=crypto.randomUUID()
 const edits=[binding.revision_id?'excerpt':'verbatim',...cardFormat?['technical']:[]]
 const use=useFor(input,[assetId],revision,edits)
 const grants=await permissions(store,assetId)
 const {grantIds:[grantId]}=requireUse(grants,use)
 // Pin one complete participant decision, including its accompanying disclosure.
 const {disclosures,bindings:[custody]}=requireUse(grants.filter(grant=>grant.id===grantId),use)
 const {asset,bytes}=await read(store.db,assetId)
 const disclosure=disclosures.join(' · ')
 const wording=binding.medium==='text'?new TextDecoder().decode(bytes):''
 if(holdsPrivateLink(wording))throw new Refusal('These words hold a private link with its key. Publish a quote that leaves the link out')
 const output=cardFormat&&brief?await quoteCard(cardFormat,wording,disclosure,brief):document(bytes,asset.mime,disclosure)
 const cut:Cut & {custody:CustodyReference}={
  use,briefId:brief?.id??'',format:cardFormat??'contribution',hook:'Customer contribution',
  alt:cardFormat?[wording,disclosure].filter(Boolean).join(' · '):'Customer contribution',
  cta:cardFormat?'Customer contribution':'',
  mime:cardFormat?'image/png':'text/html; charset=utf-8',digest:await hash(output),origin:'customer',grantIds:[grantId],
  disclosure,sourceDigest:binding.digest,custody,
 }
 requireUse((await permissions(store,assetId)).filter(grant=>grant.id===grantId),use)
 return store.save('cut',cut,[assetId],output,revision)
}
