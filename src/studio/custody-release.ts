import {read} from './library/index.ts'
import {type Brief,type Cut} from './cuts.ts'
import {permissions,requireUse,useFor} from './permissions.ts'
import type {CustodyGrant,CustodyReference} from './custody-rights.ts'
import {custodyAsset} from './custody-source.ts'
import type {CardFormat} from './creative/index.ts'
import {renderQuote} from './creative/quote.ts'
import {holdsPrivateLink} from './proof/data.ts'
import {escape,pageHead,pageWithPlayer} from './player-page.ts'
import type {Grant} from './rights/index.ts'
import {field,hash,Refusal,Store,type Input} from './store.ts'

function document(bytes:Uint8Array,mime:string,notice:string){
 const before=pageHead('Customer contribution','body{font:1.1rem/1.55 system-ui;color:#391b2c;margin:0;padding:clamp(1rem,6vw,4rem);overflow-wrap:anywhere}blockquote{font-size:1.2em;margin:0}p{color:#702046;font-size:.9em}video,audio{max-width:100%}')+'<main>'
 const after='<p>'+escape(notice)+'</p></main></html>'
 return mime==='text/plain'
  ?new TextEncoder().encode(before+'<blockquote style="white-space:pre-wrap">'+escape(new TextDecoder().decode(bytes))+'</blockquote>'+after)
  :pageWithPlayer(before,bytes,mime,'',after)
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
 const {grantIds}=requireUse(grants,use),able=grants.filter(grant=>grantIds.includes(grant.id))
 // Several yeses to one use can differ in the name, in what stands beside it and in who gets the file. The screen names the one it shows.
 const says=({attribution='',disclosure='',handoffs=[]}:{attribution?:unknown;disclosure?:unknown;handoffs?:unknown})=>JSON.stringify([attribution,disclosure,handoffs])
 const shown=able.find(grant=>says(grant)===says(input))??able[0]!,end=(grant:Grant|CustodyGrant)=>Date.parse(grant.endsAt??'')||Infinity
 // Of those that say the same, the one that runs longest, so that the version does not close with an earlier one.
 const {id:grantId}=able.filter(grant=>says(grant)===says(shown)).reduce((best,grant)=>end(grant)>end(best)?grant:best)
 // Pin one complete participant decision, including its accompanying disclosure.
 const {disclosures,bindings:[custody]}=requireUse(grants.filter(grant=>grant.id===grantId),use)
 const {asset,bytes}=await read(store.db,assetId)
 const disclosure=disclosures.join(' · ')
 const wording=binding.medium==='text'?new TextDecoder().decode(bytes):''
 if(holdsPrivateLink(wording))throw new Refusal('These words hold a private link with its key. Publish a quote that leaves the link out')
 const {attribution='',disclosure:beside=''}=grants.find(grant=>grant.id===grantId)!
 const output=cardFormat&&brief?await renderQuote(cardFormat,wording,attribution,beside,brief):document(bytes,asset.mime,disclosure)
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
