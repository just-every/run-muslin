import { authConfig, operatorAuth, type Bindings } from '../../auth.server.ts'
import { operatorAuthPeople, type Trust } from '../../modules/agent-door/index.ts'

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

export function agentPeople(env: Bindings) {
  return operatorAuthPeople({
    db: env.DB, allowList: authConfig(env).allowList,
    session: request => operatorAuth(env).getSession(request),
  })
}

export function installerRing(env: AgentBindings): Trust['publicKeys'] | null {
  return env.RER_AGENT_INSTALLER_KEYS ? JSON.parse(env.RER_AGENT_INSTALLER_KEYS) as Trust['publicKeys'] : null
}

export function importDoorKey(env: AgentBindings): string {
  return env.MUSLIN_IMPORT_DOOR_KEY ?? 'muslin:studio'
}
