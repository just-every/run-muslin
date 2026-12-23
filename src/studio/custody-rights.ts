import {read, LibraryError} from './library/index.ts'
import {custodyEvidence,participantBytes,type Binding} from './custody-source.ts'
import {custodyMaterial} from './custody-material.ts'
import {noElsewhere} from './no-elsewhere.ts'
import {participantTerms,recordedTerms} from './proof/rights.ts'
import type {Scope} from './proof/terms.ts'
import type {Grant} from './rights/index.ts'
import {hash,type Store} from './store.ts'

export interface CustodyReference {
 requestId:string;sourceId:string;receiptId:string;choiceId:string;sha256:string
 originalSha256:string;revision:{id:string;version:number}|null;reviewReceiptId:string|null
}

export interface CustodyGrant extends Grant {
 custody:CustodyReference
 /** The latest the customer can have said this yes. Somebody can write a mail down, or show the finished piece, long after. */
 givenAt:string
}

export async function custodyGrants(store:Store,only?:string|string[]):Promise<CustodyGrant[]>{
 const db=store.db
 const query=db.prepare(`SELECT c.* FROM studio_custody_assets c
  JOIN studio_library_assets a ON a.id=c.asset_id AND a.digest=c.digest AND a.origin='customer'
  WHERE (?1 IS NULL OR c.asset_id IN (SELECT value FROM json_each(?1))) AND a.source='proof:'||c.request_id||CASE WHEN c.revision_id='' THEN '' ELSE ':'||c.revision_id||':'||c.revision_version END
   AND a.rights_ref=c.answer_id
   AND NOT EXISTS(SELECT 1 FROM proof_erased_digests e WHERE e.digest=c.digest)
   AND NOT EXISTS(SELECT 1 FROM proof_erased_requests WHERE request_id=c.request_id)`)
 const bindings=(await query.bind(only===undefined?null:JSON.stringify([only].flat())).all<Binding>()).results
 const elsewhere=noElsewhere(db)
 return (await Promise.all(bindings.map(async binding=>{
  const {request_id,source_id,answer_id,digest,asset_id,medium,seal}=binding
  const evidence=await custodyEvidence(store.db,request_id,source_id,answer_id)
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
  const [choices,records]=await Promise.all([
   evidence.answer?participantTerms(db,binding,evidence.answer,review):[],
   recordedTerms(db,binding,evidence.participant,review,elsewhere),
  ])
  // The ID stands on the terms as they were given. Dates that a later record shortens do not change it, so a card stays up until then.
  const issue=async(terms:{id:string;language:string;scope:Scope;signed:unknown[];exact:boolean;by:string;at:number;given:number;reviewed:string|null},
   {period,restriction}:Pick<Awaited<ReturnType<typeof recordedTerms>>[number],'period'|'restriction'>):Promise<CustodyGrant>=>{
   const {scope}=terms
   // A restriction on record already applies, even if another machine's clock ran ahead when it was saved.
   const ended=restriction&&new Date(Math.max(terms.at,Math.min(restriction.at,Date.now()))).toISOString()
   const edits=scope.edits.includes('exact_confirmation')?(terms.exact?['excerpt']:[]):scope.edits
   return {
    id:'custody-'+await hash(new TextEncoder().encode(JSON.stringify([asset_id,seal,...terms.signed]))),assetId:asset_id,holder:evidence.participant,
    evidence:answer_id+':'+terms.id,terms:terms.language,actor:terms.by,recordedAt:new Date(terms.at).toISOString(),givenAt:new Date(terms.given).toISOString(),
    channels:[scope.channel],publishers:[scope.publisher],purposes:[scope.purpose],audiences:[scope.audience],
    territories:[scope.territory],handoffs:scope.handoffs,edits:[...edits],
    attribution:scope.attribution,disclosure:scope.disclosure,startsAt:period.startsAt??undefined,endsAt:period.endsAt??undefined,
    withdrawals:ended?[{at:ended,reason:restriction.reason,channel:scope.channel}]:[],
    custody:{requestId:request_id,sourceId:source_id,receiptId:answer_id,choiceId:terms.id,sha256:digest,
     originalSha256:material.originalDigest,revision:material.revision,reviewReceiptId:terms.reviewed},
   }
  }
  return Promise.all([
   ...choices.map(term=>issue({...term.choice,signed:[term.choice,term.confirmed?.id,term.confirmed?.fingerprint],exact:!!term.confirmed,
    by:evidence.answer!.answer.actor.name,at:Math.max(term.recordedAt,term.confirmed?.created_at??0),given:term.recordedAt,reviewed:term.confirmed?.id??null},term)),
   ...records.map(({record,given,...term})=>issue({...record,signed:['recorded',record.id],exact:!!record.revision,
    // What the customer took back between the record and its confirmation came after their yes.
    by:record.actor,at:record.at,given,reviewed:null},term)),
  ])
 }))).flat()
}
