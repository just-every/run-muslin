import type {Cut,Placement} from './cuts.ts'
import {describe,type Asset} from './library/index.ts'
import {field,Refusal,type Input,type Row,type Store} from './store.ts'

/** What somebody wrote down: the version one source or one cut shows, or with neither the one that is out now. Null takes it back. */
interface Note {version:string|null;assetId?:string;cutId?:string}
export interface Shows {
 versions:string[];current:string|null
 state:'current'|'out of date'|'not noted'|'no current version'|'no product'|'removed'
 says:string
}

/** A version as the company writes it. Two are the same only when they are written the same: nobody guesses which is newer. */
export function readVersion(input:Input,key:string):string|null{
 const value=input[key]
 if(value==null||typeof value==='string'&&!value.trim())return null
 if(typeof value!=='string'||value.trim().length>200||/[\x00-\x1f\x7f]/.test(value.trim()))throw new Refusal('Check '+key+'. Use one line of up to 200 characters, such as 4.2')
 return value.trim()
}

export async function noteVersion(store:Store,input:Input){
 const version=readVersion(input,'version'),{assetId,cutId}=input
 if(assetId!=null&&cutId!=null)throw new Refusal('Note the version of one source or one cut')
 if(cutId!=null){
  const cut=await store.get<Cut>('cut',field(input,'cutId'))
  return store.save<Note>('product-version',{version,cutId:cut.id},cut.use.assetIds)
 }
 if(assetId!=null){
  const asset=await describe(store.db,field(input,'assetId'))
  return store.save<Note>('product-version',{version,assetId:asset.id},[asset.id])
 }
 return store.save<Note>('product-version',{version})
}

/** The version each source shows: the newest note on it, otherwise the build that was kept with the capture. */
async function sources(store:Store,notes:Row<Note>[]){
 // One line before the facts says how they are kept. Older rows have only the facts.
 const {results}=await store.db.prepare(`WITH kept AS (SELECT id,mime,CASE WHEN evidence LIKE 'muslin-source-v1%' THEN substr(evidence,instr(evidence,char(10))+1) ELSE evidence END AS facts
   FROM studio_library_assets)
  SELECT id,mime,CASE WHEN json_valid(facts) THEN COALESCE(json_extract(facts,'$.supplied.environment.build'),json_extract(facts,'$.environment.build')) END AS build
  FROM kept`).all<{id:string;mime:string;build:unknown}>()
 return new Map(results.map(({id,mime,build})=>{
  const note=notes.find(note=>note.assetId===id)
  return [id,{mime,version:note?note.version:typeof build==='string'&&build.trim()?build.trim():null}]
 }))
}

const joined=(versions:string[])=>versions.length>1?versions.slice(0,-1).join(', ')+' and '+versions.at(-1):versions[0]
function shows(versions:string[],complete:boolean,current:string|null,removed:boolean):Shows{
 const seen=joined(versions)
 // One old part makes the place out of date, whatever the other parts show.
 const [state,says]=removed?['removed','Removed'] as const
  :current&&versions.some(version=>version!==current)?['out of date','shows '+seen+', current is '+current] as const
  :!versions.length?['not noted','Version not noted'] as const
  :!complete?['not noted','shows '+seen+', and the version of another part is not noted'] as const
  :current?['current','shows '+seen+', the current version'] as const
  :['no current version','shows '+seen] as const
 return {versions,current,state,says}
}

/** Answers for each placement which product version it shows. A note on the cut counts before what its sources show. */
export async function shownVersions(store:Store){
 const notes=await store.all<Note>('product-version')
 const [latest,known]=await Promise.all([
  store.db.prepare(`SELECT COALESCE(json_extract(body,'$.currentVersion'),json_extract(body,'$.version')) AS version FROM studio_records
   WHERE kind='product-version' AND json_extract(body,'$.assetId') IS NULL AND json_extract(body,'$.cutId') IS NULL
    OR kind='brief' AND json_extract(body,'$.currentVersion') IS NOT NULL ORDER BY created_at DESC,rowid DESC LIMIT 1`).first<{version:string|null}>(),
  sources(store,notes),
 ])
 return (p:Pick<Placement,'cutId'|'use'>&{status:string}):Shows=>{
  const own=notes.find(note=>note.cutId===p.cutId)?.version
  const seen=p.use.assetIds.filter(id=>!known.get(id)?.mime.startsWith('text/')),pictures=seen.filter(id=>!known.get(id)?.mime.startsWith('audio/'))
  const current=latest?.version??null,removed=p.status==='removed'
  // Written words, such as a customer's quote on a card, show no product. Nobody has to note a version for them.
  if(!own&&!seen.length&&!removed)return {versions:[],current,state:'no product',says:'Shows no product'}
  // Sound beside a picture says nothing about the version. Alone it stays unknown until somebody notes it.
  const parts=own?[own]:(pictures.length?pictures:seen).map(id=>known.get(id)?.version??null)
  return shows([...new Set(parts.filter(part=>part!==null))],parts.length>0&&!parts.includes(null),current,removed)
 }
}

/** A new original keeps the version it shows with its other facts. One that is already here gets a note, if it says something else. */
export async function withVersion(store:Store,input:Input,sha:()=>Promise<string>,save:(input:Input)=>Promise<Asset>){
 const {productVersion:_,...rest}=input,version=readVersion(input,'productVersion')
 const given=(input.evidence??{}) as Input&{environment?:Input}
 const digest=version&&typeof input.source==='string'&&typeof given==='object'?await sha().catch(()=>null):null
 // A file or a fact that cannot be read is refused in the library's own words.
 if(!version||!digest)return save(rest)
 const held=await store.db.prepare('SELECT id FROM studio_library_assets WHERE source=? AND digest=?').bind(input.source,digest).first<{id:string}>()
 const dated=(build:unknown)=>({...rest,evidence:{...given,environment:{...given.environment,build}}})
 // A build in the evidence stays as it was sent. The version is then noted beside it.
 if(!held&&!given.environment?.build)return save(dated(version))
 // Evidence sent again lacks the version that was kept inside it the first time.
 const kept=!held||input.evidence==null||given.environment?.build?null:((await describe(store.db,held.id)).evidence?.environment as Input|undefined)?.build
 const asset=await save(kept?dated(kept):rest)
 if((await sources(store,await store.all<Note>('product-version'))).get(asset.id)?.version!==version)await noteVersion(store,{version,assetId:asset.id})
 return asset
}
