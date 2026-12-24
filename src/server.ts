import { containWithdrawn } from './studio/handoff.ts'
import { sendDueStudioEvent, studioEventStatement } from './studio/agent/index.ts'
import { Store } from './studio/store.ts'
import { paused } from './studio/admission.ts'
import { expirePieces } from './studio/parts.ts'
import { finished, lastFinished, readiness } from './studio/ready.ts'
import { tellStops } from './studio/letters/relay.ts'
import { tellOwner } from './studio/withdrawal-notice.ts'
import { tellAnswers } from './studio/answer-notice.ts'
import { tellEndings } from './studio/ending-notice.ts'
import { tellAgent } from './studio/agent-notice.ts'
import { expireReplayCalls } from './modules/agent-door/index.ts'
import { expireSignInRows } from './modules/operator-auth/index.mjs'
import { studioResponse } from './studio/routes'
import { withDemo } from './modules/demo/index.mjs'
import { rejectedResponse } from './base/rejected-response'
import start from '@tanstack/react-start/server-entry'
import { Hono } from 'hono'
import { dispatch } from './base/dispatch'
import { staticAssetResponse } from './base/static-assets'
import { deploymentHealth } from './base/deployment-health'
import { lobbyResponse } from './base/lobby'
import { setupStateResponse } from './base/setup-state'
import { authResponse, operatorAuth, runtimeBindings, type Bindings } from './auth.server'
import { identity } from './identity'

const api = new Hono<{ Bindings: Bindings }>()
api.get('/health', async (context) => {
  const ready = await readiness(runtimeBindings(context.env))
  return context.json({ status: ready.ok ? 'ok' : 'needs_attention', ...deploymentHealth(context.env), ...ready }, ready.ok ? 200 : 503)
})

// Start documents keep their own cache policy and add no-transform, so no proxy
// rewrites the HTML React hydrates (Cloudflare's email address obfuscation
// honours it; src/base/hydration/README.md).
function noTransform(response: Response): Response {
  const headers = new Headers(response.headers), policy = headers.get('cache-control')
  headers.set('cache-control', policy ? `${policy}, no-transform` : 'no-transform')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

export default withDemo<Bindings, ExportedHandler<Bindings>>({
  async scheduled(controller,bindings) {
    const env=runtimeBindings(bindings)
    const store=new Store(env.DB,'scheduler')
    // Every part runs, whatever happens to the one before it. A run with a part that failed ends as failed.
    const failed:unknown[]=[]
    const part=async(trouble:string,work:()=>Promise<unknown>)=>{
      try{await work()}
      catch(error){
        console.error(trouble,error)
        failed.push(error)
      }
    }
    // Forgetting what is over goes on while agents are paused.
    await part('Finished agent calls were kept.',()=>expireReplayCalls({options:{db:env.DB},now:Date.now}))
    await part('Parts of files nobody finished were kept.',()=>expirePieces(env.DB,Date.now()))
    // Every address that ever tried to sign in keeps a row until this.
    await part('Finished sign-in limits were kept.',()=>operatorAuth(env).expireLimits())
    // So does every session, sign-in link and provider round trip that ended over 30 days ago.
    await part('Sign-ins that ended long ago were kept.',()=>expireSignInRows(env.DB))
    // The owner hears of a withdrawal while agents are paused too.
    await part('The owner is not told of a withdrawal yet.',()=>tellOwner(env))
    await part('Whoever asked is not told of an answer yet.',()=>tellAnswers(env))
    await part('The owner is not told of a use that ends yet.',()=>tellEndings(env))
    await part('The mail relay was not told who said stop.',()=>tellStops(env))
    await part('The agent is not told of a change yet.',()=>tellAgent(env))
    const now=controller.scheduledTime
    // Without a clear answer agents count as paused.
    let running=false
    await part('Whether agents are paused is unknown.',async()=>{running=!await paused(store)})
    if(running){
      await part('Deliveries of a withdrawn piece were not all stopped.',()=>containWithdrawn(store))
      if(env.RER_OWNER_CLAIM_ISSUER)await part('Other tools were not told of every permission that ended.',async()=>{
        // Permissions that ended while this did not run, or while agents were paused, are told now.
        const since=Math.min(await lastFinished(env.DB,'scheduled-rights')??now,now)-3600_000
        const due=await env.DB.prepare(`SELECT id,json_extract(body,'$.endsAt') AS ends FROM studio_records
         WHERE kind='grant' AND julianday(json_extract(body,'$.endsAt')) BETWEEN julianday(?,'unixepoch') AND julianday(?,'unixepoch')`)
         .bind(since/1000,now/1000).all<{id:string;ends:string}>()
        for(const row of due.results){
          const statement=studioEventStatement(env,{type:'rights.expired',eventId:'expiry:'+row.id,occurredAt:new Date(row.ends).toISOString(),resource:{kind:'grant',id:row.id}})
          if(statement)await statement.run()
        }
        await finished(env.DB,'scheduled-rights',now).run()
      })
      if(env.RER_OWNER_CLAIM_ISSUER)await part('The next event for other tools was not sent.',()=>sendDueStudioEvent(env))
    }
    if(failed.length)throw new AggregateError(failed,'The scheduled job did not finish every part')
    await finished(env.DB,'scheduled-job',now).run()
  },
  async fetch(request, env, execution) {
    const asset = await staticAssetResponse(request, env)
    if (asset) return asset
    const studio = await studioResponse(request, env, work => execution.waitUntil(work))
    if (studio) return rejectedResponse(request,studio)
    const auth = await authResponse(request, env, work => execution.waitUntil(work))
    if (auth) return auth
    // The installed variant: the Lobby at / and the public claim state it reads.
    // Local dev serves the saved origin's data at its own port (RER_DEV_ORIGIN).
    const state = await setupStateResponse(request, runtimeBindings(env))
    if (state) return state
    const lobby = await lobbyResponse(request, runtimeBindings(env), identity, undefined, request => operatorAuth(runtimeBindings(env)).getSession(request))
    if (lobby) return lobby
    return rejectedResponse(request, await dispatch(request, () => api.fetch(request, env, execution), async () => noTransform(await start.fetch(request))))
  },
} satisfies ExportedHandler<Bindings>)
