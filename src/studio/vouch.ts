import type {ImportState} from './move/apply.ts'
import {product} from './move/model.ts'
import {id,list} from './move/value.ts'
import {packEvidence} from './library/provenance.ts'
import {agentAdmission} from './agent/native.ts'
import {fromCustomer,importStates,saysNo} from './import-consent.ts'
import {field,Refusal,type Input,type Store} from './store.ts'

/** A file the company could have made: nobody else gave it, and nobody in it said no. */
export const ownFile=(state:ImportState)=>!fromCustomer(state.source)&&!saysNo(state)

/** An agent can prepare the list of files. Saying who made them is a person's own act in the studio. */
export function requirePerson(input:Input){
 if(agentAdmission(input))throw new Refusal('Only a person signed in to the studio can say which files the company made, so nothing was saved. Import this batch without origin. Then write a .json file with product, sourceSet, rightsRef and sourceIds, and ask them to add it under Import sources')
}

/** Records the statement on the library originals of these records. Their bytes, names and evidence stay as they are. */
export async function markCompany(store:Store,records:ImportState[],rightsRef:string){
 const own=new Set(records.filter(ownFile).map(({source})=>source.id))
 // Bytes that a customer or another source also gave are not the company's to vouch for.
 const others=(await importStates(store)).filter(state=>!ownFile(state)).flatMap(({source})=>source.original?.sha256??[])
 if(own.size)await store.commit([store.db.prepare(`UPDATE studio_library_assets AS a SET origin='company',rights_ref=?,evidence=?
  WHERE origin='unverified' AND source IN (SELECT 'import:'||value FROM json_each(?)) AND digest NOT IN (SELECT value FROM json_each(?))
   AND NOT EXISTS(SELECT 1 FROM studio_library_assets b WHERE b.digest=a.digest AND b.origin<>'company'
    AND NOT (b.origin='unverified' AND b.source GLOB 'import:*'))`)
  .bind(rightsRef,packEvidence(undefined,{status:'supplied',claimedOrigin:'company'}),JSON.stringify([...own]),JSON.stringify(others))])
 const {results}=await store.db.prepare(`SELECT source,origin FROM studio_library_assets WHERE source IN (SELECT 'import:'||value FROM json_each(?))`)
  .bind(JSON.stringify(records.map(({source})=>source.id))).all<{source:string;origin:string}>()
 const origins=new Map(results.map(row=>[row.source.slice(7),row.origin]))
 return new Map(records.map(({source})=>[source.id,
  !own.has(source.id)?'A customer gave this, or somebody in it said no. The company cannot vouch for it'
   :!origins.has(source.id)?'Its original is not in the library'
   :origins.get(source.id)==='company'?null:'The same bytes are here from a customer or another source']))
}

export async function vouchImport(store:Store,input:Input){
 requirePerson(input)
 const from=product(input.product,'product'),sourceSet=id(input.sourceSet,'sourceSet')
 const rightsRef=field(input,'rightsRef',2048),wanted=new Set(list(id,1000)(input.sourceIds,'sourceIds'))
 const records=(await importStates(store)).filter(({source:{source}})=>
  source.product===from&&source.sourceSet===sourceSet&&wanted.has(source.sourceId))
 const outcome=await markCompany(store,records,rightsRef),present=new Set(records.map(({source})=>source.source.sourceId))
 return {
  company:records.filter(({source})=>outcome.get(source.id)===null).map(({source})=>source.source.sourceId),
  kept:records.flatMap(({source})=>{const reason=outcome.get(source.id);return reason?[{sourceId:source.source.sourceId,reason}]:[]}),
  notFound:[...wanted].filter(sourceId=>!present.has(sourceId)),
 }
}
