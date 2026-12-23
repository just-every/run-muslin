import { authConfig, operatorAuth, type Bindings } from '../../auth.server.ts'
import { operatorAuthPeople, type Trust } from '../../modules/agent-door/index.ts'
import { businessOpenProof } from '../../modules/owner-claim/business-open.mjs'
import { STOP_SCOPES } from '../letters/company-stops.ts'

type AgentBindings = Bindings & {
  RER_OWNER_CLAIM_ISSUER?: string
  RER_OWNER_CLAIM_INSTALLATION_ID?: string
  RER_OWNER_CLAIM_APP_ORIGIN?: string
  RER_OWNER_CLAIM_PUBLIC_KEYS?: string
  RER_AGENT_INSTALLER_KEYS?: string
  MUSLIN_IMPORT_DOOR_KEY?: string
}

export function agentTrust(env: AgentBindings): Trust | null {
  const {
    RER_OWNER_CLAIM_ISSUER: issuer,
    RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
    RER_OWNER_CLAIM_APP_ORIGIN: appOrigin = env.AUTH_ORIGIN,
    RER_OWNER_CLAIM_PUBLIC_KEYS: keys,
  } = env
  if ([issuer, installationId, env.RER_OWNER_CLAIM_APP_ORIGIN, keys].every(value => value === undefined)) return null
  if (!issuer || !installationId || !keys || appOrigin !== env.AUTH_ORIGIN) {
    throw new Error('Invalid Muslin agent trust configuration')
  }
  return { issuer, installationId, appOrigin, publicKeys: JSON.parse(keys) as Trust['publicKeys'] }
}

/** Checks the signed Open a Business sends its owner with. Sign-in keeps working where the trust is incomplete, without it. */
export function openProof(env: AgentBindings) {
  let trust: Trust | null = null
  try { trust = agentTrust(env) } catch { /* The agent door reports this configuration itself. */ }
  return trust && businessOpenProof({ db: env.DB, trust, doorKey: importDoorKey(env) })
}

export function agentPeople(env: Bindings) {
  return operatorAuthPeople({
    db: env.DB, allowList: authConfig(env).allowList,
    session: request => operatorAuth(env).getSession(request),
    // Without a Business nobody else can open this studio, so its owner's session decides as before.
    ...(agentTrust(env) && { provesPerson: (request: Request) => operatorAuth(env).provesPerson!(request) }),
    // A key outlives the session that makes it, so an owner whom mail reaches confirms first.
    provenNow: request => operatorAuth(env).provenWhereMailReaches!(request),
  })
}

/**
 * What an owner's own agent may do with a key from /agents/keys. The door refuses a look scope that opens a writing tool.
 * A key never records a permission, erases, or moves whole archives: the default policy asks nobody about those,
 * so the owner does them in the studio or grants them on purpose with `rer agent-grant`.
 */
export const ownKeys = {
  look: [
    'studio:read', 'events:read', STOP_SCOPES.read,
    ...['cut', 'grant', 'response', 'revision', 'rights', 'source', 'status', 'claim'].map(kind => 'studio:evidence:' + kind),
    ...['brief', 'source', 'capture', 'delivery', 'job', 'placement'].map(kind => 'studio:resource:' + kind),
  ],
  work: ['studio:edit', 'studio:capture', 'studio:render', 'studio:delivery', 'studio:removal', 'studio:proof', 'studio:contact', STOP_SCOPES.take],
}

export function installerRing(env: AgentBindings): Trust['publicKeys'] | null {
  return env.RER_AGENT_INSTALLER_KEYS ? JSON.parse(env.RER_AGENT_INSTALLER_KEYS) as Trust['publicKeys'] : null
}

export function importDoorKey(env: AgentBindings): string {
  return env.MUSLIN_IMPORT_DOOR_KEY ?? 'muslin:studio'
}
