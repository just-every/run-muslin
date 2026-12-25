import {heldCallErasure} from '../modules/agent-door/index.ts'
import {isOwner} from './access.ts'
import {eraseCopies} from './agent/erase.ts'
import {agentAdmission} from './agent/native.ts'
import {custodyAsset} from './custody-source.ts'
import {eraseParticipant} from './custody-erasure.ts'
import {trace} from './cuts.ts'
import {addressMarker,addresses,giverAddresses,importStates,plain,saysNo,spellings} from './import-consent.ts'
import {stopAddress} from './letters/company-stops.ts'
import {forgetStops,stopIds,stopOf} from './letters/stops.ts'
import {forgetImports,importedNames,requestsByContact,requestsOfOthers} from './imported.ts'
import {erase,read} from './library/index.ts'
import type {ImportState} from './move/index.ts'
import {piecesOf} from './parts.ts'
import {field,Refusal,type Input,type Store} from './store.ts'

// Each record takes about 29 statements, and one request to D1 can run 1,000.
const MOST=25
type Target={id:string;imported:string|null}
type Person={address:string;typed:string;unchanged:D1PreparedStatement}

async function check(store:Store,id:string){
 if(await custodyAsset(store,id))throw new Refusal('Use the participant request ID to erase a proof-bound source',409)
 if((await trace(store,id)).some(p=>p.kind!=='managed'&&p.status!=='removed'))throw new Refusal('Reconcile external copies before erasing placement details',409)
}
const libraryCopy=async(store:Store,record:string)=>
 (await store.db.prepare("SELECT id FROM studio_library_assets WHERE source='import:'||?").bind(record).first<{id:string}>())?.id

/** Everything goes in one transaction, or nothing does. `person` also keeps later imports from that address out. */
export async function removeSources(store:Store,input:Input,secret:string|undefined,targets:Target[],person?:Person){
 const {db}=store,at=new Date().toISOString()
 const ids=targets.map(target=>target.id),imported=targets.flatMap(target=>target.imported??[])
 const names=new Set([...person?await Promise.all([person.address,stopAddress(person.address)??person.address].map(addressMarker)):[],...ids,...(await Promise.all(imported.map(record=>importedNames(db,record)))).flat()])
 const [first,...others]=names
 // An approved call commits only if its first statement changes exactly one row.
 const fence=db.prepare('INSERT INTO studio_erased VALUES(?,?) ON CONFLICT(asset_id) DO UPDATE SET erased_at=erased_at').bind(first,at)
 const fences=others.length?[db.prepare('INSERT OR IGNORE INTO studio_erased SELECT value,? FROM json_each(?)').bind(at,JSON.stringify(others))]:[]
 // The import keeps its own copy of the words and bytes. Erasing the original has to take that too.
 const forget=forgetImports(db,imported),digests=imported.length?await forget.digests():[],forgotten=imported.length?[forget.records,forget.files(digests)]:[]
 const letters=person?await forgetStops(db,await stopIds(person.address)):undefined
 const copies=ids.length||letters?.ids.length?await eraseCopies(store,input,secret,at,ids,false,letters):[]
 copies.push(...letters?.statements??[])
 // A call still waiting for a yes can name the person by address alone.
 if(person)copies.push(person.unchanged,...heldCallErasure(db,person.typed===person.address?[person.address]:[person.address,person.typed]))
 // Parts of the same file can still wait from a send that was cut another way.
 copies.push(db.prepare(piecesOf('SELECT digest FROM studio_library_assets WHERE id IN (SELECT value FROM json_each(?)) UNION SELECT value FROM json_each(?)')).bind(JSON.stringify(ids),JSON.stringify(digests)))
 // An export can name only the imported record, if it was made before the file arrived.
 const made=db.prepare('DELETE FROM studio_records WHERE id IN (SELECT record_id FROM studio_ingredients WHERE asset_id IN (SELECT value FROM json_each(?)))').bind(JSON.stringify([...ids,...imported]))
 const originals=ids.map(id=>db.prepare('DELETE FROM studio_library_assets WHERE id=?').bind(id))
 if(store.writeBatch)await store.writeBatch(fence,[...fences,...copies,made,...originals,...forgotten])
 else if(ids.length)await erase(db,ids[0],[...copies,fence,...fences,made],[...originals.slice(1),...forgotten])
 else await db.batch([...copies,fence])
}

const listed=(state:ImportState,named:boolean)=>{
 const {source}=state,{product,...ref}=source.source
 return {recordId:source.id,from:product,...ref,...(named&&{name:source.contributor?.name,email:source.contributor?.email,...(saysNo(state)&&{saidNo:true})})}
}

// Every record that can hold this address anywhere, at the revision it has now. The domain can be written in two ways.
const holds="FROM studio_import WHERE instr(lower(body),?)>0"
const mailbox=(email:string)=>email.slice(0,email.lastIndexOf('@')+1)
const holding=async(db:D1Database,email:string)=>JSON.stringify((await db.prepare(`SELECT id||':'||revision AS state ${holds} ORDER BY id`).bind(mailbox(email)).all<{state:string}>()).results.map(row=>row.state))

/** All imported records of one address. Without recordIds it only lists them. */
async function erasePerson(store:Store,input:Input,secret?:string){
 const {email:_email,recordIds,...extra}=input
 if(Object.keys(extra).length)throw new Refusal('Send only email and recordIds')
 const typed=field(input,'email',320).toLowerCase(),[email,...further]=addresses(typed)
 if(!email||further.length||!spellings(typed).includes(typed))throw new Refusal('Check email: one whole address')
 const seen=await holding(store.db,email)
 const states=await importStates(store),theirs=states.filter(({source,permissions})=>giverAddresses(source,permissions).includes(email))
 const sure=new Set(theirs.map(({source})=>source.id)),called=new Set(theirs.map(({source})=>plain(source.contributor?.name)).filter(Boolean))
 // Somebody can share a name, or sign for somebody else. Neither makes a record this person's.
 const possible=states.flatMap(state=>{
  if(sure.has(state.source.id))return []
  const because=called.has(plain(state.source.contributor?.name))?'The name is the same and the address is not'
   :state.permissions.some(entry=>addresses(entry.authority).includes(email))?'This address answered for it, and the record does not name it as the giver':null
  return because?[{state,because}]:[]
 })
 // A colleague can have asked the same person. Only the installation owner can erase that, so only they get the ID.
 const others=await requestsOfOthers(store,email)
 const elsewhere=!others.length?{}:await isOwner(store)?{requestsOfColleagues:others.map(({id})=>({requestId:id}))}
  :{requestsOfColleagues:others.length+' more at colleagues. Only the installation owner can erase those'}
 if(recordIds===undefined){
  // Erasing is one permission, reading what customers gave is another.
  const agent=agentAdmission(input),may=(scope:string)=>!agent||agent.scopes.includes(scope)
  const said=await stopOf(store.db,email)
  const named=may('studio:evidence:source'),requests=(await requestsByContact(store))(email)
  return {erased:false,...(said&&{saidStop:{...said,after:'An erasure keeps that they said stop, without their address.'}}),records:theirs.map(state=>listed(state,named)),possible:possible.map(({state,because})=>({...listed(state,named),because})),
   requests:may('studio:evidence:status')?requests:requests.map(({requestId})=>({requestId})),...elsewhere,...(!named&&{namesNeed:'studio:evidence:source, which a grant for the job muslin-erasure cannot hold. To see whose these records are, call asset.search with the address or the name, using a grant for muslin-studio that has it'}),
   next:'Nothing is erased yet. Check the list with the person you work for. Then send email and recordIds with every recordId under records. Add one from possible only when you know it is the same person. Each request needs its own call with requestId.'}
 }
 if(!Array.isArray(recordIds)||recordIds.some(id=>typeof id!=='string'))throw new Refusal('Check recordIds: a list of recordId values')
 const chosen=[...new Set(recordIds as string[])],may=new Set([...sure,...possible.map(({state})=>state.source.id)])
 const {results}=await store.db.prepare('SELECT asset_id AS id FROM studio_erased WHERE asset_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(chosen)).all<{id:string}>()
 const gone=new Set(results.map(row=>row.id)),strange=chosen.filter(id=>!may.has(id)&&!gone.has(id)),left=[...sure].filter(id=>!chosen.includes(id))
 if(strange.length)throw new Refusal(`Nothing was erased. These are not records of this address: ${strange.join(', ')}. Send email alone to read the list`)
 if(left.length)throw new Refusal(`Nothing was erased. The list has changed or is not complete. Missing: ${left.join(', ')}. Send email alone to read it again`)
 const records=chosen.filter(id=>may.has(id))
 if(records.length>MOST)throw new Refusal(`One call erases at most ${MOST} records. Erase some with recordId first, then send email again`)
 const targets=await Promise.all(records.map(async record=>({id:await libraryCopy(store,record)??record,imported:record})))
 for(const {id} of targets)await check(store,id)
 const unchanged=store.db.prepare(`SELECT CASE WHEN EXISTS(SELECT 1 ${holds} AND id||':'||revision NOT IN (SELECT value FROM json_each(?)))
  THEN json_extract('[]','list changed') ELSE 1 END`).bind(mailbox(email),seen)
 try{await removeSources(store,input,secret,targets,{address:email,typed,unchanged})}
 catch(error){
  if(await holding(store.db,email)===seen)throw error
  throw new Refusal('Nothing was erased. The list changed meanwhile. Send email alone to read it again',409)
 }
 const own=(await requestsByContact(store))(email).map(({requestId})=>({requestId}))
 return {erased:true,recordIds:records,...((own.length||others.length)&&{...(own.length&&{requests:own}),...elsewhere,
  next:'Only the imported records are erased. The requests to this person are still here, with their name, address and answers. Each needs its own call with requestId.'})}
}

export async function eraseEvidence(store:Store,input:Input,secret?:string){
 if(input.requestId!==undefined)return eraseParticipant(store,input,secret)
 if(input.email!==undefined||input.recordIds!==undefined)return erasePerson(store,input,secret)
 // An imported quote can have no file, so its own record names it.
 const record=input.recordId==null?null:field(input,'recordId')
 if(record&&input.assetId!=null)throw new Refusal('Send assetId or recordId, not both')
 if(record&&!await store.db.prepare('SELECT 1 FROM studio_import WHERE id=?').bind(record).first())throw new Refusal('Unknown imported record',404)
 const held=record&&await libraryCopy(store,record),id=held||record||field(input,'assetId')
 await check(store,id)
 const source=record?'import:'+record:(await read(store.db,id)).asset.source
 await removeSources(store,input,secret,[{id,imported:source.startsWith('import:')?source.slice(7):null}])
 return {erased:true}
}
