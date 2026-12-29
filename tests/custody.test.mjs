import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtemp,readdir,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import test from 'node:test'
import {placeForUse,run} from '../src/studio/actions.ts'
import {admit} from '../src/studio/admission.ts'
import {studioTools} from '../src/studio/agent/tools.ts'
import {outsideRecords} from '../src/studio/agent/outside-records.ts'
import {approvalSummary} from '../src/studio/agent/shown.ts'
import {newHere} from '../src/studio/stops.ts'
import {addressMarker,importedNo,saysNo} from '../src/studio/import-consent.ts'
import {lastSaidNo} from '../src/studio/imported.ts'
import {transfer} from '../src/studio/transfer.ts'
import {exportArchive} from '../src/studio/move/archive.ts'
import {current,share} from '../src/studio/cuts.ts'
import {observed} from '../src/studio/delivery/state.ts'
import {customerPlaces} from '../src/studio/places.ts'
import {privateStudioSource} from '../src/studio/permissions.ts'
import {proof,participant,bindProofMedia} from '../src/studio/proof/index.ts'
import {confirmRecord} from '../src/studio/proof/rights.ts'
import {withoutDetails} from '../src/studio/proof/media-formats.ts'
import {privateFiles} from '../src/studio/proof/private-files.ts'
import {Store} from '../src/studio/store.ts'

const origin='https://muslin.example.test'
const owner='synthetic-owner'
const admin='synthetic-admin'
const name='Synthetic participant'
const site={
 publisher:'Synthetic Publisher',purpose:'Customer story',channel:'website',territory:'US',audience:'Public',handoffs:['files/Synthetic recipient'],
 attribution:'Synthetic attribution',disclosure:'The participant received a fixed honorarium.',
 edits:['verbatim','technical','excerpt'],
}
const sha=data=>createHash('sha256').update(data).digest('hex')

function d1(sqlite){
 const result=(results,changes=0)=>({results,success:true,meta:{changes}})
 function prepare(sql,args=[]){
  return {
   bind:(...params)=>prepare(sql,params.map(v=>v instanceof ArrayBuffer?new Uint8Array(v):v)),
   async first(){return sqlite.prepare(sql).get(...args)??null},
   async all(){return result(sqlite.prepare(sql).all(...args))},
   async raw(){
    const stmt=sqlite.prepare(sql)
    stmt.setReturnArrays(true)
    return stmt.all(...args)
   },
   execute(){
    const rows=sqlite.prepare(sql).all(...args)
    return result(rows,sqlite.prepare('SELECT changes() AS n').get().n)
   },
   async run(){return this.execute()},
  }
 }
 return {
  prepare,withSession(){return this},
  async batch(statements){
   sqlite.exec('BEGIN IMMEDIATE')
   try{
    const results=statements.map(stmt=>stmt.execute())
    sqlite.exec('COMMIT')
    return results
   }catch(error){
    sqlite.exec('ROLLBACK')
    throw error
   }
  },
 }
}

async function fixture(t){
 const sqlite=new DatabaseSync(':memory:',{enableForeignKeyConstraints:true})
 t.after(()=>sqlite.close())
 const migrations=new URL('../migrations/core/',import.meta.url)
 for(const migration of (await readdir(migrations)).filter(file=>file.endsWith('.sql')).sort()){
  sqlite.exec(await readFile(new URL(migration,migrations),'utf8'))
 }
 sqlite.exec(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
  VALUES ('${owner}','owner@example.test','Synthetic owner','owner','active',1),
         ('${admin}','admin@example.test','Synthetic admin','admin','active',2)`)
 return fixtureOn(sqlite)
}

function fixtureOn(sqlite){
 const db=d1(sqlite),store=new Store(db,owner)
 bindProofMedia(db,privateFiles(db))
 return {sqlite,db,store,operate:(action,input)=>proof(db,owner,action,input,origin),
  studio:(action,input)=>run(store,action,input,crypto.randomUUID())}
}

function wav(sample=1,duration=1000){
 const size=duration*32,bytes=Buffer.alloc(44+size,sample)
 bytes.write('RIFF',0)
 bytes.writeUInt32LE(bytes.length-8,4)
 bytes.write('WAVEfmt ',8)
 bytes.writeUInt32LE(16,16)
 bytes.writeUInt16LE(1,20)
 bytes.writeUInt16LE(1,22)
 bytes.writeUInt32LE(16000,24)
 bytes.writeUInt32LE(32000,28)
 bytes.writeUInt16LE(2,32)
 bytes.writeUInt16LE(16,34)
 bytes.write('data',36)
 bytes.writeUInt32LE(size,40)
 return bytes
}

function preparedClip(excerpt,number){
 const {startMs,endMs,mediaSha256}=excerpt.material
 const bytes=wav(number,endMs-startMs)
 return {revisionId:excerpt.id,version:excerpt.version,sourceSha256:mediaSha256,startMs,endMs,durationMs:endMs-startMs,
  type:'audio/wav',sha256:sha(bytes),bytesBase64:bytes.toString('base64')}
}

async function submit(f,url,path,body,bytes){
 const endpoint=new URL(url),headers={Authorization:'Bearer '+endpoint.hash.slice(1),Origin:origin}
 endpoint.hash=''
 endpoint.pathname+='/'+path
 let payload
 if(bytes){
  payload=new FormData()
  payload.set('payload',JSON.stringify(body))
  payload.set('original',new File([bytes],'Synthetic.wav',{type:'audio/wav'}))
 }else{
  payload=JSON.stringify(body)
  headers['Content-Type']='application/json'
 }
 return participant(new Request(endpoint,{method:'POST',headers,body:payload}),f.db,origin,async()=>'Sample Company')
}

async function prepare(f,key,scope=site){
 return f.operate('proof.request.prepare',{
  key,participant:{name,contact:key+'@example.test'},prompts:['What did you do?'],recordingTerms:'Private recording and intake only.',
  choices:[{id:'site',language:'I allow this exact website use.',scope},
   {id:'paid',language:'I allow a paid placement.',scope:{...scope,channel:'paid'}}],
 })
}
const response={name,outcome:'returned',choices:['site'],recordingAccepted:true,text:'I used the product. <script>synthetic</script>'}

async function contribute(f,key,bytes,scope=site){
 const {packet,requestId}=await prepare(f,key,scope)
 const reply=await submit(f,packet.url,'answer',response,bytes)
 assert.equal(reply.status,200)
 const {receiptId}=await reply.json()
 const {sourceId}=await f.operate('proof.source.attach',{requestId,key:'source',receiptId})
 return {requestId,sourceId,receiptId,url:packet.url}
}
const assetRefs=({requestId,sourceId,receiptId})=>({requestId,sourceId,receiptId})
const upload=bytes=>({origin:'company',source:'synthetic copy',name:'Copy.wav',rightsRef:'asserted',mime:'audio/wav',bytesBase64:bytes.toString('base64')})
const studioGrant=assetId=>({assetId,holder:'Asserted studio holder',terms:'Asserted terms',evidence:'Asserted evidence',channels:['*'],
 publishers:['*'],territories:['*'],audiences:['*'],purposes:['*'],edits:['crop','text','verbatim']})
const render=(f,asset,scope=site)=>f.studio('render.start',{assetId:asset.id,format:'contribution',...scope})
const release=(f,cut,options={})=>f.studio('placement.publish',{cutId:cut.id,destination:'Synthetic website',controller:'Synthetic controller',...options})
const publicRead=(f,id)=>share(new Store(f.db,'public'),id,{country:'US',publisher:site.publisher,editor:false,origin})

test('participant evidence gates the exact bytes, declared use and warmed managed share',async t=>{
 const f=await fixture(t),bytes=wav()
 const oldCopy=await f.studio('asset.ingest',upload(bytes))
 await f.studio('rights.record_evidence',studioGrant(oldCopy.id))
 assert.equal((await f.studio('rights.check',{...site,assetId:oldCopy.id})).allowed,true)

 const person=await contribute(f,'website',bytes)
 const inspected=await f.operate('rights.inspect',{requestId:person.requestId,subject:{kind:'source',id:person.sourceId}})
 assert.equal(inspected.participant.choices[0].language,'I allow this exact website use.')
 assert.equal(inspected.participant.originalSha256,sha(bytes))
 assert.equal((await f.studio('rights.check',{...site,assetId:oldCopy.id})).allowed,false)
 await assert.rejects(f.studio('asset.ingest',{...upload(bytes),source:'new label'}),{status:403})
 await assert.rejects(f.studio('asset.ingest',{...assetRefs(person),bytesBase64:upload(bytes).bytesBase64}),{status:422})
 const other=await contribute(f,'another-participant',wav(2))
 await assert.rejects(f.studio('asset.ingest',{...assetRefs(person),receiptId:other.receiptId}),{status:404})

 const [asset,retry]=await Promise.all([f.studio('asset.ingest',assetRefs(person)),f.studio('asset.ingest',assetRefs(person))])
 assert.equal(asset.id,retry.id)
 assert.equal(asset.digest,sha(bytes))
 await assert.rejects(privateStudioSource(f.store,asset.id),{status:403})
 await assert.rejects(f.studio('rights.record_evidence',studioGrant(asset.id)),{status:403})
 await assert.rejects(f.studio('render.start',{assetId:asset.id,format:'contribution',...site,hook:'altered words'}),{status:422})
 await assert.rejects(render(f,asset,{...site,channel:'paid'}),/does not cover channel/)
 const cut=await render(f,asset)
 await assert.rejects(release(f,cut,{channel:'paid'}),{status:403})
 const placement=await release(f,cut)
 const warmed=await publicRead(f,placement.id)
 assert.match(warmed.headers.get('Cache-Control'),/no-store/)
 const document=await warmed.text()
 assert.match(document,/Synthetic attribution/)
 assert.match(document,/fixed honorarium/)
 assert.ok(document.includes(bytes.toString('base64')))
 assert.ok(!document.includes(person.receiptId))
 // Somebody else sending the same file does not take this page down.
 const copier=await contribute(f,'copier',bytes)
 assert.equal((await publicRead(f,placement.id)).status,200)
 // Neither does erasing them, though they gave the same words and the same file.
 const words=await f.studio('asset.ingest',{...assetRefs(other),medium:'text'})
 const quoted=await release(f,await render(f,words))
 // The copy the company had before either of them answered stays as well, and the owner reads which one it is.
 const {companyFiles,companyFilesNote,...erased}=await f.studio('proof.erase',{requestId:copier.requestId})
 assert.deepEqual(erased,{erased:true,unconfirmedCopies:0,pendingRemoval:[]})
 assert.deepEqual(companyFiles.map(file=>({...file})),[{assetId:oldCopy.id,name:'Copy.wav'}])
 assert.match(companyFilesNote,/They stay/)
 for(const {id} of [placement,quoted])assert.equal((await publicRead(f,id)).status,200)
 const [trace]=await f.studio('placement.find',{requestId:person.requestId})
 assert.equal(trace.status,'available')
 assert.deepEqual(trace.custody[0],{...assetRefs(person),choiceId:'site',sha256:sha(bytes),originalSha256:sha(bytes),revision:null,reviewReceiptId:null,assetId:asset.id,grantId:cut.grantIds[0]})

 // The agent posts the same version through another tool and carries back where it is and how it did.
 const place={cutId:cut.id,destination:'Social account',controller:'Social desk',campaignId:'story'}
 const wrong={source:'Social counts',observedAt:'2026-12-01T09:00:00Z',counts:{likes:'many'}}
 await assert.rejects(f.studio('placement.record',{...place,result:wrong}),/result\.counts/)
 assert.deepEqual(await f.studio('placement.find',{campaignId:'story'}),[])
 const scheduled=await f.studio('placement.record',place)
 assert.deepEqual([scheduled.status,scheduled.url],['recorded',null])
 const url='https://social.example.com/post/1'
 // A refused call saves nothing, least of all an address that cannot be changed.
 await assert.rejects(f.studio('placement.record',{placementId:scheduled.id,url:'https://social.example.com/post/0',result:wrong}),/result\.counts/)
 const live=await f.studio('placement.record',{placementId:scheduled.id,url})
 assert.deepEqual([live.id,live.status,live.url],[scheduled.id,'delivered',url])
 assert.equal((await f.studio('placement.record',{...place,url})).id,scheduled.id)
 await assert.rejects(f.studio('placement.record',{placementId:scheduled.id,url:'https://social.example.com/post/2'}),{status:409})
 await assert.rejects(f.studio('placement.record',{placementId:placement.id,url}),{status:422})
 const reading=(observedAt,counts)=>f.studio('placement.record',{placementId:scheduled.id,result:{source:'Social counts',observedAt,counts}})
 await reading('2026-12-01T09:00:00Z',{likes:3,clicks:null})
 await reading('2026-12-02T09:00:00Z',{likes:7,clicks:null})
 assert.equal((await reading('2026-12-02T09:00:00Z',{clicks:null,likes:7})).results.length,2)
 await assert.rejects(reading('2026-12-03T09:00:00Z',{likes:'many'}),/result\.counts/)
 await assert.rejects(reading('2072-12-02T09:00:00Z',{likes:7}),/later than now/)
 const [found,...rest]=await f.studio('placement.find',{url})
 assert.deepEqual([found.id,found.digest,rest.length,found.results.map(r=>r.counts)],[scheduled.id,cut.digest,0,[{clicks:null,likes:7}]])
 assert.deepEqual((await f.studio('placement.find',{campaignId:'story'})).map(p=>p.id),[scheduled.id])
 assert.deepEqual(await f.studio('placement.find',{campaignId:'other'}),[])

 const withdrawal=await submit(f,person.url,'withdraw',{name,key:'withdraw',choice:'site',type:'withdraw'})
 assert.equal(withdrawal.status,200)
 await assert.rejects(publicRead(f,placement.id),/withdrew/)
 const after=await f.studio('placement.find',{assetId:asset.id})
 assert.equal(after.find(p=>p.id===placement.id).status,'blocked')
 // The reason gives the time the participant withdrew, not the time they agreed.
 const {at}=f.sqlite.prepare('SELECT created_at AS at FROM proof_withdrawals').get()
 assert.ok(after.every(p=>p.reasons.join().includes('at '+new Date(at).toISOString())))
 // A copy found later is still known, open for removal and no new permission.
 const late=await f.studio('placement.record',{...place,destination:'Second account',url:'https://social.example.com/post/9'})
 assert.equal(late.status,'removal required')
 await f.studio('placement.reconcile',{placementId:scheduled.id,custodianReceipt:'Deleted, confirmed by the network'})
 assert.deepEqual((await f.studio('placement.find',{campaignId:'story'})).map(p=>[p.id,p.status]),[[late.id,'removal required'],[scheduled.id,'removed']])
 await assert.rejects(release(f,cut,{destination:'Another page'}),{status:410})
})

async function feedDesk(t){
 const f=await fixture(t),{studio}=f
 const {id:assetId}=await studio('asset.ingest',{name:'sample.png',mime:'image/png',origin:'company',source:'Synthetic swatch',rightsRef:'Exhibit A',
  bytesBase64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC'})
 const {id:briefId}=await studio('brief.save',{brand:'Sample',product:'Swatch',colour:'#691948',audience:'Public',channel:'organic',
  purpose:'Launch',claimEvidence:'Exhibit A',hook:'B',cta:'See colours'})
 await studio('rights.record_evidence',{assetId,holder:'Example',terms:'Organic',evidence:'Exhibit A',channels:['organic'],
  publishers:['Desk'],purposes:['Launch'],audiences:['Public'],territories:['Worldwide'],edits:['crop','text']})
 const make=hook=>studio('variant.make',{assetId,briefId,channel:'organic',publisher:'Desk',purpose:'Launch',territory:'Worldwide',format:'square',alt:'Swatch',hook})
 const b=await make('B')
 const feed={cutId:b.id,destination:'Feed',controller:'Editor',campaignId:'launch',utm:{utm_source:'desk',utm_content:'card'},url:'https://feed.example.com/17'}
 return {f,studio,assetId,make,b,feed}
}

test('a past live label on a logged address stays in its original private history',async t=>{
 const {f,studio,feed}=await feedDesk(t)
 const logged=await studio('placement.record',feed)
 const fresh=await transfer(f.store,'archive.export',{})
 const [copy]=fresh.snapshot.placements
 assert.deepEqual([copy.id,copy.details.status,copy.observedState],[logged.id,'delivered','unconfirmed'])
 // Reproduce the old native projection with its own valid v1 checksum.
 const archive=await exportArchive({...fresh.snapshot,placements:[{...copy,observedState:'live'}]})
 assert.notEqual(archive.sha256,fresh.sha256)
 const {db,store,studio:read}=await fixture(t),other=new Store(db,admin)
 const restore=by=>transfer(by,'archive.restore',{archive,sha256:archive.sha256})
 const {historyId}=await restore(store)
 assert.equal((await restore(store)).status,'unchanged')
 assert.equal((await restore(other)).status,'conflict')
 assert.deepEqual((await transfer(other,'archive.search',{})).history,[])
 assert.deepEqual(await transfer(store,'archive.export',{}),archive)
 assert.deepEqual(await transfer(store,'archive.export',{historyId}),archive)
 const {matches}=await transfer(store,'archive.search',{historyId,query:logged.id})
 assert.match(matches.find(p=>p.reference===logged.id).summary,/\blive\b/)
 assert.deepEqual(await read('placement.find',{placementId:logged.id}),[])
})

test('history needs a placed controller readback even if the acknowledgement names a placement',async t=>{
 const {f:{store,sqlite},b:cut,assetId}=await feedDesk(t)
 const deliveryId='quay-issue',destination='quay',controller='desk'
 const manifest={deliveryId,revisionId:cut.id,destination:{kind:'http',id:destination},use:cut.use,
  files:[{name:cut.id+'.png',sha256:cut.digest,type:'image/png'}]}
 const manifestSha256=sha(JSON.stringify(manifest))
 const record={manifest,manifestSha256,recipientId:'editor',destination:{id:destination,controllerId:controller,mode:'provider'},
  permission:{bindings:[{assetId,grantId:cut.grantIds[0]}]},preparedAt:Date.now(),exportedAt:null,
  handoff:{status:'unknown',receipt:null},removal:null,issue:null}
 const placement={id:'quay-page',version:'v1',url:null}
 const receipt={deliveryId,revisionId:cut.id,destinationId:destination,controllerId:controller,manifestSha256,
  status:'placed',placement,receiptId:'publication-receipt',observedAt:new Date().toISOString(),evidence:null}
 const copy=await store.save('placement',{kind:'external',cutId:cut.id,channel:cut.use.channel,use:cut.use,
  grantIds:cut.grantIds,digest:cut.digest,deliveryId,destination,controller},[assetId])
 // Replay local observations through the delivery state machine. No transport runs.
 async function snapshot(handoff){
  sqlite.prepare('INSERT INTO studio_delivery VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body')
   .run(deliveryId,JSON.stringify({...record,handoff}),cut.id)
  const {placements,deliveries}=(await transfer(store,'archive.export',{})).snapshot
  const row=placements.find(p=>p.id===copy.id)
  assert.deepEqual(row.details.receipt,handoff.receipt)
  assert.equal(row.observedAt,handoff.receipt?.observedAt)
  assert.equal(deliveries[0].observedState,'acknowledged')
  return [row.details.status,row.observedState,row.externalVersion]
 }
 function update(action,observation){
  Object.assign(record,observed(record,action,{observation},null))
  return snapshot(record.handoff)
 }
 assert.deepEqual(await update('send',receipt),['acknowledged','unconfirmed','v1'])
 assert.deepEqual(await update('readback',receipt),['placed','live','v1'])
 // A status without the corresponding observation is insufficient.
 assert.deepEqual(await snapshot({status:'placed',receipt:null}),['placed','unconfirmed',undefined])
 const down={...receipt,receiptId:'removal-receipt',status:'removed'}
 assert.deepEqual(await update('remove',down),['removal requested','unconfirmed','v1'])
 assert.deepEqual(await update('readback',down),['removed','removed','v1'])
})

test('native external repost ledger distinguishes copies and preserves receipts',async t=>{
 const {studio,b,feed}=await feedDesk(t)
 const {checkLedger}=await import('./placement-ledger.mjs')
 await checkLedger(t,studio,b,feed)
})

test('native external repost keeps the removed uses of the same address and retries each occurrence',async t=>{
 const {f,studio,assetId,make,b,feed}=await feedDesk(t),c=await make('C')
 const record=input=>studio('placement.record',input)
 const retire=(placementId,custodianReceipt)=>studio('placement.reconcile',{placementId,custodianReceipt})
 const other={...feed,url:'https://feed.example.com/18'},help={...feed,destination:'FAQ',url:'https://feed.example.com/faq'}
 const first=await record(feed),next=await record(other),faq=await record(help)
 const again={...feed,repostOf:first.id}
 await assert.rejects(record(again),{status:409})
 const result={source:'Exhibit B',observedAt:'2026-12-01T09:00:00Z',counts:{views:8}}
 await record({placementId:first.id,result})
 const downB='Exhibit B removed 2026-12-02',downC='Exhibit C removed 2026-12-03'
 await studio('placement.remove',{placementId:first.id,request:'Exhibit B requested 2026-12-02'})
 await assert.rejects(record(again),{status:409})
 await retire(first.id,downB)
 const middle=await record({...feed,cutId:c.id})
 await retire(middle.id,downC)
 for(const change of [{repostOf:middle.id},{placementId:first.id},{url:other.url},{url:undefined},{destination:'FAQ'},
  {campaignId:'other'},{utm:undefined},{controller:'Other'},{href:'https://feed.example.com/next'}])
  await assert.rejects(record({...again,...change}),{status:422})
 const old=await record(feed)
 assert.deepEqual([old.id,old.status,old.evidence],[first.id,'removed',downB])
 const [repost,retry]=await Promise.all([record(again),record(again)])
 assert.deepEqual(retry,repost)
 const at17=await studio('placement.find',{url:feed.url})
 assert.deepEqual([repost.status,at17.filter(p=>p.status!=='removed').length],['delivered',1])
 assert.equal(new Set([first.id,middle.id,repost.id]).size,3)
 assert.equal(repost.repostOf,first.id)
 assert.deepEqual([repost.digest,repost.grantIds,repost.results,repost.evidence,repost.request],[b.digest,b.grantIds,undefined,undefined,undefined])
 assert.deepEqual(at17.map(p=>[p.id,p.status,p.evidence]),[[repost.id,'delivered',undefined],[middle.id,'removed',downC],[first.id,'removed',downB]])
 assert.deepEqual(at17[2].results[0].counts,result.counts)
 assert.deepEqual(await record(feed),old)
 assert.deepEqual(await record({...again,utm:{utm_content:'card',utm_source:'desk'}}),repost)
 assert.deepEqual(await record(other),next)
 assert.deepEqual(await record(help),faq)
 const places=(await studio('studio',{})).placements
 assert.equal(places.length,5)
 assert.deepEqual(places.filter(p=>p.status==='delivered').map(p=>p.id),[repost.id,faq.id,next.id])
 assert.equal(places.find(p=>p.id===repost.id).repostOf,first.id)
 const archive=await transfer(f.store,'archive.export',{})
 const at=id=>archive.snapshot.placements.find(p=>p.id===id)
 assert.deepEqual([at(repost.id).observedState,at(repost.id).details.repostOf],['unconfirmed',first.id])
 assert.deepEqual([at(first.id).observedState,at(first.id).details.evidence],['removed',downB])
 assert.deepEqual(at(first.id).details.results[0].counts,result.counts)

 // Even after this copy comes down, neither request starts another occurrence.
 await retire(repost.id,'Exhibit D removed 2026-12-04')
 assert.deepEqual(await record(feed),old)
 const retired=await record(again)
 assert.deepEqual([retired.id,retired.status],[repost.id,'removed'])
 // In-process agent input, help and receipt through the same native action.
 const tools=studioTools((_actor,action,input)=>admit(f.store,action,input,()=>studio(action,input)))
 const tool=tools.find(t=>t.name==='muslin.placement.record')
 assert.ok(tool.inputSchema.properties.payload.properties.repostOf)
 const context={person:{id:owner},agent:{id:'desk'},scopes:['studio:delivery','studio:resource:placement'],emit(){}}
 const guide=await readFile(new URL('../src/studio/agent/README.md',import.meta.url),'utf8')
 const example=JSON.parse(guide.split('\n').find(line=>line.includes('"muslin.placement.record"')&&line.includes('"repostOf"')))
 assert.equal(example.name,tool.name)
 const payload={...example.arguments.payload,cutId:b.id,repostOf:repost.id}
 assert.deepEqual(payload,{...feed,repostOf:repost.id})
 const {result:later,resources}=await tool.run({payload},context)
 assert.equal(later.status,'delivered')
 assert.equal(later.repostOf,repost.id)
 assert.notEqual(later.id,repost.id)
 assert.equal(resources[0].uri,'muslin://placement/'+later.id)
 assert.equal((await record(payload)).id,later.id)
 assert.equal((await studio('placement.find',{assetId})).length,6)

 // A scheduled copy keeps its original ID when its URL is supplied later.
 const scheduled={cutId:b.id,destination:'Scheduled',controller:'Editor'}
 const initial=await record(scheduled),url='https://feed.example.com/post'
 await record({placementId:initial.id,url})
 await retire(initial.id,'Exhibit E removed 2026-12-05')
 const fresh=await record({...scheduled,url,repostOf:initial.id})
 assert.notEqual(fresh.id,initial.id)
 assert.equal((await record(scheduled)).id,initial.id)
 assert.equal((await record({...scheduled,url})).id,initial.id)
 assert.deepEqual((await studio('placement.find',{url})).map(p=>p.status),['delivered','removed'])
})

test('changed terms, expiry, changed hashes and missing proof close current reads',async t=>{
 const f=await fixture(t)
 const endsAt=new Date(Date.now()+60000).toISOString()
 const expired=await contribute(f,'expiring',undefined,{...site,endsAt})
 const text=await f.studio('asset.ingest',assetRefs(expired))
 const textCut=await render(f,text)
 const textPlacement=await release(f,textCut)
 assert.match(await (await publicRead(f,textPlacement.id)).text(),/&lt;script&gt;synthetic&lt;\/script&gt;/)
 t.mock.timers.enable({apis:['Date'],now:new Date(endsAt)})
 await assert.rejects(publicRead(f,textPlacement.id),/expired/)
 t.mock.timers.reset()

 // A phone writes where it was beside the sound. The public page plays the sound and leaves the place out.
 const place='+48.8584+002.2945/',details=Buffer.from('LIST\0\0\0\0'+place)
 details.writeUInt32LE(place.length,4)
 const recording=Buffer.concat([wav(3),details])
 recording.writeUInt32LE(recording.length-8,4)
 const changed=await contribute(f,'changed',recording)
 const asset=await f.studio('asset.ingest',assetRefs(changed))
 const cut=await render(f,asset),p=await release(f,cut)
 const shown=Buffer.from(/base64,([^"]+)/.exec(await (await publicRead(f,p.id)).text())[1],'base64')
 assert.ok(!shown.includes(place))
 assert.deepEqual([shown.length,shown.subarray(8,-details.length)],[recording.length,recording.subarray(8,-details.length)])
 // A browser records without saying how long the last part is. What follows the sound still goes.
 const part=(id,...body)=>Buffer.concat([Buffer.from(id,'hex'),Buffer.from([128+Buffer.concat(body).length]),...body]),open=id=>Buffer.from(id+'01ffffffffffffff','hex')
 const sound=Buffer.concat([part('1a45dfa3',part('4282',Buffer.from('webm'))),open('18538067'),part('1654ae6b',part('ae',part('d7',Buffer.of(1)),part('83',Buffer.of(2)))),
  open('1f43b675'),part('e7',Buffer.of(0)),part('a3',Buffer.of(129,0,0,0,7))])
 const live=Buffer.from(withoutDetails(new Uint8Array(Buffer.concat([sound,part('1254c367',Buffer.from(place))])),'audio/webm'))
 assert.ok(!live.includes(place))
 assert.deepEqual(live.subarray(0,sound.length),sound)
 // A page made by an earlier version is made again and keeps its address.
 const again=await render(f,asset)
 assert.equal((await f.studio('placement.publish',{cutId:again.id,placementId:p.id,expectedRevision:1})).revision,2)
 assert.equal((await publicRead(f,p.id)).status,200)
 await f.operate('rights.record_evidence',{
  requestId:changed.requestId,subject:{kind:'source',id:changed.sourceId},key:'revised',expectedVersion:0,
  authority:{holder:name,capacity:'Speaker',evidence:'Documented synthetic change'},outcome:'granted',
  language:'The website scope has changed.',scope:{...site,edits:['excerpt']},
 })
 await assert.rejects(publicRead(f,p.id),/current authority record changed/)
 await assert.rejects(render(f,asset),/current authority record changed/)

 const missing=await contribute(f,'missing',wav(4))
 const second=await f.studio('asset.ingest',assetRefs(missing))
 const secondCut=await render(f,second),secondPlacement=await release(f,secondCut)
 f.sqlite.prepare('UPDATE proof_chunks SET data=? WHERE object_key IN (SELECT object_key FROM proof_original_objects WHERE request_id=?)')
  .run(wav(5),missing.requestId)
 await assert.rejects(publicRead(f,secondPlacement.id),{status:410})
 f.sqlite.prepare('UPDATE proof_chunks SET data=? WHERE object_key IN (SELECT object_key FROM proof_original_objects WHERE request_id=?)')
  .run(wav(4),missing.requestId)
 await publicRead(f,secondPlacement.id)
 f.sqlite.prepare('DELETE FROM proof_sources WHERE id=?').run(missing.sourceId)
 await assert.rejects(current(f.store,secondCut.id),{status:410})
})

test('owner erasure fences replay, removes proof and archives and preserves pending downstream removal',async t=>{
 const f=await fixture(t),bytes=wav(7),person=await contribute(f,'erase',bytes)
 const asset=await f.studio('asset.ingest',assetRefs(person))
 const cut=await render(f,asset)
 const managed=await release(f,cut)
 const external=await f.studio('placement.record',{cutId:cut.id,destination:'Synthetic custodian',controller:'Outside controller',
  url:'https://publisher.example.com/post',campaignId:'launch',utm:{utm_medium:'site'},result:{source:'Site counts',observedAt:'2026-12-01T09:00:00Z',counts:{views:4}}})
 assert.equal(external.results.length,1)
 // The operator who asked can keep the contribution and its uses in an archive. Another admin's leaves them out.
 const archive=await transfer(f.store,'archive.export',{}),other=await transfer(new Store(f.db,admin),'archive.export',{})
 for(const held of [asset.id,cut.id,external.id,bytes.toString('base64')])
  assert.deepEqual([archive,other].map(copy=>JSON.stringify(copy).includes(held)),[true,false])
 assert.equal((await transfer(f.store,'archive.restore',{archive,sha256:archive.sha256})).status,'restored')
 await f.store.save('export',{digest:sha(bytes)},['proof:'+person.requestId],new Uint8Array(bytes))
 await f.store.save('history',{digest:sha(bytes)},[asset.id],new Uint8Array(bytes))
 await f.operate('proof.source.transcribe',{requestId:person.requestId,sourceId:person.sourceId,expectedVersion:0,segments:[{startMs:0,endMs:300,words:'Synthetic transcript'}]})
 const excerpt=await f.operate('proof.excerpt.edit',{requestId:person.requestId,sourceId:person.sourceId,kind:'clip',startMs:100,endMs:500})
 await f.operate('rights.request',{requestId:person.requestId,key:'review',clipMedia:preparedClip(excerpt,7),revisionId:excerpt.id,version:excerpt.version,choices:[]})

 await assert.rejects(run(new Store(f.db,admin),'proof.erase',{requestId:person.requestId}),{status:403})
 const pending=await f.studio('proof.erase',{requestId:person.requestId})
 assert.equal(pending.erased,false)
 assert.deepEqual(pending.pendingRemoval.map(row=>row.id),[external.id])
 // The owner can take the rest out while the outside copy still waits.
 const during=(await transfer(f.store,'archive.export',{})).snapshot
 assert.deepEqual([during.sources,during.edits,during.placements,during.files,during.proof],[[],[],[],[],undefined])
 await assert.rejects(publicRead(f,managed.id),{status:404})
 for(const table of ['proof_requests','proof_revisions','proof_reviews','proof_links','proof_answers','proof_sources',
  'proof_transcripts','proof_original_objects','proof_chunks','proof_recording_digests','studio_library_assets','studio_library_chunks','studio_outputs']){
  assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM '+table).get().n,0,table)
 }
 assert.equal((await submit(f,person.url,'answer',response,bytes)).status,404)
 assert.equal((await submit(f,(await prepare(f,'new-request')).packet.url,'answer',response,bytes)).status,410)
 await assert.rejects(f.studio('asset.ingest',upload(bytes)),{status:403})
 await assert.rejects(f.store.save('history',{digest:sha(bytes)},['proof:'+person.requestId],new Uint8Array(bytes)),/erased/)
 const [retained]=await f.studio('placement.find',{assetId:asset.id})
 assert.deepEqual([retained.status,retained.url,retained.campaignId,retained.utm,retained.results],['removal required',null,undefined,undefined,undefined])
 await assert.rejects(f.studio('placement.record',{cutId:cut.id,destination:'Late',controller:'Desk'}),{status:410})
 await assert.rejects(f.studio('placement.record',{placementId:external.id,url:'https://publisher.example.com/person'}),{status:410})
 await f.studio('placement.reconcile',{placementId:external.id,custodianReceipt:'Removal confirmed by the synthetic custodian.'})
 const done={erased:true,unconfirmedCopies:0,pendingRemoval:[]}
 assert.deepEqual(await f.studio('proof.erase',{requestId:person.requestId}),done)
 assert.deepEqual(await f.studio('proof.erase',{requestId:person.requestId}),done)
 assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM studio_records').get().n,0)
})

test('two people who send the same file and words are both published, and erasing one leaves the other',async t=>{
 const f=await fixture(t),bytes=wav(9),pages=[]
 const people=[await contribute(f,'first',bytes),await contribute(f,'second',bytes)]
 for(const person of people)for(const medium of ['recording','text'])
  pages.push(await release(f,await render(f,await f.studio('asset.ingest',{...assetRefs(person),medium})),{destination:person.requestId+medium}))
 for(const {id} of pages)assert.equal((await publicRead(f,id)).status,200)
 await f.studio('proof.erase',{requestId:people[0].requestId})
 for(const {id} of pages.slice(0,2))await assert.rejects(publicRead(f,id))
 for(const {id} of pages.slice(2))assert.equal((await publicRead(f,id)).status,200)
 // The erased person's own contribution does not come back.
 await assert.rejects(f.studio('asset.ingest',assetRefs(people[0])))
})

test('erasing somebody who sent the company\'s own file leaves the company its file and its page',async t=>{
 const f=await fixture(t),bytes=wav(8)
 const own=await f.studio('asset.ingest',upload(bytes))
 await f.studio('rights.record_evidence',studioGrant(own.id))
 await new Promise(done=>setTimeout(done,5))
 const person=await contribute(f,'same-file',bytes)
 const late=await f.studio('proof.erase',{requestId:person.requestId})
 assert.deepEqual([late.erased,late.companyFiles.map(file=>file.assetId)],[true,[own.id]])
 assert.equal((await f.studio('rights.check',{...site,assetId:own.id})).allowed,true)
 assert.equal((await f.studio('asset.ingest',upload(bytes))).id,own.id)
})

test('an owner can still take the whole studio out after a contributor withdrew the private contribution',async t=>{
 const f=await fixture(t),bytes=wav(8),person=await contribute(f,'takes-back',bytes)
 // The company's own copy of the same file lost its permission when the person sent theirs.
 const copy=await f.studio('asset.ingest',upload(wav(9)))
 const {id:lost}=await f.studio('rights.record_evidence',studioGrant(copy.id))
 await contribute(f,'same-file',wav(9))
 await f.studio('rights.record_withdrawal',{grantId:lost,channel:'*',reason:'Synthetic end'})
 const asset=await f.studio('asset.ingest',assetRefs(person)),cut=await render(f,asset),page=await release(f,cut)
 await f.studio('rights.record_withdrawal',{grantId:cut.grantIds[0],channel:site.channel,reason:'Asked by phone'})
 const before=await transfer(f.store,'archive.export',{})
 assert.equal((await submit(f,person.url,'withdraw',{key:'back',name,choice:'private_intake',type:'withdraw'})).status,200)
 assert.equal(await privateFiles(f.db).get(f.sqlite.prepare('SELECT object_key AS k FROM proof_original_objects WHERE request_id=?').get(person.requestId).k),null)
 await assert.rejects(publicRead(f,page.id))

 const archive=await transfer(f.store,'archive.export',{}),{snapshot}=archive
 assert.deepEqual(snapshot.files.map(file=>file.sha256),before.snapshot.files.map(file=>file.sha256))
 assert.deepEqual(snapshot.proof.withdrawals.map(row=>row.choice),['private_intake'])
 // What an operator recorded about a permission stays, though the permission itself no longer stands.
 assert.deepEqual(snapshot.permissions.map(grant=>[grant.id,grant.decision]).sort(),[[cut.grantIds[0],'withdrawn'],[lost,'withdrawn']].sort())
 assert.deepEqual(snapshot.rightsHistory.map(event=>event.action),['withdrawn','withdrawn'])
 assert.equal(snapshot.placements[0].observedState,'disabled')
 assert.equal((await transfer(f.store,'archive.restore',{archive,sha256:archive.sha256})).status,'restored')
 await assert.rejects(publicRead(f,page.id))
 // Another admin's archive still leaves it out, and erasing removes it from the next one.
 const other=await transfer(new Store(f.db,admin),'archive.export',{})
 assert.ok(!JSON.stringify(other).includes(bytes.toString('base64')))
 assert.equal((await f.studio('proof.erase',{requestId:person.requestId})).erased,true)
 assert.ok(!JSON.stringify(await transfer(f.store,'archive.export',{})).includes(bytes.toString('base64')))
})

test('stop lists carry each custodian request privately, separately from confirmation and erasure',async t=>{
 const f=await fixture(t),person=await contribute(f,'files')
 const asset=await f.studio('asset.ingest',assetRefs(person)),cut=await render(f,asset)
 const pair={cutId:cut.id,destination:'files',controller:'Synthetic recipient'}
 const download=()=>placeForUse(f.store,pair,'download')
 const first=await download(),other=await download(),outside=await f.studio('placement.record',{...pair,url:'https://copy.example.org/page'})
 const page=await release(f,cut)
 const file=join(await mkdtemp(join(tmpdir(),'muslin-requests-')),'backup.sqlite')
 t.after(()=>rm(dirname(file),{recursive:true}))
 f.sqlite.prepare('VACUUM INTO ?').run(file)
 const ask=({id})=>f.studio('placement.remove',{placementId:id,request:'Private message for the custodian'})
 await ask(first)
 await ask(first)
 await ask(outside)
 const later=await download()
 await ask(later)
 const {stops}=JSON.parse(JSON.stringify(await transfer(f.store,'archive.export',{stops:true})))
 const events=await f.store.all('removal-request')
 const byId=(a,b)=>a.id.localeCompare(b.id)
 assert.deepEqual([...stops.removalRequests].sort(byId),events.map(({id,placementId,createdAt:at})=>({id,placementId,at})).sort(byId))
 for(const value of [name,pair.controller,pair.destination,first.filename,cut.digest,cut.id,'Private message','copy.example.org'])
  assert.ok(!JSON.stringify(stops).includes(value),value)
 assert.deepEqual(stops.removals,[])
 const restored=fixtureOn(new DatabaseSync(file,{enableForeignKeyConstraints:true}))
 t.after(()=>restored.sqlite.close())
 const put=list=>transfer(restored.store,'archive.restore',{stops:list},crypto.randomUUID())
 const find=async id=>(await restored.studio('placement.find',{placementId:id}))[0]
 const {removalRequests,...legacy}=stops
 assert.equal((await put(legacy)).inForce,true)
 assert.equal((await find(first.id)).status,'delivered')
 await assert.rejects(put({...stops,removalRequests:[{id:removalRequests[0].id}]}),{status:422})
 assert.equal((await newHere(restored.store,stops)).removalRequests,3)
 const putBack=await put(stops)
 assert.deepEqual([putBack.added.removalRequests,putBack.notHere.removalRequests],[3,1])
 assert.equal((await newHere(restored.store,stops)).removalRequests,0)
 assert.equal((await find(first.id)).request.restoredFrom,stops.madeAt)
 assert.equal((await find(first.id)).request.text,undefined)
 assert.equal((await find(other.id)).status,'delivered')
 assert.equal((await find(outside.id)).status,'removal requested')
 assert.equal(await find(later.id),undefined)
 assert.equal((await publicRead(restored,page.id)).status,200)
 const indexed=await restored.store.all('removal-request','proof:'+person.requestId)
 assert.deepEqual(indexed.map(r=>r.id).sort(),events.filter(r=>r.placementId!==later.id).map(r=>r.id).sort())
 // Reapplying the list cannot replace original wording, overwrite later evidence or reopen a removed copy.
 assert.equal((await transfer(f.store,'archive.restore',{stops},crypto.randomUUID())).added.removalRequests,0)
 assert.deepEqual(await f.store.all('removal-request'),events)
 await restored.studio('placement.reconcile',{placementId:first.id,custodianReceipt:'Desk confirmed just this one'})
 assert.equal((await put(stops)).added.removalRequests,0)
 assert.deepEqual([(await find(first.id)).status,(await find(first.id)).evidence],['removed','Desk confirmed just this one'])
 // A later list can carry both a request and the actual confirmation, alongside a separate page closure.
 await ask(other)
 await f.studio('placement.reconcile',{placementId:other.id,custodianReceipt:'Receipt for the second copy'})
 await f.studio('placement.remove',{placementId:page.id})
 const {stops:confirmed}=await transfer(f.store,'archive.export',{stops:true})
 assert.ok(!JSON.stringify(confirmed).includes('Receipt for the second copy'))
 const {added}=await put(confirmed)
 assert.deepEqual([added.removalRequests,added.removals],[1,2])
 assert.equal((await find(other.id)).status,'removed')
 assert.equal((await find(other.id)).removal,'custodian_confirmed')
 assert.equal((await find(first.id)).evidence,'Desk confirmed just this one')
 await assert.rejects(publicRead(restored,page.id))
 const pending=await restored.studio('proof.erase',{requestId:person.requestId})
 assert.deepEqual(pending.pendingRemoval.map(p=>p.id),[outside.id])
 assert.equal((await put(stops)).added.removalRequests,0)
 assert.deepEqual(await restored.store.all('removal-request'),[])
 assert.deepEqual(await restored.store.all('removal'),[])
 assert.equal(await find(other.id),undefined)
 assert.equal((await find(outside.id)).status,'removal required')
 await assert.rejects(publicRead(restored,page.id))
})

test('an older backup put back stays closed to everyone erased, stopped or already written to since',async t=>{
 const f=await fixture(t),secret=crypto.randomUUID()
 const [gone,stopped,letter]=[await contribute(f,'gone',wav(11)),await contribute(f,'stopped',wav(12)),await contribute(f,'letter',wav(13))]
 const links=[]
 for(const person of [gone,stopped,letter])links.push(await release(f,await render(f,await f.studio('asset.ingest',assetRefs(person)))))
 // This one approves each excerpt, says yes once more after the backup, and then no.
 const exact=await contribute(f,'exact',wav(14),{...site,edits:['exact_confirmation']})
 const excerpt=await f.operate('proof.excerpt.edit',{requestId:exact.requestId,sourceId:exact.sourceId,kind:'clip',startMs:100,endMs:300})
 const review=async(key,outcome)=>{
  const {packet}=await f.operate('rights.request',{requestId:exact.requestId,key,clipMedia:preparedClip(excerpt,14),revisionId:excerpt.id,version:excerpt.version,choices:[]})
  assert.equal((await submit(f,packet.url,'answer',{name,outcome,choices:[]})).status,200)
 }
 const clip=await f.studio('asset.ingest',{...assetRefs(exact),proofRevision:{id:excerpt.id,version:excerpt.version}})
 await review('once','confirmed')
 links.push(await release(f,await render(f,clip)))
 const declines=await prepare(f,'declines'),mailed=await prepare(f,'mailed')
 const send={requestId:mailed.requestId,linkId:mailed.packet.linkId??mailed.linkId,key:'first',intent:'initial',transport:'synthetic'}
 // Two lasting yeses to agents. One is taken back after the backup.
 for(const kind of ['first','review'])f.sqlite.prepare(`INSERT INTO agent_door_standing_approvals(id,business,installation,owner,native_owner,surface,rule,classes,granted_at,granted_by_approval)
  VALUES(?,'','synthetic',?,?,?,'first-send','["external"]','2026-12-01T00:00:00Z',?)`).run('yes-'+kind,owner,owner,'muslin.request.'+kind,'asked-'+kind)

 // The backup is made here. Everything below happens after it.
 const file=join(await mkdtemp(join(tmpdir(),'muslin-stops-')),'backup.sqlite')
 t.after(()=>rm(dirname(file),{recursive:true}))
 f.sqlite.prepare('VACUUM INTO ?').run(file)
 const later=await prepare(f,'asked-later')
 assert.equal((await f.studio('proof.erase',{requestId:gone.requestId})).erased,true)
 assert.equal((await submit(f,stopped.url,'withdraw',{key:'stop',name,choice:'site',type:'withdraw',note:'Private reason'})).status,200)
 await review('again','confirmed')
 await review('no','declined')
 // This one wrote a letter, and an operator recorded what it says.
 await f.operate('rights.record_evidence',{requestId:letter.requestId,subject:{kind:'source',id:letter.sourceId},key:'letter',expectedVersion:0,
  authority:{holder:name,capacity:'Speaker',evidence:'Synthetic letter'},outcome:'declined',language:'Please do not use it any more.',scope:site})
 for(const request of [declines,later])
  assert.equal((await submit(f,request.packet.url,'answer',{name,outcome:'declined',choices:[],recordingAccepted:false})).status,200)
 const {attemptId}=await f.operate('proof.request.send',send)
 await f.operate('proof.request.receipt',{requestId:mailed.requestId,attemptId,key:'sent',reference:'message-1',observation:'sent',actualSender:'studio@example.test',evidence:'accepted'})
 f.sqlite.prepare("UPDATE agent_door_standing_approvals SET revoked_at='2026-12-02T00:00:00Z',revoked_by=? WHERE id='yes-first'").run(owner)
 f.sqlite.prepare("INSERT INTO studio_withdrawal_notices SELECT id,'sent',1,created_at,NULL FROM proof_withdrawals").run()
 const {stops}=await transfer(f.store,'archive.export',{stops:true})
 for(const word of [name,'Private reason','gone@','stopped@','mailed@'])assert.ok(!JSON.stringify(stops).includes(word),word)
 // It covers every admin's requests, so another admin cannot read it, and an approval page only says which list it is.
 await assert.rejects(transfer(new Store(f.db,admin),'archive.export',{stops:true}),{status:403})
 assert.deepEqual((await approvalSummary(f.store,'archive.restore',{stops},{kind:'archive',id:'stops'})).items,
  ['archive.restore','archive','stops: a list not shown here, made at '+stops.madeAt])

 const restored=fixtureOn(new DatabaseSync(file,{enableForeignKeyConstraints:true}))
 t.after(()=>restored.sqlite.close())
 for(const link of links)assert.equal((await publicRead(restored,link.id)).status,200)
 await assert.rejects(transfer(new Store(restored.db,admin),'archive.restore',{stops},secret),{status:403})
 await assert.rejects(transfer(restored.store,'archive.restore',{stops:{...stops,sent:undefined}},secret),/Nothing was changed/)
 // Whoever told the company not to write to them stands in the list as a mark, and the page counts them.
 const quiet={...stops,erased:[...stops.erased,{id:'letters_'+'0'.repeat(64),at:stops.madeAt}]}
 for(const [list,says] of [[quiet,true],[stops,false]])
  assert.equal((await approvalSummary(restored.store,'archive.restore',{stops:list},{kind:'archive',id:'stops'})).items.join().includes('people who want no more mail 1'),says)
 const put=await transfer(restored.store,'archive.restore',{stops},secret)
 assert.deepEqual([put.inForce,put.erased.requests,put.added.participantStops,put.added.declined,put.added.sentMail],[true,1,1,1,1])
 for(const link of links)await assert.rejects(publicRead(restored,link.id))
 assert.equal(restored.sqlite.prepare('SELECT count(*) AS n FROM proof_requests WHERE id=?').get(gone.requestId).n,0)
 assert.equal((await restored.operate('proof.request.status',{requestId:declines.requestId})).state,'declined')
 // The same send reads back the mail that left before. No other first mail can leave.
 assert.deepEqual((({disposition,state})=>[disposition,state])(await restored.operate('proof.request.send',send)),['recheck','sent'])
 await assert.rejects(restored.operate('proof.request.send',{...send,key:'second'}),{status:409})
 // The backup never knew this person. The list still says that they said no.
 assert.equal((await importedNo(restored.store,{contact:'asked-later@example.test'})).stopped,true)
 // Agents ask the owner again before they write to customers, and the owner gets no second mail about the same withdrawal.
 assert.equal(put.added.takenBack,1)
 assert.deepEqual(restored.sqlite.prepare('SELECT id FROM agent_door_standing_approvals WHERE revoked_at IS NULL').all().map(row=>row.id),['yes-review'])
 assert.deepEqual(restored.sqlite.prepare('SELECT state FROM studio_withdrawal_notices').all().map(row=>row.state),['sent'])
 // A list made before 0.1.27 names neither, and still goes into force.
 const {takenBack:_takenBack,ownerMail:_ownerMail,...earlier}=stops
 assert.equal((await transfer(restored.store,'archive.restore',{stops:earlier},secret)).inForce,true)
 const again=await transfer(restored.store,'archive.restore',{stops},secret)
 assert.deepEqual([again.inForce,again.erased,Object.values(again.added).some(Boolean)],[true,{requests:0,records:0},false])
 // The two who declined what was asked after the backup are not in it. A list from another installation must not read as if it held here.
 assert.deepEqual([again.notHere.declined,again.notHere.sent,again.stillHere],[2,0,[]])
 const other=await transfer((await fixture(t)).store,'archive.restore',{stops},secret)
 assert.match(other.next,/Nothing this list names by ID is in this backup/)
 const erased=[...stops.erased,{id:await addressMarker('mailed@example.test'),at:'2026-12-01T00:00:00Z'}]
 assert.deepEqual((await transfer(restored.store,'archive.restore',{stops:{...stops,erased}},secret)).stillHere,[mailed.requestId])
 // The list travels on, so the next one still holds it all.
 const next=(await transfer(restored.store,'archive.export',{stops:true})).stops
 for(const kind of ['erased','erasedRequests','erasedDigests'])for(const {id} of stops[kind])assert.ok(next[kind].some(row=>row.id===id),kind)
})

test('everything a customer took back stays closed when an older backup returns, on the pages of their reviews as well',async t=>{
 const f=await fixture(t),person=await contribute(f,'whole',wav(15))
 const excerpt=await f.operate('proof.excerpt.edit',{requestId:person.requestId,sourceId:person.sourceId,kind:'clip',startMs:100,endMs:300})
 const {packet}=await f.operate('rights.request',{requestId:person.requestId,key:'review',clipMedia:preparedClip(excerpt,15),revisionId:excerpt.id,version:excerpt.version,
  choices:[{id:'site',language:'I allow this clip in the newsletter.',scope:{...site,channel:'newsletter'}}]})
 assert.equal((await submit(f,packet.url,'answer',{name,outcome:'confirmed',choices:['site']})).status,200)
 const whole=await release(f,await render(f,await f.studio('asset.ingest',assetRefs(person))))
 const clip=await f.studio('asset.ingest',{...assetRefs(person),proofRevision:{id:excerpt.id,version:excerpt.version}})
 const letter={...site,channel:'newsletter'},cut=await render(f,clip,letter)
 // Whoever approves it reads that this is a part, and which.
 const page=cutId=>approvalSummary(f.store,'placement.publish',{cutId,destination:'Newsletter',controller:'Desk'},{kind:'cut',id:cutId})
 assert.ok((await page(cut.id)).items.some(item=>item.includes('chosen here and checked by them')&&item.includes(excerpt.id)))
 assert.ok((await page(whole.cutId)).items.includes('Version headline: a contribution exactly as the customer gave it'))
 const part=await release(f,cut)
 const file=join(await mkdtemp(join(tmpdir(),'muslin-whole-')),'backup.sqlite')
 t.after(()=>rm(dirname(file),{recursive:true}))
 f.sqlite.prepare('VACUUM INTO ?').run(file)
 await current(f.store,cut.id)
 assert.equal((await submit(f,person.url,'withdraw',{key:'all',name,choice:'private_intake',type:'withdraw'})).status,200)
 for(const link of [whole,part])await assert.rejects(publicRead(f,link.id))
 const {stops}=await transfer(f.store,'archive.export',{stops:true})
 const restored=fixtureOn(new DatabaseSync(file,{enableForeignKeyConstraints:true}))
 t.after(()=>restored.sqlite.close())
 for(const id of [whole.cutId,cut.id])await current(restored.store,id)
 assert.equal((await transfer(restored.store,'archive.restore',{stops},crypto.randomUUID())).inForce,true)
 for(const link of [whole,part])await assert.rejects(publicRead(restored,link.id))
 for(const id of [whole.cutId,cut.id])await assert.rejects(current(restored.store,id),{status:410})
})

test('a cancelled request stays cancelled in an older backup, and an answer already there stands',async t=>{
 const f=await fixture(t),secret=crypto.randomUUID()
 const waits=await prepare(f,'waits'),told=await prepare(f,'told')
 assert.equal((await submit(f,told.packet.url,'answer',{name,outcome:'declined',choices:[],recordingAccepted:false})).status,200)
 const file=join(await mkdtemp(join(tmpdir(),'muslin-cancelled-')),'backup.sqlite')
 t.after(()=>rm(dirname(file),{recursive:true}))
 f.sqlite.prepare('VACUUM INTO ?').run(file)
 // After the backup its link was replaced, a mail left with the new one and the request was cancelled.
 const next=await f.operate('proof.request.reissue',{requestId:waits.requestId,linkId:waits.linkId})
 const {attemptId}=await f.operate('proof.request.send',{requestId:waits.requestId,linkId:next.linkId,key:'first',intent:'initial',transport:'synthetic'})
 await f.operate('proof.request.receipt',{requestId:waits.requestId,attemptId,key:'sent',reference:'message-1',observation:'sent',actualSender:'studio@example.test',evidence:'accepted'})
 const {cancelledAt}=await f.operate('proof.request.cancel',{requestId:waits.requestId})
 f.sqlite.prepare("INSERT INTO studio_answer_notices SELECT id,'sent',1,created_at,NULL FROM proof_answers").run()
 const {stops}=await transfer(f.store,'archive.export',{stops:true})

 const restored=fixtureOn(new DatabaseSync(file,{enableForeignKeyConstraints:true}))
 t.after(()=>restored.sqlite.close())
 const put=stops=>transfer(restored.store,'archive.restore',{stops},secret)
 // Lists saved by earlier versions name neither, and the approval page counts what this one does.
 const {cancelled:_cancelled,answerMail:_answerMail,...earlier}=stops
 assert.equal((await put(earlier)).added.cancelled,0)
 assert.match((await approvalSummary(restored.store,'archive.restore',{stops},{kind:'archive',id:'stops'})).items.join(),/requests to customers to cancel 1/)
 assert.equal((await put(stops)).added.cancelled,1)
 const status=await restored.operate('proof.request.status',{requestId:waits.requestId})
 assert.deepEqual([status.state,status.cancellation.cancelledAt,status.cancellation.mail],['cancelled',cancelledAt,'sent'])
 assert.ok(status.links.every(link=>link.revoked_at!==null))
 await assert.rejects(restored.operate('proof.request.reissue',{requestId:waits.requestId,linkId:waits.linkId}),{status:409})
 // The link this backup still held open takes no answer any more and says why.
 const late=await submit(restored,waits.packet.url,'answer',{name,outcome:'declined',choices:[],recordingAccepted:false})
 assert.deepEqual([late.status,(await late.json()).code],[410,'cancelled'])
 assert.equal(restored.sqlite.prepare('SELECT count(*) AS n FROM proof_answers WHERE request_id=?').get(waits.requestId).n,0)
 // The answer that was there is told of no second time.
 assert.equal((await restored.operate('proof.request.status',{requestId:told.requestId})).state,'declined')
 assert.deepEqual(restored.sqlite.prepare('SELECT state FROM studio_answer_notices').all().map(row=>row.state),['sent'])
 const again=await put(stops)
 assert.deepEqual([again.notHere.cancelled,Object.values(again.added).some(Boolean)],[0,false])
 // A list that somebody made elsewhere does not cancel what was answered here.
 const wrong={...stops,cancelled:[{id:'cancelled_'+told.requestId,requestId:told.requestId,at:Date.now()}]}
 assert.equal((await put(wrong)).added.cancelled,0)
 // An erasure takes the note along.
 assert.equal((await restored.studio('proof.erase',{requestId:waits.requestId})).erased,true)
 assert.equal(restored.sqlite.prepare("SELECT count(*) AS n FROM studio_records WHERE kind='cancellation'").get().n,0)
})

test('a no by letter holds for its source after an older backup, until a newer letter allows the use again',async t=>{
 const f=await fixture(t),person=await contribute(f,'writes',wav(16))
 // This one answered, and nothing was attached yet when the backup was made.
 const {packet,requestId}=await prepare(f,'early')
 const {receiptId}=await (await submit(f,packet.url,'answer',response)).json()
 const file=join(await mkdtemp(join(tmpdir(),'muslin-letter-')),'backup.sqlite')
 t.after(()=>rm(dirname(file),{recursive:true}))
 f.sqlite.prepare('VACUUM INTO ?').run(file)
 const attach=(on,key)=>on.operate('proof.source.attach',{requestId,key,receiptId})
 const early={requestId,receiptId,...await attach(f,'source')}
 const letter=(on,{requestId,sourceId},outcome='declined',expectedVersion=0)=>on.operate('rights.record_evidence',{requestId,subject:{kind:'source',id:sourceId},key:outcome,expectedVersion,
  authority:{holder:name,capacity:'Speaker',evidence:'Private letter'},outcome,language:'Please do not use it.',scope:site})
 for(const giver of [person,early])await letter(f,giver)
 // Every use refused by letter is a no to being asked again.
 assert.deepEqual([await lastSaidNo(f.store,'Writes@example.test'),await lastSaidNo(f.store,'other@example.test')],[true,false])
 const {stops}=await transfer(f.store,'archive.export',{stops:true})
 assert.equal(stops.letters.length,2)
 for(const word of [name,'Private letter','Please do not',site.attribution,site.disclosure])assert.ok(!JSON.stringify(stops).includes(word),word)

 const restored=fixtureOn(new DatabaseSync(file,{enableForeignKeyConstraints:true}))
 t.after(()=>restored.sqlite.close())
 const allowed=async asset=>(await restored.studio('rights.check',{...site,assetId:asset.id})).allowed
 const put=()=>transfer(restored.store,'archive.restore',{stops},crypto.randomUUID())
 // The person who approves reads how much the list closes here.
 assert.match((await approvalSummary(restored.store,'archive.restore',{stops},{kind:'archive',id:'stops'})).items.join(),/uses refused by letter 2/)
 const first=await put()
 assert.deepEqual([first.added.letters,first.notHere.letters],[2,0])
 // The pieces are only made after the restore, and their use is closed all the same, also where the answer is attached again.
 assert.equal(await allowed(await restored.studio('asset.ingest',assetRefs(person))),false)
 const again={requestId,receiptId,...await attach(restored,'attached-again')}
 assert.equal(await allowed(await restored.studio('asset.ingest',assetRefs(again))),false)
 assert.equal((await put()).added.letters,0)
 await letter(restored,person,'granted',1)
 assert.equal((await put()).added.letters,0)
 assert.equal((await restored.operate('rights.inspect',{requestId:person.requestId,subject:{kind:'source',id:person.sourceId}})).records[0].evidence.outcome,'granted')
 // Lists saved before this version do not name letters.
 const {letters:_letters,...earlier}=stops
 assert.equal((await transfer(restored.store,'archive.restore',{stops:earlier},crypto.randomUUID())).inForce,true)
 await assert.rejects(transfer(restored.store,'archive.restore',{stops:{...stops,letters:[{id:'x',scope:'no'}]}},crypto.randomUUID()),/Nothing was changed/)
})

test('a no kept as a letter of its own holds after a backup from before that letter',async t=>{
 const f=await fixture(t),person=await contribute(f,'own-letter',wav(21)),{requestId}=person
 const asset=await f.studio('asset.ingest',assetRefs(person)),page=await release(f,await render(f,asset)),silent=await prepare(f,'silent')
 const file=join(await mkdtemp(join(tmpdir(),'muslin-own-letter-')),'backup.sqlite')
 t.after(()=>rm(dirname(file),{recursive:true}))
 f.sqlite.prepare('VACUUM INTO ?').run(file)
 const no=async requestId=>{
  const {sourceId}=await f.operate('proof.source.attach',{requestId,key:'letter',kind:'business_evidence',text:'Please take it down.',speaker:name,sourceRef:'Mail 9',custodian:'Owner',capturedAt:new Date().toISOString(),identityEvidence:'Known address'})
  return f.operate('rights.record_evidence',{requestId,subject:{kind:'source',id:sourceId},key:'no',expectedVersion:0,
   authority:{holder:name,capacity:'Speaker',evidence:'Mail 9'},outcome:'declined',language:'Please take it down.',scope:site})
 }
 await no(requestId)
 // Somebody who never opened their page can write as well.
 const unopened=await no(silent.requestId)
 await assert.rejects(publicRead(f,page.id))
 const {stops}=await transfer(f.store,'archive.export',{stops:true})

 const restored=fixtureOn(new DatabaseSync(file,{enableForeignKeyConstraints:true}))
 t.after(()=>restored.sqlite.close())
 await publicRead(restored,page.id)
 const put=()=>transfer(restored.store,'archive.restore',{stops},crypto.randomUUID())
 const {added,notHere}=await put()
 assert.deepEqual([added.letters,notHere.letters,(await put()).added.letters],[2,0,0])
 await assert.rejects(publicRead(restored,page.id))
 for(const who of ['own-letter','silent'])assert.equal(await lastSaidNo(restored.store,who+'@example.test'),true)
 // The letters are not here, so the list of what happened outside leads to their requests.
 const told=(await outsideRecords(restored.store,0,50)).filter(({kind})=>kind==='no_by_letter')
 assert.deepEqual(told.find(({id})=>id===unopened.id)?.open,{tool:'muslin.proof.request.status',args:{requestId:silent.requestId}})
 assert.equal(told.length,2)
 // The studio can still be taken out whole, and its next list carries the same no.
 assert.ok(await transfer(restored.store,'archive.export',{}))
 assert.deepEqual((await transfer(restored.store,'archive.export',{stops:true})).stops.letters.map(({id})=>id),stops.letters.map(({id})=>id))
})

test('a use taken back stays closed on every card when the customer looks over one of them again',async t=>{
 const f=await fixture(t),person=await contribute(f,'looked-over',wav(22),{...site,edits:['exact_confirmation']}),{requestId,sourceId}=person
 const piece=async startMs=>{
  const {id,version,material}=await f.operate('proof.excerpt.edit',{requestId,sourceId,kind:'clip',startMs,endMs:startMs+200})
  const confirm=async key=>{
   const {packet}=await f.operate('rights.request',{requestId,key,clipMedia:preparedClip({id,version,material},22),revisionId:id,version,choices:[]})
   assert.equal((await submit(f,packet.url,'answer',{name,outcome:'confirmed',choices:[]})).status,200)
  }
  await confirm('first-'+startMs)
  const asset=await f.studio('asset.ingest',{...assetRefs(person),proofRevision:{id,version}}),cut=await render(f,asset)
  return {asset,cut,confirm,revision:{id,version},page:await release(f,cut)}
 }
 const one=await piece(100),two=await piece(400),three=await piece(700)
 for(const {page} of [one,two,three])await publicRead(f,page.id)
 // A letter about one of them ends that one and leaves the others.
 const {sourceId:letter}=await f.operate('proof.source.attach',{requestId,key:'letter',kind:'business_evidence',text:'Not the last one, please.',speaker:name,sourceRef:'Mail 9',custodian:'Owner',capturedAt:new Date().toISOString(),identityEvidence:'Known address'})
 await f.operate('rights.record_evidence',{requestId,subject:{kind:'source',id:letter},key:'no',expectedVersion:0,revision:three.revision,
  authority:{holder:name,capacity:'Speaker',evidence:'Mail 9'},outcome:'declined',language:'Not the last one, please.',scope:site})
 await assert.rejects(publicRead(f,three.page.id))
 for(const {page} of [one,two])await publicRead(f,page.id)
 await f.studio('rights.record_withdrawal',{grantId:one.cut.grantIds[0],channel:'website',reason:'Synthetic letter'})
 for(const {page} of [one,two])await assert.rejects(publicRead(f,page.id))
 await one.confirm('second')
 for(const {page} of [one,two])await assert.rejects(publicRead(f,page.id))
 for(const {asset} of [one,two])assert.equal((await f.studio('rights.check',{...site,assetId:asset.id,cardFormat:'square'})).allowed,false)
 // Their second look gave the permission another ID. The stop list still names the use they took back.
 const {stops}=await transfer(f.store,'archive.export',{stops:true})
 assert.deepEqual(stops.letters.map(({subject})=>subject),['source:'+letter,'source:'+sourceId])
 // Where all of it stands already, the list adds nothing.
 assert.equal((await transfer(f.store,'archive.restore',{stops},crypto.randomUUID())).added.letters,0)
})

test('a customer who answered another request since and then said no by mail counts as somebody who said no',async t=>{
 const f=await fixture(t),answer=async key=>{
  const {packet,requestId}=await f.operate('proof.request.prepare',{key,participant:{name,contact:'twice-asked@example.test'},prompts:['What did you do?'],recordingTerms:'Private recording and intake only.',choices:[{id:'site',language:'I allow this exact website use.',scope:site}]})
  const {receiptId}=await (await submit(f,packet.url,'answer',response)).json()
  return {requestId,...await f.operate('proof.source.attach',{requestId,key:'source',receiptId})}
 }
 const first=await answer('first-ask')
 await answer('second-ask')
 assert.equal(await lastSaidNo(f.store,'twice-asked@example.test'),false)
 await f.operate('rights.record_evidence',{requestId:first.requestId,subject:{kind:'source',id:first.sourceId},key:'no',expectedVersion:0,
  authority:{holder:name,capacity:'Speaker',evidence:'Private letter'},outcome:'declined',language:'Please do not use it.',scope:site})
 assert.equal(await lastSaidNo(f.store,'twice-asked@example.test'),true)
})

test('a use taken back in a mail stays closed after an older backup, also on a card that is only made later',async t=>{
 const f=await fixture(t),person=await contribute(f,'mailed-back',wav(18))
 // The backup holds their words and no card yet.
 const file=join(await mkdtemp(join(tmpdir(),'muslin-taken-')),'backup.sqlite')
 t.after(()=>rm(dirname(file),{recursive:true}))
 f.sqlite.prepare('VACUUM INTO ?').run(file)
 const asset=await f.studio('asset.ingest',assetRefs(person))
 const [grant]=(await f.studio('grant.find',{assetId:asset.id})).items,back={grantId:grant.id,channel:site.channel,reason:'Private mail'}
 // An approval for this names the original, so erasing the person takes a waiting one with it.
 assert.ok((await approvalSummary(f.store,'rights.record_withdrawal',back,{kind:'grant',id:grant.id})).items.includes('Original: '+asset.id))
 assert.equal(await lastSaidNo(f.store,'mailed-back@example.test'),false)
 await f.studio('rights.record_withdrawal',back)
 // The last use they allowed is over, so writing to them again is writing after a no.
 assert.equal(await lastSaidNo(f.store,'mailed-back@example.test'),true)
 const {stops}=await transfer(f.store,'archive.export',{stops:true})
 assert.deepEqual([stops.withdrawals.length,stops.letters.length],[1,1])
 for(const word of [name,'Private mail',site.attribution])assert.ok(!JSON.stringify(stops).includes(word),word)

 const restored=fixtureOn(new DatabaseSync(file,{enableForeignKeyConstraints:true}))
 t.after(()=>restored.sqlite.close())
 const put=()=>transfer(restored.store,'archive.restore',{stops},crypto.randomUUID())
 assert.equal((await put()).added.letters,1)
 assert.equal((await put()).added.letters,0)
 const made=await restored.studio('asset.ingest',assetRefs(person))
 assert.equal((await restored.studio('rights.check',{...site,assetId:made.id})).allowed,false)
 // Where the card is still known, the list closes that card and adds nothing to the records of the words. A list from a
 // studio that no longer knew the permission names the other uses of the card too. Here it is known which one they took back.
 const [row]=stops.letters,wider={...stops,letters:[row,{...row,id:row.id+':1',scope:row.scope.replace('"website"','"paid"')}]}
 for(const list of [stops,wider])assert.deepEqual([(await transfer(f.store,'archive.restore',{stops:list},crypto.randomUUID())).added.letters,f.sqlite.prepare('SELECT count(*) AS n FROM proof_grants').get().n],[0,0])
})

test('a customer reads where their own words stand, and other customers do not make that a longer read',async t=>{
 const f=await fixture(t),placed=async(key,sample)=>{
  const person=await contribute(f,key,wav(sample)),cut=await render(f,await f.studio('asset.ingest',assetRefs(person)))
  return {...person,cut,page:await release(f,cut)}
 }
 const read=async requestId=>{
  let asked=0
  const counted=new Proxy(f.db,{get:(db,name)=>name==='prepare'?sql=>(asked++,db.prepare(sql)):typeof db[name]==='function'?db[name].bind(db):db[name]})
  const places=await customerPlaces(counted,origin,requestId)
  return {asked,places:places.map(({where,state,url})=>[where,state,url])}
 }
 const one=await placed('first-place',30),own=[['Synthetic website','shown',origin+'/share/'+one.page.id]],alone=await read(one.requestId)
 assert.deepEqual(alone.places,own)
 const two=await placed('second-place',31)
 await placed('third-place',32)
 assert.deepEqual(await read(one.requestId),alone)
 // What another customer takes back changes their list and no other.
 await f.studio('rights.record_withdrawal',{grantId:two.cut.grantIds[0],channel:'website',reason:'Synthetic call'})
 assert.deepEqual([(await read(two.requestId)).places,(await read(one.requestId)).places],[[['Synthetic website','closed',origin+'/share/'+two.page.id]],own])
})

test('a no holds after an older backup that has the card and not yet the permission it named',async t=>{
 const f=await fixture(t),person=await contribute(f,'second-use',wav(19)),{requestId,sourceId}=person,paid={...site,channel:'paid'}
 const yes=async(source,key)=>{
  const {id}=await f.operate('rights.record_evidence',{requestId,subject:{kind:'source',id:source},key,expectedVersion:0,
   authority:{holder:name,capacity:'Speaker',evidence:'Mail'},outcome:'granted',language:'As an ad too.',scope:paid})
  await confirmRecord(f.db,owner,{requestId,recordId:id},owner)
 }
 const card=await f.studio('asset.ingest',assetRefs(person))
 const {sourceId:mail}=await f.operate('proof.source.attach',{requestId,key:'mail',kind:'business_evidence',text:'The second mail about it.',speaker:name,sourceRef:'Mail 2',custodian:'Owner',
  capturedAt:new Date().toISOString(),identityEvidence:'Known address'})
 await yes(mail,'mail')
 const other=await f.studio('asset.ingest',{requestId,sourceId:mail})
 const file=join(await mkdtemp(join(tmpdir(),'muslin-second-')),'backup.sqlite')
 t.after(()=>rm(dirname(file),{recursive:true}))
 f.sqlite.prepare('VACUUM INTO ?').run(file)
 const allowed=async on=>(await on.studio('rights.check',{...paid,assetId:other.id})).allowed
 assert.equal(await allowed(f),true)
 await yes(sourceId,'page')
 const {items}=await f.studio('grant.find',{assetId:card.id}),grant=items.find(({channels})=>channels.includes('paid'))
 await f.studio('rights.record_withdrawal',{grantId:grant.id,channel:'paid',reason:'Synthetic call'})
 assert.equal(await allowed(f),false)
 const {stops}=await transfer(f.store,'archive.export',{stops:true})

 const restored=fixtureOn(new DatabaseSync(file,{enableForeignKeyConstraints:true}))
 t.after(()=>restored.sqlite.close())
 assert.equal(await allowed(restored),true)
 const put=async()=>(await transfer(restored.store,'archive.restore',{stops},crypto.randomUUID())).added.letters
 assert.deepEqual([await put(),await allowed(restored),await put()],[1,false,0])
})

test('an end date, a no elsewhere and the notices to the agent hold when an older backup returns',async t=>{
 const f=await fixture(t),dated=await contribute(f,'dated',wav(17)),asset=await f.studio('asset.ingest',assetRefs(dated))
 // This one said yes by mail, and the owner confirmed it.
 const by=(on,requestId,key,capturedAt)=>on.operate('proof.source.attach',{requestId,key,kind:'business_evidence',text:'Mailed words '+key,speaker:name,sourceRef:'Mail 1',custodian:'Owner',capturedAt,identityEvidence:'Known address'})
 const yes=(on,requestId,sourceId,scope=site,language='Fine for the website.',expectedVersion=0)=>on.operate('rights.record_evidence',{requestId,subject:{kind:'source',id:sourceId},key:'yes-'+sourceId,expectedVersion,
  authority:{holder:name,capacity:'Writer',evidence:'Private mail'},outcome:'granted',language,scope})
 const confirm=(on,id)=>on.sqlite.prepare("INSERT INTO proof_grant_confirmations VALUES(?,'owner',1)").run(id)
 const {requestId}=await prepare(f,'mailed'),{sourceId}=await by(f,requestId,'one','2026-12-01T09:00:00.000Z')
 confirm(f,(await yes(f,requestId,sourceId)).id)
 const mailed=await f.studio('asset.ingest',{requestId,sourceId})
 const file=join(await mkdtemp(join(tmpdir(),'muslin-dates-')),'backup.sqlite')
 t.after(()=>rm(dirname(file),{recursive:true}))
 f.sqlite.prepare('VACUUM INTO ?').run(file)
 const endsAt=new Date(Date.now()+86_400_000).toISOString()
 await yes(f,dated.requestId,dated.sourceId,{...site,endsAt},'Until tomorrow.')
 const other=await f.operate('proof.request.prepare',{key:'other',participant:{name,contact:'Mailed@example.test'},prompts:['And now?'],recordingTerms:'Private.',choices:[]})
 assert.equal((await submit(f,other.packet.url,'answer',{name,outcome:'declined',choices:[],recordingAccepted:false})).status,200)
 f.sqlite.prepare("INSERT INTO studio_agent_notices(answer_id,since,state,at) SELECT id,created_at,'sent',created_at FROM proof_answers").run()
 f.sqlite.prepare("INSERT INTO studio_ending_notices(given_by,choice,state,at,ends_at) SELECT id,'site','sending',created_at,? FROM proof_answers").run(endsAt)
 const {stops}=await transfer(f.store,'archive.export',{stops:true})
 for(const word of [name,'Private mail','Until tomorrow','Mailed words','@example.test',site.attribution])assert.ok(!JSON.stringify(stops).includes(word),word)

 const restored=fixtureOn(new DatabaseSync(file,{enableForeignKeyConstraints:true}))
 t.after(()=>restored.sqlite.close())
 const allowed=async(on,{id},more)=>(await on.studio('rights.check',{...site,...more,assetId:id})).allowed
 const ends=async()=>(await restored.studio('grant.find',{assetId:asset.id})).items.map(grant=>grant.endsAt??null)
 assert.deepEqual([await allowed(restored,mailed),await ends()],[true,[null]])
 assert.match((await approvalSummary(restored.store,'archive.restore',{stops},{kind:'archive',id:'stops'})).items.join(),/uses that end earlier 1/)
 const put=()=>transfer(restored.store,'archive.restore',{stops},crypto.randomUUID())
 assert.equal((await put()).added.dates,1)
 assert.deepEqual([await allowed(f,asset),await allowed(restored,asset),await ends(),await allowed(f,mailed),await allowed(restored,mailed)],[true,true,[endsAt],false,false])
 assert.equal(restored.sqlite.prepare("SELECT count(*) AS n FROM studio_agent_notices WHERE state='sent'").get().n,1)
 // A mail about a use that ends, that may have left before, does not leave again. It is known which last day it named.
 assert.deepEqual(restored.sqlite.prepare('SELECT choice,state,ends_at AS ends FROM studio_ending_notices').all().map(({choice,state,ends})=>[choice,state,ends]),[['site','uncertain',endsAt]])
 assert.equal((await put()).added.dates,0)
 // The other request is not in this backup. An older mail that is written down here now is still from before their no, and a newer one is not.
 for(const [key,capturedAt,open] of [['two','2026-12-02T09:00:00.000Z',false],['three',new Date().toISOString(),true]]){
  const source=await by(restored,requestId,key,capturedAt)
  confirm(restored,(await yes(restored,requestId,source.sourceId)).id)
  assert.equal(await allowed(restored,await restored.studio('asset.ingest',{requestId,sourceId:source.sourceId})),open,key)
 }
 // Lists saved by earlier versions name none of these.
 const {dates:_dates,agentMail:_agentMail,endingMail:_endingMail,...earlier}=stops
 assert.equal((await transfer(restored.store,'archive.restore',{stops:earlier},crypto.randomUUID())).inForce,true)
 await assert.rejects(transfer(restored.store,'archive.restore',{stops:{...stops,dates:stops.dates.map(row=>({...row,endsAt:'soon'}))}},crypto.randomUUID()),/Nothing was changed/)
})

test('an imported no without a clear date stands until a yes that is known to be later',()=>{
 const says=(date,recordedAt)=>saysNo({source:{legacyConsent:{choice:'No',date}},permissions:[{id:'mail',version:1,action:'publication',decision:'allowed',recordedAt}]})
 for(const date of ['2026-04-03','3/4/2026',undefined])assert.equal(says(date,'2024-01-05T00:00:00.000Z'),true,String(date))
 assert.equal(says('2026-04-03',undefined),true)
 assert.equal(says('2024-01-05','2026-04-03T00:00:00.000Z'),false)
})

test('a published recording in HEVC leaves out what the camera and the encoder wrote, and keeps every picture',()=>{
 const box=(type,...body)=>{
  const inside=Buffer.concat(body),size=Buffer.alloc(4)
  size.writeUInt32BE(inside.length+8)
  return Buffer.concat([size,Buffer.from(type),inside])
 }
 const uint=(...values)=>Buffer.concat(values.map(value=>{const bytes=Buffer.alloc(4);bytes.writeUInt32BE(value);return bytes}))
 const short=value=>Buffer.of(value>>8,value&255)
 const secret='x265 +48.8584+002.2945/ '+['C:','Users','Nadia'].join('\\')
 // A note is a unit of type 39: two bytes of header, its kind, its length and its words. A picture here is of type 19.
 const note=Buffer.concat([Buffer.of(39<<1,1,5,secret.length),Buffer.from(secret),Buffer.of(128)])
 const shape=Buffer.of(32<<1,1,12,1,255),picture=Buffer.of(19<<1,1,175,8,64)
 const list=(type,...units)=>Buffer.concat([Buffer.of(type),short(units.length),...units.flatMap(unit=>[short(unit.length),unit])])
 const setup=box('hvcC',Buffer.alloc(21),Buffer.of(3,2),list(32,shape),list(39,note,note))
 // An empty unit in front hides nothing behind it.
 const sample=Buffer.concat([uint(0),uint(note.length),note,uint(picture.length),picture])
 const film=at=>Buffer.concat([box('ftyp',Buffer.from('isom'),uint(0)),box('moov',box('trak',box('tkhd',uint(0,0,0,1)),box('mdia',
  box('hdlr',uint(0,0),Buffer.from('vide'),uint(0,0,0),Buffer.from('Synthetic camera\0')),
  box('minf',box('stbl',box('stsd',uint(0,1),box('hvc1',Buffer.alloc(78),setup)),box('stsc',uint(0,1,1,1,1)),box('stsz',uint(0,sample.length,1)),box('stco',uint(0,1,at))))))),
  box('mdat',sample)])
 const made=film(film(0).length-sample.length),shown=Buffer.from(withoutDetails(new Uint8Array(made),'video/mp4'))
 for(const word of ['x265','48.8584','Nadia','Synthetic camera']){assert.ok(made.includes(word),word);assert.ok(!shown.includes(word),word)}
 // Only the notes changed. Their length, the description of the track and the picture are where they were.
 assert.equal(shown.length,made.length)
 for(const kept of [shape,picture])assert.ok(shown.includes(kept))
 const units=from=>shown.indexOf(shape,from)
 assert.equal(units(0),made.indexOf(shape))
 assert.equal(shown.subarray(-picture.length-4).compare(made.subarray(-picture.length-4)),0)
})

test('only a participant review of the exact revision can release an exact-confirmation excerpt',async t=>{
 const f=await fixture(t),scope={...site,edits:['exact_confirmation']}
 const person=await contribute(f,'exact-review',wav(8),scope)
 const original=await f.studio('asset.ingest',assetRefs(person))
 await assert.rejects(render(f,original),/does not cover edit/)
 const excerpt=await f.operate('proof.excerpt.edit',{
  requestId:person.requestId,sourceId:person.sourceId,kind:'clip',startMs:100,endMs:300,
 })
 const proofRevision={id:excerpt.id,version:excerpt.version}
 const clipped=await f.studio('asset.ingest',{...assetRefs(person),proofRevision})
 assert.notEqual(clipped.digest,original.digest)
 await assert.rejects(render(f,clipped),/does not cover edit/)
 const decision=await f.operate('rights.request',{
  requestId:person.requestId,key:'exact-clip',clipMedia:preparedClip(excerpt,8),revisionId:excerpt.id,version:excerpt.version,choices:[],
 })
 const reviewed=await submit(f,decision.packet.url,'answer',{name,outcome:'confirmed',choices:[]})
 assert.equal(reviewed.status,200)
 const confirmation=await reviewed.json()
 const cut=await render(f,clipped),p=await release(f,cut)
 assert.equal(cut.custody.reviewReceiptId,confirmation.receiptId)
 assert.deepEqual(cut.custody.revision,proofRevision)
 assert.equal(cut.custody.originalSha256,original.digest)
 await publicRead(f,p.id)

 const revised=await f.operate('proof.excerpt.edit',{
  requestId:person.requestId,sourceId:person.sourceId,kind:'clip',id:excerpt.id,expectedVersion:excerpt.version,startMs:100,endMs:500,
 })
 const newAsset=await f.studio('asset.ingest',{...assetRefs(person),proofRevision:{id:revised.id,version:revised.version}})
 await assert.rejects(render(f,newAsset),/does not cover edit/)
 await f.studio('rights.record_withdrawal',{grantId:cut.grantIds[0],channel:'website',reason:'Synthetic withdrawal'})
 await assert.rejects(publicRead(f,p.id),/withdrawn/)
})

test('participant erasure leaves a running delivery able to record outcome while removing local bytes',async t=>{
 const f=await fixture(t),person=await contribute(f,'in-flight',wav(9))
 const asset=await f.studio('asset.ingest',assetRefs(person))
 const cut=await render(f,asset)
 const deliveryId='synthetic-in-flight'
 const manifest={deliveryId,revisionId:cut.id,destination:{kind:'http',id:'destination'},use:cut.use,disclosures:['Synthetic disclosure']}
 const record={manifest,destination:{id:'destination',controllerId:'controller'},
  handoff:{status:'unknown',receipt:null},removal:null,exportedAt:null,recipientId:'synthetic recipient'}
 f.sqlite.prepare('INSERT INTO studio_delivery VALUES(?,?,?)').run(deliveryId,JSON.stringify(record),cut.id)
 f.sqlite.prepare('INSERT INTO studio_locks VALUES(?,?,?)').run(deliveryId,'synthetic lock',Date.now()+30000)
 const pending=await f.studio('proof.erase',{requestId:person.requestId})
 assert.equal(pending.pendingRemoval[0].status,'in_flight')
 await assert.rejects(current(f.store,cut.id),{status:410})
 await assert.rejects(f.store.bytes(cut.id,cut.digest),{status:410})
 await assert.rejects(f.store.save('cut',{...cut},[asset.id],new Uint8Array([1])),/erased/)
 const p=await f.store.save('placement',{kind:'external',deliveryId,cutId:cut.id,use:cut.use,grantIds:cut.grantIds,destination:'destination',controller:'controller'},[asset.id])
 assert.ok(p.id)
 f.sqlite.prepare('DELETE FROM studio_locks WHERE id=?').run(deliveryId)
 const after=await f.studio('proof.erase',{requestId:person.requestId})
 assert.equal(after.pendingRemoval[0].status,'removal_required')
 const retained=f.sqlite.prepare('SELECT body FROM studio_delivery WHERE id=?').get(deliveryId)
 assert.equal(JSON.parse(retained.body).recipientId,undefined)
 assert.deepEqual(JSON.parse(retained.body).manifest,{deliveryId,revisionId:cut.id,destination:{kind:'http',id:'destination'}})
 f.sqlite.prepare("UPDATE studio_delivery SET body=json_set(body,'$.removal',json_object('status','provider_confirmed')) WHERE id=?").run(deliveryId)
 assert.equal((await f.studio('proof.erase',{requestId:person.requestId})).erased,true)
 assert.equal(f.sqlite.prepare('SELECT id FROM studio_delivery WHERE id=?').get(deliveryId),undefined)
})

test('the studio serves a faithful quote card and gates its recorded download',async t=>{
 const f=await fixture(t)
 const person=await contribute(f,'quote-card')
 const asset=await f.studio('asset.ingest',assetRefs(person))
 const brief=await f.studio('brief.save',{
  brand:'Synthetic Studio',colour:'#555555',product:'Synthetic product',audience:'Public',
  hook:'A campaign',cta:'Read more',claimEvidence:'Synthetic brief',purpose:site.purpose,channel:site.channel,
 })
 const cut=await f.studio('render.start',{...site,assetId:asset.id,briefId:brief.id,format:'contribution',cardFormat:'square'})
 const published=await release(f,cut)
 const image=await publicRead(f,published.id)
 assert.equal(image.headers.get('Content-Type'),'image/png')
 assert.ok(cut.alt.includes(response.text))
 assert.ok(cut.alt.includes(site.disclosure))
 const input={cutId:cut.id,destination:'files',controller:'Synthetic recipient'}
 assert.equal((await placeForUse(f.store,input,'download')).grantIds[0],cut.grantIds[0])
 await assert.rejects(placeForUse(f.store,{...input,channel:'paid'},'download'),{status:403})
 await submit(f,person.url,'withdraw',{name,key:'withdraw',choice:'site',type:'withdraw'})
 await assert.rejects(placeForUse(f.store,input,'download'),{status:410})
})
