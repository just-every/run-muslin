import { operatorAuth, type Bindings } from '../auth.server'
import branding from '../branding.json' with { type: 'json' }
import { businessName, savedNames } from './company-name.ts'
import type { Use } from './rights/index.ts'
import { Refusal } from './store.ts'

export type Viewer = {
  publisher: string | string[]
  origin: string
  country?: string
  editor: boolean
}

/** The names a permission can give for whoever shows something here: this installation's, and those a person saved for the company. */
export async function publishers(env: Bindings) {
  return [await businessName(env) ?? branding.name, ...await savedNames(env.DB)]
}

export async function viewer(env: Bindings, request: Request): Promise<Viewer> {
  const origin = new URL(request.url).origin
  if (origin !== env.AUTH_ORIGIN) throw new Refusal('Unavailable', 410)
  const session = request.headers.has('cookie') ? await operatorAuth(env).getSession(request) : null
  const person = session?.operator
  // Only the Worker runtime supplies this location. A forwarded header is not evidence.
  const country = (request as Request & { cf?: { country?: string } }).cf?.country
  return { origin, country, publisher: await publishers(env),
    editor: person?.status === 'active' && ['owner', 'admin'].includes(person.role) }
}

/** What a link of Muslin checks of a use. */
export type Shown = Pick<Use, 'publisher' | 'audience' | 'territory'>

export function requireManagedScope(use: Shown, publisher: string | string[], origin: string) {
  const names = [publisher].flat()
  if (use.publisher !== origin && !names.includes(use.publisher))
    throw new Refusal(`The publisher must match this installation’s name or origin. Use ${names.map(name => `“${name}”`).join(', ')} or ${origin} in both the permission and the version, if the terms allow it.`)
  if (!['public', 'studio editors'].includes(use.audience.toLowerCase()))
    throw new Refusal(`Links of Muslin open only for everybody (Public) or for people in this studio (Studio editors), not for “${use.audience}”. If the holder agrees, record a new permission with the audience Public, or ask the customer for it in a new request. Then make the version again with that audience.`)
  if (!/^(worldwide|[a-z]{2})$/i.test(use.territory))
    throw new Refusal('Managed links require Worldwide or a two-letter country code in the evidence.')
}

export function requireViewer(use: Use, who: Viewer) {
  requireManagedScope(use, who.publisher, who.origin)
  if (use.audience.toLowerCase() === 'studio editors' && !who.editor) throw new Refusal('Unavailable', 410)
  // Terms often say UK. The runtime reports a visitor there as GB.
  const region = use.territory.toUpperCase().replace(/^UK$/, 'GB')
  if (region !== 'WORLDWIDE' && (region === 'XX' || region !== who.country)) throw new Refusal('Unavailable', 410)
}
