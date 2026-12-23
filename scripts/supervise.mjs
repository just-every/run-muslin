import { createHmac } from 'node:crypto'
import { readFile, writeFile, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { recordTake } from './capture/take.mjs'
import { replayRender } from './render/replay.ts'
import { observationBytes } from '../src/studio/runner-receipt.ts'
import { capturePlanFacts } from '../src/studio/media/capture.ts'
import { fingerprint } from '../src/studio/provenance.ts'
import { hash } from '../src/studio/store.ts'

// Run in the installation's trusted supervisor. Only the fixed invocation and
// private input directory are selected here. Never sign an uploaded manifest.
export async function supervise({origin,installationKey,readStatus},task,folder,controller){
 const {captureId,startId,planId,planSha256}=task
 const capture=Boolean(captureId)
 const invocation=capture?startId:planId
 if(!invocation||!installationKey||!planSha256||new URL(origin).origin!==origin)throw Error('Missing media authority')
 let actor
 const check=async()=>{
  const observation=await readStatus(capture?{captureId,startId}:{planId})
  const plan=observation?.plan
  const identity=capture?plan?.actor:observation?.actor
  const digest=capture?plan?.sha256:observation?.planSha256
  if(!identity||actor&&identity!==actor||observation.cancelled||digest!==planSha256||
     (capture?observation.startId!==startId:observation.id!==planId))throw Error('Media authority changed')
  actor=identity
  // A read grant does not show what a capture types. The invocation holds the whole plan, and its digest is checked below.
  return capture?task.plan??plan.plan:plan
 }
 const initial=await check()
 // The path of the signed-in session belongs to this host. The authorized plan never holds it.
 if(await fingerprint(capture?capturePlanFacts(initial):initial)!==planSha256)throw Error('Plan integrity failure')
 const timer=setInterval(()=>check().catch(()=>controller.abort()),10000)
 const deadline=setTimeout(()=>controller.abort(),900000)
 try{
  let manifest
  if(capture){
   const runner='origin' in initial.target?'browser':'macos'
   const result=await recordTake(runner,initial,join(folder,'takes'),controller,folder,{captureId,startId,check})
   manifest=result.manifest
  }else{
   const document=await readFile(join(folder,'timeline.json'),'utf8')
   const originals=new Map()
   for(const [id,source] of Object.entries(initial.sources)){
    if(!/^[a-f0-9-]{36}$/.test(id))throw Error('Invalid source identifier')
    const path=join(folder,id)
    if((await stat(path)).size!==source.byteLength)throw Error('Wrong source size')
    const bytes=await readFile(path)
    const sha256=await hash(new Uint8Array(bytes))
    if(source.digest!==sha256)throw Error('Wrong source revision')
    originals.set(id,{bytes,sha256})
   }
   manifest=await replayRender({plan:initial,document,originals,planSha256},controller.signal)
  }
  await check()
  controller.signal.throwIfAborted()
  const claim={origin,actor,kind:capture?'capture':'render',invocation,planSha256,manifest}
  return {manifest,observation:createHmac('sha256',installationKey).update(observationBytes(claim)).digest('hex')}
 }finally{clearInterval(timer);clearTimeout(deadline)}
}

async function main(){
 const [directory,output]=process.argv.slice(2)
 const origin=process.env.AUTH_ORIGIN
 const installationKey=process.env.INSTALLATION_KEY
 delete process.env.INSTALLATION_KEY
 const folder=resolve(directory)
 if((await stat(folder)).mode&0o077||!origin||new URL(origin).protocol!=='https:')throw Error('Private workspace and HTTPS installation required')
 const task=JSON.parse(await readFile(join(folder,'invocation.json'),'utf8'))
 const token=readFileSync(3,'utf8').trim()
 const controller=new AbortController()
 for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>controller.abort())
 const readStatus=async payload=>{
  const response=await fetch(origin+'/mcp',{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
   headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json, text/event-stream'},
   body:JSON.stringify({jsonrpc:'2.0',method:'tools/call',id:crypto.randomUUID(),params:{name:'muslin.job.status',arguments:{payload}}})})
  if(!response.ok)throw Error('Cannot verify authority')
  return (await response.json()).result?.structuredContent
 }
 const result=await supervise({origin,installationKey,readStatus},task,folder,controller)
 await writeFile(output,JSON.stringify(result),{flag:'wx',mode:0o600})
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(()=>{console.error('Supervised execution stopped. Check the scoped job, local inputs and authority.');process.exitCode=1})
