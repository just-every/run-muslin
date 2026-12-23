import { company, operatorAuth, type Bindings } from '../auth.server'
import branding from '../branding.json' with { type: 'json' }
import type { Use } from './rights/index.ts'
import { Refusal } from './store.ts'

export type Viewer = {
  publisher: string
  origin: string
  country?: string
  editor: boolean
}

/** The name the owner saved for the company, if there is one. */
export async function companyName(env: Bindings) {
  return (await company(env).publicBrand()).displayName
}

export async function publisher(env: Bindings) {
  return await companyName(env) ?? branding.name
}

export async function viewer(env: Bindings, request: Request): Promise<Viewer> {
  const origin = new URL(request.url).origin
  if (origin !== env.AUTH_ORIGIN) throw new Refusal('Unavailable', 410)
  const session = request.headers.has('cookie') ? await operatorAuth(env).getSession(request) : null
  const person = session?.operator
  // Only the Worker runtime supplies this location. A forwarded header is not evidence.
  const country = (request as Request & { cf?: { country?: string } }).cf?.country
  return { origin, country, publisher: await publisher(env),
    editor: person?.status === 'active' && ['owner', 'admin'].includes(person.role) }
}

export function requireManagedScope(use: Use, name: string, origin: string) {
  if (use.publisher !== name && use.publisher !== origin)
    throw new Refusal(`The publisher must match this installation’s name or origin. Use “${name}” or ${origin} in both the permission and the version, if the terms allow it.`)
  if (!['public', 'studio editors'].includes(use.audience.toLowerCase()))
    throw new Refusal('This link cannot verify the requested audience. Public or Studio editors require matching evidence. Save the brief with one of those as its audience, then make the version again.')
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
