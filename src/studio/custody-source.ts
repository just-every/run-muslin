import {CHUNK_CHARS, MAX_ASSET_BYTES} from './library/input.ts'
import {read, type Asset} from './library/index.ts'
import {validateMedia} from './library/format.ts'
import {digest, integer, key, object, unpack} from './proof/data.ts'
import type {AnswerEvidence} from './proof/answers.ts'
import {originalInfo, type Original} from './proof/media.ts'
import {privateFiles} from './proof/private-files.ts'
import {recordIssue,suppliedGaps} from './proof/rights.ts'
import type {SourceEvidence} from './proof/sources.ts'
import {carriedChoice, carriedIntake, offerOf, type Specification} from './proof/terms.ts'
import {hash, Refusal, Store, type Input} from './store.ts'
import {custodyMaterial} from './custody-material.ts'

type Medium = 'recording' | 'text'
export interface Binding {
 asset_id:string;request_id:string;source_id:string;answer_id:string;medium:Medium;digest:string;seal:string
 revision_id:string;revision_version:number
}
interface EvidenceRow {
 owner:string;specification:string;source_evidence:string;source_original:string|null
 answer_evidence:string;answer_original:string|null;fingerprint:string;recorded_at:number
 link_id:string;packet:string;packet_digest:string;issued_at:number;expires_at:number
}
const evidenceSql = `SELECT r.owner,r.specification,s.evidence AS source_evidence,s.original AS source_original,
 a.evidence AS answer_evidence,a.original AS answer_original,a.fingerprint,a.created_at AS recorded_at,
 l.id AS link_id,l.packet,l.packet_digest,l.issued_at,l.expires_at
 FROM proof_requests r JOIN proof_sources s ON s.request_id=r.id
 JOIN proof_answers a ON a.id=s.answer_id AND a.request_id=r.id AND a.review_id IS NULL AND a.outcome='returned'
 JOIN proof_links l ON l.id=a.link_id AND l.request_id=r.id AND l.review_id IS NULL
 WHERE r.id=? AND s.id=? AND a.id=?
 AND NOT EXISTS(SELECT 1 FROM proof_erased_requests WHERE request_id=r.id)`

async function participantEvidence(db:D1Database, requestId:string, sourceId:string, answerId:string){
 const row=await db.prepare(evidenceSql).bind(requestId,sourceId,answerId).first<EvidenceRow>()
 if(!row)return null
 const spec=unpack<Specification>(row.specification)
 const answer=unpack<AnswerEvidence>(row.answer_evidence)
 const source=unpack<SourceEvidence>(row.source_evidence)
 const original=row.answer_original ? unpack<Original>(row.answer_original) : null
 const packet=unpack<{to:string;body:string}>(row.packet)
 if(source.kind!=='participant'||source.sourceRef!==answerId||source.custodian!==row.owner||
    answer.actor.method!=='scoped_link_self_attestation'||answer.participant!==spec.participant.name||
    answer.actor.name.normalize('NFC')!==spec.participant.name.normalize('NFC')||source.speaker!==answer.actor.name||
    source.originalText!==answer.originalText||!answer.recordingTerms||answer.recordingTerms!==spec.recordingTerms||
    source.recordingPermission!==answer.recordingTerms||row.source_original!==row.answer_original||
    row.recorded_at<row.issued_at||row.recorded_at>=row.expires_at||
    packet.to!==spec.participant.contact||!carriedIntake(packet.body,answer.recordingTerms)||
    answer.choices.some(choice=>{const offer=offerOf(choice,spec.choices,answer.nameAs);return !offer||!carriedChoice(packet.body,offer)})||
    await digest(row.packet)!==row.packet_digest||
    await digest(JSON.stringify({outcome:'returned',evidence:answer,original:originalInfo(original)}))!==row.fingerprint)return null
 const seal=await digest(JSON.stringify([requestId,sourceId,answerId,row.owner,row.specification,row.source_evidence,
  row.answer_evidence,row.answer_original,row.fingerprint,row.link_id,row.packet_digest,row.recorded_at]))
 return {owner:row.owner,participant:answer.participant,text:answer.originalText,original,seal,answer:{answer,recordedAt:row.recorded_at}}
}

/** Words or a recording that came by mail, on paper or in a call. They have no answer on the page. */
async function suppliedEvidence(db:D1Database,requestId:string,sourceId:string){
 const row=await db.prepare(`SELECT r.owner,r.specification,s.evidence,s.original,s.actor,s.created_at FROM proof_requests r
   JOIN proof_sources s ON s.request_id=r.id AND s.answer_id IS NULL WHERE r.id=? AND s.id=?
   AND NOT EXISTS(SELECT 1 FROM proof_erased_requests WHERE request_id=r.id)`).bind(requestId,sourceId)
  .first<{owner:string;specification:string;evidence:string;original:string|null;actor:string;created_at:number}>()
 if(!row)return null
 const {participant}=unpack<Specification>(row.specification),source=unpack<SourceEvidence>(row.evidence)
 if(source.kind==='participant')return null
 const seal=await digest(JSON.stringify(['recorded',requestId,sourceId,row.owner,row.specification,row.evidence,row.original,row.actor,row.created_at]))
 return {owner:row.owner,participant:participant.name,text:source.originalText,original:row.original?unpack<Original>(row.original):null,seal,
  answer:null,gaps:suppliedGaps(source,participant.name)}
}
export type Evidence=NonNullable<Awaited<ReturnType<typeof participantEvidence|typeof suppliedEvidence>>>

/** Where there is no answer, the source stands for itself: its ID is then also the answer ID of the binding. */
export const custodyEvidence=(db:D1Database,requestId:string,sourceId:string,answerId:string):Promise<Evidence|null>=>
 answerId===sourceId?suppliedEvidence(db,requestId,sourceId):participantEvidence(db,requestId,sourceId,answerId)

export async function participantBytes(db:D1Database,requestId:string,evidence:Evidence,medium:Medium){
 if(medium==='text'){
  const bytes=new TextEncoder().encode(evidence.text)
  return bytes.length ? {bytes,type:'text/plain',name:'Contribution.txt',digest:await hash(bytes)} : null
 }
 const original=evidence.original
 if(!original)return null
 const object=await db.prepare(`SELECT 1 FROM proof_original_objects
   WHERE request_id=? AND object_key=? AND committed_at IS NOT NULL`).bind(requestId,original.objectKey).first()
 if(!object)return null
 const stored=await privateFiles(db).get(original.objectKey)
 if(!stored||stored.size!==original.size)return null
 const bytes=new Uint8Array(stored.body)
 const sha=await hash(bytes)
 return sha===original.sha256 ? {bytes,type:original.type,name:original.name,digest:sha} : null
}

export async function privateStudioSource(store:Store,id:string){
 const protectedAsset=await store.db.prepare(`SELECT 1 FROM studio_library_assets a
  WHERE a.id=? AND (a.origin='customer' OR a.source GLOB 'proof:*' OR
   EXISTS(SELECT 1 FROM proof_protected_digests WHERE digest=a.digest) OR
   EXISTS(SELECT 1 FROM studio_custody_assets WHERE asset_id=a.id))`).bind(id).first()
 if(protectedAsset)throw new Refusal('Open participant originals through the private proof record',403)
}

export async function custodyAsset(store:Store,assetId:string){
 return store.db.prepare('SELECT * FROM studio_custody_assets WHERE asset_id=?')
  .bind(assetId).first<Binding>()
}

export async function attachParticipantAsset(store:Store,input:Input):Promise<Asset>{
 const requestId=key(input.requestId,'Request ID'),sourceId=key(input.sourceId,'Source ID')
 // Without a receipt the words came another way, and a recorded yes stands in for the answer.
 const answerId=input.receiptId==null?sourceId:key(input.receiptId,'Contribution receipt')
 if(['bytesBase64','origin','digest','source','rightsRef','evidence'].some(name=>input[name]!==undefined)){
  throw new Refusal('Select the exact contribution by request, source and receipt')
 }
 const db=store.db
 const evidence=await custodyEvidence(db,requestId,sourceId,answerId)
 if(!evidence||evidence.owner!==store.actor){
  const answered=input.receiptId==null&&await db.prepare(`SELECT s.answer_id AS id FROM proof_sources s JOIN proof_requests r ON r.id=s.request_id
   WHERE s.id=? AND r.id=? AND r.owner=? AND s.answer_id IS NOT NULL`).bind(sourceId,requestId,store.actor).first()
  if(answered)throw new Refusal('These words are the customer\'s answer on their page. Send its receiptId too')
  throw new Refusal('Participant evidence is unavailable',404)
 }
 if(!evidence.answer){
  if(evidence.gaps.length)throw new Refusal('These words cannot become a card yet. '+evidence.gaps.join(' ')+' Nothing was stored. A source cannot be changed: attach it again under a new key with proof.source.attach, then record the yes for the new sourceId')
  const issue=await recordIssue(db,requestId,sourceId,evidence.participant)
  if(issue)throw new Refusal(issue+'. Nothing was stored')
 }
 const medium=input.medium??(evidence.original?'recording':'text')
 if(medium!=='recording'&&medium!=='text')throw new Refusal('Choose recording or text')
 const revision=input.proofRevision===undefined?null:object(input.proofRevision,'Proof revision')
 const selection={request_id:requestId,source_id:sourceId,medium,
  revision_id:revision?key(revision.id,'Proof revision ID'):'',
  revision_version:revision?integer(revision.version,'Proof revision version',1):0,
 } as const
 const material=await custodyMaterial(db,selection,evidence,await participantBytes(db,requestId,evidence,medium))
 if(!material)throw new Refusal('Select available original text, a quote from it, a PCM WAV excerpt, or their recording')
 if(material.bytes.length>MAX_ASSET_BYTES){
  throw new Refusal('This recording is '+(Math.ceil(material.bytes.length/104857.6)/10)+' MB. Muslin can publish one of up to 8 MB, so nothing was stored. The original stays private with their answer, and you can download it. Ask for a shorter one in a new request, or publish what they wrote')
 }
 const {bytes,name,type,digest:sha}=material
 if(medium==='recording')await validateMedia(type,bytes.slice(),name)
 const encoded=[]
 for(let offset=0;offset<bytes.length;offset+=CHUNK_CHARS/4*3){
  const chunk=bytes.subarray(offset,offset+CHUNK_CHARS/4*3)
  let binary=''
  for(let i=0;i<chunk.length;i++)binary+=String.fromCharCode(chunk[i])
  encoded.push(btoa(binary))
 }
 const id=crypto.randomUUID(),at=new Date().toISOString()
 const replay=()=>db.prepare('SELECT * FROM studio_custody_assets WHERE source_id=? AND medium=? AND revision_id=? AND revision_version=?')
  .bind(sourceId,medium,selection.revision_id,selection.revision_version).first<Binding>()
 const prior=await replay()
 if(!prior){
  try{
   await store.commit([
    db.prepare(`INSERT INTO studio_custody_assets VALUES(?,?,?,?,?,?,?,?,?)`)
     .bind(id,requestId,sourceId,answerId,medium,sha,material.seal,selection.revision_id,selection.revision_version),
    db.prepare(`INSERT INTO studio_library_assets
      (id,name,mime,origin,digest,source,rights_ref,created_at,actor,byte_length)
      VALUES(?,?,?,'customer',?,?,?,?,?,?)`)
     .bind(id,name,type,sha,'proof:'+requestId+(revision?':'+selection.revision_id+':'+selection.revision_version:''),answerId,at,store.actor,bytes.length),
    ...encoded.map((chunk,index)=>db.prepare('INSERT INTO studio_library_chunks VALUES(?,?,?)').bind(id,index,chunk)),
   ])
  }catch(error){
   if(!await replay()){
    if(await db.prepare('SELECT 1 FROM proof_protected_digests WHERE digest=? AND request_id IS NOT ?').bind(sha,requestId).first()||
       await db.prepare('SELECT 1 FROM proof_erased_requests WHERE request_id=?').bind(requestId).first()){
     throw new Refusal('Participant evidence is erased or belongs to another request',409)
    }
    const same=await db.prepare(`SELECT c.source_id AS id FROM studio_library_assets a JOIN studio_custody_assets c ON c.asset_id=a.id
     WHERE a.digest=? AND c.request_id=? AND c.revision_id=? AND c.revision_version=?`).bind(sha,requestId,selection.revision_id,selection.revision_version).first<{id:string}>()
    if(same)throw new Refusal('This request already holds exactly these words with sourceId '+same.id+'. Nothing was stored. If nobody said no since those words, record the yes for that sourceId and use the original made from it. Otherwise attach this newer mail under a new key with more of its text, so that its words are its own, and record the yes for that',409)
    throw error
   }
  }
 }
 const binding=prior??await replay()
 if(!binding||binding.seal!==material.seal||binding.digest!==sha||binding.answer_id!==answerId||
    (await custodyEvidence(db,requestId,sourceId,answerId))?.seal!==evidence.seal){
  throw new Refusal('Participant evidence changed during intake',409)
 }
 return (await read(db,binding.asset_id)).asset
}
