import {read, LibraryError} from './library/index.ts'
import {participantBytes,participantEvidence,type Binding} from './custody-source.ts'
import {custodyMaterial} from './custody-material.ts'
import {participantTerms} from './proof/rights.ts'
import type {Grant} from './rights/index.ts'
import {hash,type Store} from './store.ts'

export interface CustodyReference {
 requestId:string;sourceId:string;receiptId:string;choiceId:string;sha256:string
 originalSha256:string;revision:{id:string;version:number}|null;reviewReceiptId:string|null
}

export interface CustodyGrant extends Grant {
 custody:CustodyReference
}

export async function custodyGrants(store:Store,only?:string|string[]):Promise<CustodyGrant[]>{
 const db=store.db
 const query=db.prepare(`SELECT c.* FROM studio_custody_assets c
  JOIN studio_library_assets a ON a.id=c.asset_id AND a.digest=c.digest AND a.origin='customer'
  WHERE (?1 IS NULL OR c.asset_id IN (SELECT value FROM json_each(?1))) AND a.source='proof:'||c.request_id||CASE WHEN c.revision_id='' THEN '' ELSE ':'||c.revision_id||':'||c.revision_version END
   AND a.rights_ref=c.answer_id
   AND NOT EXISTS(SELECT 1 FROM proof_protected_digests p WHERE p.digest=c.digest AND p.request_id IS NOT c.request_id)
   AND NOT EXISTS(SELECT 1 FROM proof_erased_requests WHERE request_id=c.request_id)`)
 const bindings=(await query.bind(only===undefined?null:JSON.stringify([only].flat())).all<Binding>()).results
 return (await Promise.all(bindings.map(async binding=>{
  const {request_id,source_id,answer_id,digest,asset_id,medium,seal}=binding
  const evidence=await participantEvidence(store.db,request_id,source_id,answer_id)
  if(!evidence)return []
  const [original,asset]=await Promise.all([
   participantBytes(store.db,request_id,evidence,medium),
   read(store.db,asset_id).catch(error=>{
    if(error instanceof LibraryError&&['asset_not_found','asset_corrupt'].includes(error.code))return null
    throw error
   }),
  ])
  const material=await custodyMaterial(db,binding,evidence,original)
  if(!material||material.seal!==seal||material.digest!==digest||asset?.asset.digest!==digest||asset.asset.mime!==material.type)return []
  const review=material.revision&&material.review?{revision:material.revision,material:material.review}:null
  const choices=await participantTerms(db,binding,{answer:evidence.answer,recordedAt:evidence.row.recorded_at},review)
  return Promise.all(choices.map(async ({choice,restriction,confirmed,recordedAt}):Promise<CustodyGrant>=>{
   const {scope}=choice
   const granted=Math.max(recordedAt,confirmed?.created_at??0),at=new Date(granted).toISOString()
   // A restriction on record already applies, even if another machine's clock ran ahead when it was saved.
   const ended=restriction&&new Date(Math.max(granted,Math.min(restriction.at,Date.now()))).toISOString()
   const id='custody-'+await hash(new TextEncoder().encode(JSON.stringify([asset_id,seal,choice,confirmed?.id,confirmed?.fingerprint])))
   const edits=scope.edits.includes('exact_confirmation')?(confirmed?['excerpt']:[]):scope.edits
   return {
    id,assetId:asset_id,holder:evidence.answer.participant,
    evidence:answer_id+':'+choice.id,terms:choice.language,actor:evidence.answer.actor.name,recordedAt:at,
    channels:[scope.channel],publishers:[scope.publisher],purposes:[scope.purpose],audiences:[scope.audience],
    territories:[scope.territory],handoffs:scope.handoffs,edits:[...edits],
    attribution:scope.attribution,disclosure:scope.disclosure,startsAt:scope.startsAt??undefined,endsAt:scope.endsAt??undefined,
    withdrawals:ended?[{at:ended,reason:restriction.reason,channel:scope.channel}]:[],
    custody:{requestId:request_id,sourceId:source_id,receiptId:answer_id,choiceId:choice.id,sha256:digest,
     originalSha256:material.originalDigest,revision:material.revision,reviewReceiptId:confirmed?.id??null},
   }
  }))
 }))).flat()
}
