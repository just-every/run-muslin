import type { Bindings } from '../auth.server.ts'
import type { Cut } from './cuts.ts'
import { plainName } from './proof/data.ts'

/** What the mails to the owner have in common. */
export const line = (text: string) => text.replace(/[\x00-\x1f\x7f\s]+/g, ' ').trim()
export const short = (text: string, max = 140) => text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text
export const day = (at: number) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }).format(at) + ' UTC'
/** The last day of a use, which stops at the moment in `endsAt`. At midnight that is the day before. */
export const lastDay = (endsAt: string) => endsAt.endsWith('T00:00:00.000Z')
  ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(Date.parse(endsAt) - 1) + ' (UTC)' : day(Date.parse(endsAt))
export const part = (title: string, rows: string[]) => rows.length ? [[title, ...rows].join('\n')] : []

export type NamedCut = Cut & { custody?: unknown }
export function piece(cut?: NamedCut) {
  // While an erasure waits for a copy outside to be gone, its version is on record without its words.
  const held: Partial<NamedCut> = cut ?? {}, words = held.custody && held.format !== 'contribution' ? held.alt?.replace(held.disclosure ? ' · ' + held.disclosure : '', '') : held.hook
  if (!cut || words === undefined) return 'A version made from it'
  return `${cut.manifest ? 'Film' : ['contribution', 'recording'].includes(cut.format) ? 'Page' : cut.custody ? 'Quote card' : 'Picture'} “${short(line(words))}”`
}

/** The customer's name, unless it is their address or no plain name. */
export function called(participant: { name: string; contact: string }) {
  const named = line(participant.name)
  return named.toLowerCase() === line(participant.contact).toLowerCase() || !plainName(participant.name.trim()) ? 'A customer' : named
}

/** An agent or the customer may have written the address into a place, a name or the words themselves. */
export function without(address: string) {
  const contact = line(address)
  const forms = [contact, encodeURIComponent(contact)].map(form => form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  return (value: string) => contact ? value.replace(new RegExp(forms, 'gi'), '[their address]') : value
}

/** The address of the installation's own owner, as they sign in with it. */
export async function ownerAddress(env: Bindings) {
  return (await env.DB.prepare('SELECT email FROM oa_mail_proof_owner').first<{ email: string }>())?.email ?? env.OWNER_EMAIL
}
