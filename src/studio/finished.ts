import type {Brief,Cut} from './cuts.ts'
import {decodeSource} from './creative/source.ts'
import type {Asset} from './library/index.ts'
import {read} from './library/index.ts'
import {permissions,privateStudioSource,requireUse,useFor} from './permissions.ts'
import {field,Refusal,type Input,type Store} from './store.ts'

export const companyPicture=(asset:Asset)=>asset.origin==='company'&&['image/png','image/jpeg'].includes(asset.mime)
export const needsCredit='This permission requires disclosure or attribution. Use a version that can show it.'

/** Check the same image limits as the card editor, but keep the original bytes and every grant binding. */
export async function keepFinished(store:Store,input:Input){
 const assetId=field(input,'assetId')
 await privateStudioSource(store,assetId)
 if(input.crop!=null||input.cardFormat!=null)throw new Refusal('Leave out crop and cardFormat for a finished picture')
 const brief=await store.get<Brief>('brief',field(input,'briefId'))
 const revision=crypto.randomUUID(),use=useFor({...input,audience:brief.audience},[assetId],revision,[])
 const {asset,bytes}=await read(store.db,assetId)
 if(!companyPicture(asset))throw new Refusal('Choose a PNG or JPEG the company made')
 const {width,height}=await decodeSource(bytes,asset.mime)
 const {grantIds,disclosures}=requireUse(await permissions(store,assetId),use)
 if(disclosures.length)throw new Refusal(needsCredit,403)
 const cut:Cut={use,briefId:brief.id,format:'finished',hook:input.hook?field(input,'hook',108):brief.hook,alt:field(input,'alt',1000),
  cta:'',mime:asset.mime,width,height,grantIds,disclosure:'',origin:asset.origin,sourceDigest:asset.digest,digest:asset.digest}
 return store.save('cut',cut,[assetId],bytes,revision)
}
