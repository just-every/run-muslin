import { createBusinessSettings } from './modules/business-settings/index.ts'
import type { CloudflareEmailBinding } from './modules/mail/index.mjs'
import { rejectedResponse } from './base/rejected-response'
import { createDependencies } from './modules/dependencies/index.mjs'
import { screen } from './studio/screen'
import { openProof } from './studio/agent/bindings'
import { createOwnerClaimHandler, createIdpOwnerClaimHandler } from './modules/owner-claim/index.mjs'
import { finishOwnerClaim, firstRunResponse } from './base/setup'
import { fontDocumentResponse } from './base/font-response'
import { createOperatorAuth, createAuthHandler, createSignInHandler, type AuthConfig } from './modules/operator-auth/index.mjs'
import { operatorMail } from './mail.server.mjs'
import branding from './branding.json'

// The edition's declared theme (public/rer-theme.css), as Base frames link it.
const theme = { href: '/rer-theme.css', productName: branding.name, accentColor: branding.primaryColor }

export interface Bindings {
 DB: D1Database
 RER_BUSINESS_TRUST?: string
 RER_OWNER_CLAIM_PUBLIC_KEYS?: string
 RER_OWNER_CLAIM_INSTALLATION_ID?: string
 RER_OWNER_CLAIM_ISSUER?: string
 /** Built browser files; hosted deploys run the Worker first (staticAssetResponse). */
 ASSETS?: Fetcher
 RER_DEPLOY_SOURCE?: string
 RER_DEPLOY_FINGERPRINT?: string
 RER_DEPLOY_VERSION?: string
 RER_VERSION?: { id: string }
 IDENTITY_PROVIDER?: string
 AUTH_ORIGIN: string
 RER_REVIEW_FIRST_RUN?: string
 AUTH_LOCAL?: string
 RER_DEV_ORIGIN?: string
 /** Local runtimes only: the checkout's key gate and dev identity switch. Deploy refuses both. */
 RER_MODELS_SERVICE?: string
 RER_MODELS_KEY?: string
 RER_DEMO?: string
 RER_DEV_KEY?: string
 RER_DEV_IDENTITY?: string
 RER_INSTALLATION_ID?: string
 /** `off` keeps records from coming in through agents, whatever the owner chose on /agents. */
 RER_IMPORT_DOOR?: string
 RER_MANAGEMENT_ORIGIN?: string
 OWNER_EMAIL: string
 SESSION_SECRET: string
 INSTALLATION_KEY: string
 INSTALLATION_KEY_PREVIOUS?: string
 SETUP_TOKEN?: string
 EMAIL?: CloudflareEmailBinding
 MAIL_PROVIDER?: 'none' | 'development' | 'rer' | 'resend' | 'sendgrid' | 'cloudflare'
 MAIL_FROM?: string
 MAIL_RELAY_URL?: string
 MAIL_API_KEY?: string
 MAIL_ACCOUNT_ID?: string
 /** The agent's own mailbox. Off while empty. */
 AGENT_NOTICE_EMAIL?: string
}

export const runtimeBindings = (env: Bindings): Bindings => env.RER_DEV_ORIGIN && env.AUTH_LOCAL === 'true' ? { ...env, AUTH_ORIGIN: env.RER_DEV_ORIGIN } : env
export const authConfig = (env: Bindings): AuthConfig => ({ dependencies: true, origin: env.AUTH_ORIGIN, local: env.AUTH_LOCAL === 'true', OWNER_EMAIL: env.OWNER_EMAIL, SESSION_SECRET: env.SESSION_SECRET, INSTALLATION_KEY: env.INSTALLATION_KEY, INSTALLATION_KEY_PREVIOUS: env.INSTALLATION_KEY_PREVIOUS, SETUP_TOKEN: env.SETUP_TOKEN, MAIL_FROM: env.MAIL_FROM, branding: { productName: branding.name, accentColor: branding.primaryColor, signInPath: '/signin', theme: theme.href, wording: branding.wording, logoUrl: branding.logoUrl ?? undefined } })
export function operatorAuth(env: Bindings, waitUntil?: (work: Promise<unknown>) => void) {
 const proof = openProof(env)
 return createOperatorAuth({ waitUntil, ...(proof && { businessOpenProof: proof }), db: env.DB, config: authConfig(env), mailSender: operatorMail(env), mailProofDeployment: env, clientIp: request => request.headers.get('CF-Connecting-IP') ?? '' })
}

export function company(env:Bindings){
 return createBusinessSettings({db:env.DB,trust:env.RER_BUSINESS_TRUST,team:operatorAuth(env).businessTeam,
  business:{settings:1,values:['display_name'],team:{roles:{admin:'admin',member:'member'}}}})
}

const privateHeaders = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex, nofollow' }
async function handleAuthResponse(request: Request, original: Bindings, waitUntil?: (work: Promise<unknown>) => void): Promise<Response | null> {
 const env = runtimeBindings(original), url = new URL(request.url)
 if(['/api/rer/business-settings','/rer-business-logo','/rer-business.css'].includes(url.pathname))return company(env).handle(request)
 if (url.pathname.startsWith('/.well-known/rer-') || url.pathname.startsWith('/auth/dependencies/')) {
  const linked = await createDependencies({ db: env.DB, INSTALLATION_KEY: env.INSTALLATION_KEY, INSTALLATION_KEY_PREVIOUS: env.INSTALLATION_KEY_PREVIOUS, origin: env.AUTH_ORIGIN, name: branding.name, provider: env.IDENTITY_PROVIDER, local: env.AUTH_LOCAL === 'true', auth: operatorAuth(env), claimOwner: token => createIdpOwnerClaimHandler({db:env.DB,authConfig:authConfig(env),clientIp:()=>request.headers.get('CF-Connecting-IP')??''})(new Request(env.AUTH_ORIGIN+'/auth/owner-claim',{method:'POST',headers:{Host:new URL(env.AUTH_ORIGIN).host,Origin:env.AUTH_ORIGIN,'Content-Type':'application/json'},body:JSON.stringify({token})})) }).handle(request)
  if (linked) return linked
 }
 if (url.pathname === '/auth/owner-claim' && env.RER_OWNER_CLAIM_PUBLIC_KEYS) {
  return createOwnerClaimHandler({
   issuer:env.RER_OWNER_CLAIM_ISSUER??'', installationId:env.RER_OWNER_CLAIM_INSTALLATION_ID??'',
   db:env.DB, authConfig:authConfig(env), clientIp:req=>req.headers.get('CF-Connecting-IP')??'',
   expectedEmail:env.OWNER_EMAIL,appOrigin:env.AUTH_ORIGIN,publicKeys:JSON.parse(env.RER_OWNER_CLAIM_PUBLIC_KEYS)
  })(request)
 }
 if (url.pathname === '/auth/owner-claim') return createIdpOwnerClaimHandler({db:env.DB,authConfig:authConfig(env),clientIp:req=>req.headers.get('CF-Connecting-IP')??''})(request)
 // The shared server-rendered sign-in page: plain forms that work before any script.
 if (url.pathname === '/signin') {
  const page = await createSignInHandler(operatorAuth(env, waitUntil), {
   defaultReturnTo: '/setup',
   ...(env.AUTH_LOCAL === 'true' && { noEmail: 'This local copy sends no email, so no sign-in link will arrive. Open it with the link printed in the terminal where it runs.' }),
  })(request)
  if (page) return fontDocumentResponse(page)
 }
 if (url.pathname.startsWith('/auth/')) return fontDocumentResponse(await createAuthHandler(operatorAuth(env, waitUntil))(request))
 if (url.pathname === '/setup' || url.pathname === '/app' || url.pathname.startsWith('/app/')) {
  const setup = await firstRunResponse(request, env, operatorAuth(env), { theme })
  if (setup) return setup
 }
 if (url.pathname === '/app' || url.pathname === '/app/import') {
  const session = await operatorAuth(env).getSession(request)
  if (!session) return new Response(null, { status: 303, headers: { ...privateHeaders, location: '/signin' } })
  if (session.operator.status !== 'active' || !['owner','admin'].includes(session.operator.role)) return new Response('Studio access required',{status:403,headers:privateHeaders})
  return screen((await company(env).publicBrand()).displayName, session.operator.role === 'owner')
 }
 return null
}

export async function authResponse(request: Request, original: Bindings, waitUntil?: (work: Promise<unknown>) => void): Promise<Response | null> {
 const response = await handleAuthResponse(request, original, waitUntil)
 return response ? rejectedResponse(request, await finishOwnerClaim(request, original, response)) : null
}
