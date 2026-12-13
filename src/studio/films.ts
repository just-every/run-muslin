import type {Manifest,Timeline} from '../../scripts/render/types.ts'
import {validateMedia} from './library/format.ts'
import {read} from './library/index.ts'
import {Store,Refusal,field,hash,type Input} from './store.ts'
import {permissions,useFor,requireUse} from './permissions.ts'
import type {Brief,Cut} from './cuts.ts'

interface Edit {timeline:Timeline;briefId:string;assetIds:string[];digest:string}
const encoder=new TextEncoder()
export async function edit(store:Store,input:Input){
 const timeline=input.timeline as Timeline
 if(timeline?.version!==1||!timeline.sources||!timeline.scenes?.length||!timeline.variants?.length)throw new Refusal('Supply the editable timeline, sources and variants')
 const briefId=field(input,'briefId')
 await store.get<Brief>('brief',briefId)
 const assetIds=[...new Set(Object.values(timeline.sources).map(s=>s.revision))]
 if(!assetIds.length||assetIds.length>20)throw new Refusal('Select one to twenty exact source revisions')
 for(const id of assetIds)await read(store.db,id)
 field(input,'document',250000)
 const data=encoder.encode(String(input.document))
 if(JSON.stringify(JSON.parse(new TextDecoder().decode(data)))!==JSON.stringify(timeline))throw new Refusal('Use the exact saved timeline document')
 return store.save<Edit>('edit',{briefId,assetIds,timeline,digest:await hash(data)},assetIds)
}

export async function attachRender(store:Store,input:Input){
 const saved=await store.get<Edit>('edit',field(input,'editId'))
 const brief=await store.get<Brief>('brief',saved.briefId)
 const m=input.manifest as Manifest
 if(!m||m.operation!=='render'||m.timelineSha256!==saved.digest||m.revision!==saved.timeline.revision||m.project!==saved.timeline.project||m.placement.issues.length)throw new Refusal('Resolve layout issues and match the exact rendered edit')
 const dest=saved.timeline.variants.find(v=>v.id===m.variant)
 if(!dest||dest.destination!==m.destination.id||m.destination.channel!==saved.timeline.destinations[dest.destination].channel||m.durationMs>300000)throw new Refusal('Check the selected variant, destination and five minute limit')
 const output=m.artifacts.find(a=>a.file===input.file)
 if(!output||!['video','still'].includes(output.role))throw new Refusal('Choose a rendered still or movie')
 const mime=output.role==='video'?'video/mp4':'image/png'
 const bytes=Uint8Array.from(atob(field(input,'bytesBase64',12000000)),ch=>ch.charCodeAt(0))
 if(bytes.length>8388608||output.bytes!==bytes.length||await hash(bytes)!==output.sha256)throw new Refusal('Rendered bytes differ from the manifest or exceed 8 MiB')
 await validateMedia(mime,bytes,output.file)
 const refs:Record<string,string>={}
 const origins=new Set<string>()
 for(const [key,source] of Object.entries(saved.timeline.sources)){
  const original=await read(store.db,source.revision)
  const expected=original.asset.origin==='product'?'product-capture':original.asset.origin==='customer'?'customer-recording':original.asset.origin
  if(expected==='unverified'||expected!==source.origin||original.asset.digest!==m.sources[key]?.sha256||m.sources[key].revision!==source.revision)throw new Refusal('Verify source and origin for '+key)
  refs[source.revision]=original.asset.digest
  origins.add(original.asset.origin)
 }
 const revision=crypto.randomUUID()
 const use=useFor({...input,audience:brief.audience,channel:m.destination.channel},saved.assetIds,revision,['edit','text'])
 const {grantIds,disclosures}=requireUse(await permissions(store),use)
 if(disclosures.some(value=>!m.disclosures.includes(value)))throw new Refusal('Render required disclosures and attributions')
 const cut:Cut={use,briefId:brief.id,format:m.variant,hook:m.hook?.text??brief.hook,cta:m.cta?.text??brief.cta,alt:field(input,'alt'),
  digest:output.sha256,sourceDigest:refs[saved.assetIds[0]],sources:refs,grantIds,disclosure:m.disclosures.join(' · '),
  origin:[...origins].join(', '),mime,editId:saved.id,manifest:m}
 return store.save('cut',cut,use.assetIds,bytes,revision)
}
