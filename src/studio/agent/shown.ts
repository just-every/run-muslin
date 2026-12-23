import type { ApprovalSummary } from '../../modules/agent-door/index.ts'
import type { describeSend } from '../proof/sending.ts'
import type { Input, Store } from '../store.ts'
import { contactKeys, giverAddresses, importStates } from '../import-consent.ts'
import { requestsOfOthers, undoSelection } from '../imported.ts'
import { hereAgain, newHere } from '../stops.ts'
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

/** How many of the records surely belong to the address. An agent may add others that only share a name. */
async function erasing(store: Store, email: unknown, recordIds: unknown[]) {
  const [address] = contactKeys(String(email ?? '')), chosen = new Set(recordIds)
  const picked = (await importStates(store)).filter(({ source }) => chosen.has(source.id))
  const unsure = picked.filter(({ source, permissions }) => !giverAddresses(source, permissions).includes(address)).length
  return unsure ? [`${chosen.size - unsure} imported records of this address`, `${unsure} more that may be another person's: only the name is the same, or this address answered for somebody else`]
    : [`${recordIds.length} imported records of one person`]
}

/** What a participant gave since they were asked, because all of it goes. */
async function answered(store: Store, requestId: string) {
  const row = await store.db.prepare(`SELECT (SELECT group_concat(outcome,', ') FROM (SELECT outcome FROM proof_answers WHERE request_id=?1 ORDER BY created_at)) AS outcomes,
    (SELECT count(DISTINCT p.id) FROM studio_records p JOIN studio_ingredients i ON i.record_id=p.id JOIN studio_custody_assets c ON c.asset_id=i.asset_id
      WHERE p.kind='placement' AND c.request_id=?1
        AND NOT EXISTS(SELECT 1 FROM studio_records r WHERE r.kind='removal' AND json_extract(r.body,'$.placementId')=p.id)) AS places`)
    .bind(requestId).first<{ outcomes: string | null; places: number }>()
  return row?.outcomes ? [`The participant answered: ${row.outcomes}`, `Pages, posts and downloads made from it: ${row.places}`] : []
}

const stopped = { withdrawals: 'withdrawn permissions', answersWithdrawn: 'withdrawals by customers', declined: 'requests declined', letters: 'uses refused by letter',
  closed: 'uses of customers\' pieces to close', closedLinks: 'private links to close', removals: 'placements taken down', sent: 'earlier mails to put on record', takenBack: 'lasting yeses to agents to end' }
/** A stop list also ends permissions and links for good, so the page says how much it would change here. */
async function stopsAgain(store: Store, list: Input) {
  const found = await newHere(store, list)
  const named = found ? Object.entries(stopped).flatMap(([name, words]) => found[name as keyof typeof stopped] ? [`${words} ${found[name as keyof typeof stopped]}`] : []) : []
  return named.length ? [`Also puts into force what is not so here today: ${named.join(', ')}`] : []
}

/** A stop list erases again what it names. It can come from anywhere, so the page says what it would take today. */
async function erasedAgain(store: Store, list: Input) {
  // An incomplete list is refused when the call runs, and erases nothing.
  if (!Array.isArray(list.erased) || !Array.isArray(list.erasedRequests)) return []
  const rows = (value: unknown[]) => value.filter((row): row is { id: string } => !!row && typeof (row as Input).id === 'string')
  const { present, targets } = await hereAgain(store, { erased: rows(list.erased), erasedRequests: rows(list.erasedRequests) }), records = (await targets()).length
  const answered = present.length ? await store.db.prepare('SELECT count(DISTINCT request_id) AS n FROM proof_answers WHERE request_id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(present)).first<{ n: number }>() : null
  return present.length || records ? [`Erases for good, over one or more calls: ${present.length} participant requests${answered?.n ? ` (${answered.n} answered)` : ''} and ${records} imported records or originals that are here today`] : []
}

/** What versions say, in the order given. A customer's own words stay out, because the decided record outlives the person. */
async function versions(store: Store, ids: unknown) {
  const { results } = await store.db.prepare(`SELECT json_extract(r.body,'$.custody') IS NOT NULL AS customer, json_extract(r.body,'$.custody.revision.id') AS part,
      json_extract(r.body,'$.custody.reviewReceiptId') IS NOT NULL AS checked, json_extract(r.body,'$.hook') AS headline,
      json_extract(r.body,'$.alt') AS description, json_extract(r.body,'$.cta') AS button
    FROM json_each(?) j JOIN studio_records r ON r.id=j.value AND r.kind='cut' ORDER BY j.key`)
    .bind(JSON.stringify((Array.isArray(ids) ? ids : [ids]).map(id => String(id).trim()))).all<{ customer: number; part: string | null; checked: number; headline: string; description: string; button: string }>()
  return results.map(({ customer, part, checked, headline, description, button }) => !customer ? { headline, description, button }
    : { headline: !part ? 'a contribution exactly as the customer gave it'
      : `a part of what the customer gave, chosen here${checked ? ' and checked by them' : ''}. Read it before you say yes: excerpt ${part}` })
}

/** Tells the person who decides what the call carries. Every value stands behind the name of its field, so nothing
 * an agent writes reads as a statement by Muslin. */
export async function approvalSummary(store: Store, action: string, input: Input, subject: { kind: string; id: string },
  mail?: Awaited<ReturnType<typeof describeSend>>): Promise<ApprovalSummary> {
  const fields = declared[action]?.fields ?? {}
  // A capture plan may be sent without its wrapper.
  const plan = input.plan === undefined ? fields.plan as { properties?: Input } | undefined : undefined
  const known = { ...fields, ...plan?.properties }, items = [action, subject.kind], extra: string[] = [], unlisted: string[] = []
  for (const [name, value] of Object.entries(input)) {
    if (value === undefined || value === null) continue
    if (!Object.hasOwn(known, name)) {
      unlisted.push(name)
      extra.push(`${JSON.stringify(shown(name))}: ${JSON.stringify(shown(value))}`)
    }
    // The decided record outlives the person, so their address stays out of it.
    else if (action === 'proof.erase' && name === 'email') items.push('email: given, not shown here')
    else if (name === 'archive') items.push('archive: given, not shown here')
    else if (action === 'archive.restore' && name === 'stops') items.push(`stops: a list not shown here, made at ${shown((value as Input).madeAt)}`)
    else if (name === 'bytesBase64') items.push(`${name}: a file, ${String(value).length} characters`)
    else items.push(`${name}: ${shown(value)}`)
  }
  if (action === 'proof.erase' && Array.isArray(input.recordIds)) items.push(...await erasing(store, input.email, input.recordIds))
  if (action === 'proof.erase' && typeof input.requestId === 'string') items.push(...await answered(store, input.requestId.trim()))
  if (action === 'archive.restore' && input.stops) items.push(...await erasedAgain(store, input.stops as Input), ...await stopsAgain(store, input.stops as Input))
  if (action === 'import.undo') items.push(`${(await undoSelection(store, input)).length} imported records today`)
  for (const field of extra.slice(0, others)) items.push(`The agent also sent a field this action does not list, ${field}`)
  if (extra.length > others) items.push(`${extra.length - others} more such fields: ${shown(unlisted.slice(others).map(name => JSON.stringify(visible(name).slice(0, 60))))}`)
  if (mail && (await requestsOfOthers(store, mail.to.trim().toLowerCase())).some(({ declined }) => declined)) items.push('This address declined a request from a colleague here, or took back everything they gave for it')
  // The owner also reads this on Today in their Business, so what it is and every word of the mail come first.
  if (mail) return { text: mail.text.split(/\r?\n/).map(visible).join('\n'), target: { id: subject.id, name: shown(mail.name) }, recipients: [shown(mail.to)], items: [mail.label, ...mail.again ? [mail.again] : [], ...items] }
  if (action === 'proof.request.send' || action === 'rights.request') {
    const person = await store.db.prepare(`SELECT json_extract(specification,'$.participant.name') AS name,
      json_extract(specification,'$.participant.contact') AS contact FROM proof_requests WHERE id=? AND owner=?`)
      .bind(subject.id, store.actor).first<{ name: string; contact: string }>()
    if (person) return { target: { id: subject.id, name: shown(person.name) }, recipients: [shown(person.contact)], items }
  }
  let version = ['placement.publish', 'placement.record'].includes(action) && subject.kind !== 'sequence' ? input.cutId : undefined
  if (action === 'delivery.send') {
    const saved = await store.db.prepare(`SELECT json_extract(body,'$.manifest.destination.id') AS destination, json_extract(body,'$.manifest.revisionId') AS version,
      json_extract(body,'$.recipientId') AS recipient, json_extract(body,'$.manifest.cta.url') AS link FROM studio_delivery WHERE id=?`)
      .bind(subject.id).first<{ destination: string; version: string; recipient: string; link: string | null }>()
    if (saved) items.push(`Goes to ${shown(saved.destination)}`, `Recipient ${shown(saved.recipient)}`, ...saved.link ? [`Its link leads to ${shown(saved.link)}`] : [], `Version: ${shown(saved.version)}`)
    version = saved?.version
  }
  // A version is made, and a walkthrough written, in an earlier call that asks nobody, so the words and addresses are read here.
  for (const { headline, description, button } of version == null ? [] : await versions(store, version))
    items.push(`Version headline: ${shown(headline)}`, ...button ? [`Version button: ${shown(button)}`] : [], ...description ? [`Version description: ${shown(description)}`] : [])
  if (action === 'placement.publish' && subject.kind === 'placement') {
    const link = await store.db.prepare(`SELECT json_extract(body,'$.destination') AS destination, json_extract(body,'$.controller') AS controller
      FROM studio_records WHERE kind='placement' AND id=?`).bind(subject.id).first<{ destination: string; controller: string }>()
    if (link) items.push(`Changes the link at: ${shown(link.destination)}`, `Looked after by: ${shown(link.controller)}`)
  }
  if (action === 'placement.publish' && subject.kind === 'sequence') {
    const saved = await store.db.prepare("SELECT body FROM studio_records WHERE kind='sequence' AND id=?").bind(subject.id).first<{ body: string }>()
    const { title, cta, href, cuts, frameOrigins } = JSON.parse(saved?.body ?? '{}') as Input
    if (saved) items.push(`Walkthrough title: ${shown(title)}`, `Walkthrough button: ${shown(cta)}`, `Walkthrough button leads to: ${shown(href)}`,
      `Walkthrough versions: ${shown(cuts)}`, ...(await versions(store, cuts)).map(({ headline }, at) => `Step ${at + 1} headline: ${shown(headline)}`),
      ...Array.isArray(frameOrigins) && frameOrigins.length ? [`Other sites that may show it: ${shown(frameOrigins)}`] : [])
  }
  return { target: { id: subject.id }, items }
}
