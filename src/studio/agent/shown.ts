import type { ApprovalSummary } from '../../modules/agent-door/index.ts'
import type { describeSend } from '../proof/sending.ts'
import type { Input, Store } from '../store.ts'
import { undoSelection } from '../imported.ts'
import { payloadFields } from './inputs.ts'

const declared = payloadFields('')
const longest = 1000, others = 10

/** The fields tools/list says an action takes. */
export const listedFields = (action: string) => declared[action] && Object.keys(declared[action].fields)

// Line breaks and direction marks can make a value read like a line of its own.
const visible = (text: string) => text.replace(/[\p{Cc}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]+/gu, ' ⏎ ')
// A page capture types into forms, sometimes a password. The page and the kept decision say only that it types.
function withoutSecrets(this: Input, key: string, value: unknown) {
  if (key === 'bytesBase64') return `a file, ${String(value).length} characters`
  return key === 'value' && this.type === 'fill' ? 'text, not shown here' : value
}
function shown(value: unknown) {
  const text = visible(typeof value === 'string' ? value
    : Array.isArray(value) && value.every(item => typeof item === 'string') ? value.join(', ') : JSON.stringify(value, withoutSecrets) ?? '')
  return text.length > longest ? `${text.slice(0, longest)}… (${text.length - longest} more characters not shown)` : text
}

/** Tells the person who decides what the call carries. Every value stands behind the name of its field, so nothing
 * an agent writes reads as a statement by Muslin. */
export async function approvalSummary(store: Store, action: string, input: Input, subject: { kind: string; id: string },
  mail?: Awaited<ReturnType<typeof describeSend>>): Promise<ApprovalSummary> {
  const fields = declared[action]?.fields ?? {}
  // A capture plan may be sent without its wrapper.
  const plan = input.plan === undefined ? fields.plan as { properties?: Input } | undefined : undefined
  const known = { ...fields, ...plan?.properties }, items = [action, subject.kind], extra: string[] = []
  for (const [name, value] of Object.entries(input)) {
    if (value === undefined || value === null) continue
    if (!Object.hasOwn(known, name)) extra.push(`${JSON.stringify(shown(name))}: ${JSON.stringify(shown(value))}`)
    // The decided record outlives the person, so their address stays out of it.
    else if (action === 'proof.erase' && name === 'email') items.push('email: given, not shown here')
    else if (name === 'archive') items.push('archive: given, not shown here')
    else if (action === 'archive.restore' && name === 'stops') items.push(`stops: a list not shown here, made at ${shown((value as Input).madeAt)}`)
    else if (name === 'bytesBase64') items.push(`${name}: a file, ${String(value).length} characters`)
    else items.push(`${name}: ${shown(value)}`)
  }
  if (action === 'proof.erase' && Array.isArray(input.recordIds)) items.push(`${input.recordIds.length} imported records of one person`)
  if (action === 'import.undo') items.push(`${(await undoSelection(store, input)).length} imported records today`)
  for (const field of extra.slice(0, others)) items.push(`The agent also sent a field this action does not list, ${field}`)
  if (extra.length > others) items.push(`${extra.length - others} more such fields`)
  // The owner also reads this on Today in their Business, so what it is and every word of the mail come first.
  if (mail) return { text: mail.text.split(/\r?\n/).map(visible).join('\n'), target: { id: subject.id, name: shown(mail.name) }, recipients: [shown(mail.to)], items: [mail.label, ...items] }
  if (action === 'proof.request.send' || action === 'rights.request') {
    const person = await store.db.prepare(`SELECT json_extract(specification,'$.participant.name') AS name,
      json_extract(specification,'$.participant.contact') AS contact FROM proof_requests WHERE id=? AND owner=?`)
      .bind(subject.id, store.actor).first<{ name: string; contact: string }>()
    if (person) return { target: { id: subject.id, name: shown(person.name) }, recipients: [shown(person.contact)], items }
  }
  if (action === 'delivery.send') {
    const saved = await store.db.prepare(`SELECT json_extract(body,'$.manifest.destination.id') AS destination,
      json_extract(body,'$.recipientId') AS recipient, json_extract(body,'$.manifest.cta.url') AS link FROM studio_delivery WHERE id=?`)
      .bind(subject.id).first<{ destination: string; recipient: string; link: string | null }>()
    if (saved) items.push(`Goes to ${shown(saved.destination)}`, `Recipient ${shown(saved.recipient)}`, ...saved.link ? [`Its link leads to ${shown(saved.link)}`] : [])
  }
  // A walkthrough is written in an earlier call that asks nobody, so its words and addresses are read here.
  if (action === 'placement.publish' && subject.kind === 'sequence') {
    const saved = await store.db.prepare("SELECT body FROM studio_records WHERE kind='sequence' AND id=?").bind(subject.id).first<{ body: string }>()
    const { title, cta, href, cuts, frameOrigins } = JSON.parse(saved?.body ?? '{}') as Input
    if (saved) items.push(`Walkthrough title: ${shown(title)}`, `Walkthrough button: ${shown(cta)}`, `Walkthrough button leads to: ${shown(href)}`,
      `Walkthrough versions: ${shown(cuts)}`, ...Array.isArray(frameOrigins) && frameOrigins.length ? [`Other sites that may show it: ${shown(frameOrigins)}`] : [])
  }
  return { target: { id: subject.id }, items }
}
