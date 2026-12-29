import type { ApprovalSummary } from '../../modules/agent-door/index.ts'
import { against } from '../proof/rights.ts'
import type { describeSend } from '../proof/sending.ts'
import { noesHere } from '../closed-uses.ts'
import { custodyGrants } from '../custody-rights.ts'
import { byCustomer } from '../proof/material.ts'
import type { Evidence } from '../proof/records.ts'
import type { Scope } from '../proof/terms.ts'
import type { Input, Store } from '../store.ts'
import { contactKeys, giverAddresses, importStates } from '../import-consent.ts'
import { requestsOfOthers, undoSelection } from '../imported.ts'
import { permissions } from '../permissions.ts'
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

const stopped = { withdrawals: 'withdrawn permissions', answersWithdrawn: 'withdrawals by customers', declined: 'requests declined', letters: 'uses refused by letter', dates: 'uses that end earlier',
  closed: 'uses of customers\' pieces to close', closedLinks: 'private links to close', removals: 'placements taken down', removalRequests: 'removal requests to put on record',
  sent: 'earlier mails to put on record', takenBack: 'lasting yeses to agents to end', cancelled: 'requests to customers to cancel', noMail: 'people who want no more mail' }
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
  const { present, targets, addressed } = await hereAgain(store, { erased: rows(list.erased), erasedRequests: rows(list.erasedRequests) })
  const [records, addresses] = (await Promise.all([targets(), addressed()])).map(found => found.length)
  const answered = present.length ? await store.db.prepare('SELECT count(DISTINCT request_id) AS n FROM proof_answers WHERE request_id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(present)).first<{ n: number }>() : null
  return present.length || records || addresses ? [`Erases for good, over one or more calls: ${present.length} participant requests${answered?.n ? ` (${answered.n} answered)` : ''} and ${records} imported records or originals that are here today`
    + (addresses ? `, and ${addresses} addresses of people who said stop. Their stop stays` : '')] : []
}

/** What versions say, in the order given. A customer's own words are named as such and not repeated. */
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

const until = (at: unknown) => typeof at === 'string' && at ? shown(at.slice(0, 16).replace('T', ' ')) + ' UTC' : 'they take it back'

/** A yes that came by mail or in a call, as the owner reads it before it counts: the words, the yes and how anybody knows of it. */
async function describeRecord(store: Store, input: Input) {
  const part = (value: unknown) => (value && typeof value === 'object' ? value : {}) as Input
  const authority = part(input.authority), scope = part(input.scope), about = part(input.subject)
  const person = await store.db.prepare(`SELECT json_extract(specification,'$.participant.name') AS name FROM proof_requests WHERE id=? AND owner=?`)
    .bind(String(input.requestId), store.actor).first<{ name: string }>()
  if (!person) return null
  const source = await store.db.prepare(`SELECT evidence FROM proof_sources WHERE id=? AND request_id=?`)
    .bind(String(about.id), String(input.requestId)).first<{ evidence: string }>()
  const from = part(source && JSON.parse(source.evidence))
  const { results: back } = await store.db.prepare(`SELECT w.choice, w.created_at AS at, a.evidence FROM proof_withdrawals w
    JOIN proof_answers a ON a.id=w.answer_id WHERE a.request_id=? ORDER BY w.created_at`).bind(String(input.requestId))
    .all<{ choice: string; at: number; evidence: string }>()
  const no = input.outcome !== 'granted', requestId = String(input.requestId), file = about.kind !== 'source'
  const evidence = { authority: { holder: String(authority.holder ?? ''), capacity: '', evidence: '' }, scope: scope as unknown as Scope, revision: (input.revision ?? null) as Evidence['revision'] }
  const { refused, back: taken, another } = no ? { refused: null, back: [], another: undefined }
    : await against(store.db, requestId, { kind: String(about.kind), id: String(about.id) }, evidence, noesHere(store.db))
  // What they took back on their page is told with its terms.
  const elsewhere = taken.filter(at => !back.some(row => row.at === at))
  // A photographer can say yes to a picture in the story of a customer, so neither is taken for the other.
  const who = file ? 'somebody' : 'a customer', what = file ? 'the file named below' : 'their words'
  const text = [
    no ? `An agent wants to write down that ${who} does not allow something.`
      : `An agent wants to write down that ${who} said yes. Your yes here makes it count, and ${what} can then go out as described. Check it against the mail, letter or call yourself.`,
    [(file ? 'For the story of: ' : 'Customer: ') + shown(person.name), file ? (about.kind === 'logo' ? 'The logo: ' : 'The picture or other file: ') + shown(about.id)
      : 'Their words: ' + (from.originalText ? shown(from.originalText) : 'a recording or file, or not on record'),
      (no ? 'What they said about its use: ' : 'What they allowed, as they wrote or said it: ') + shown(input.language ?? '')].join('\n'),
    ['How this is known: ' + shown(authority.evidence ?? 'not said'), 'Who gave it: ' + shown(authority.holder ?? 'not said'),
      ...from.sourceRef ? ['Where the words are kept: ' + shown(from.sourceRef)] : [],
      ...from.identityEvidence ? ['How the person was recognised: ' + shown(from.identityEvidence)] : []].join('\n'),
    ['Where: ' + shown(scope.channel ?? '') + ', ' + shown(scope.territory ?? ''), 'Shown by: ' + shown(scope.publisher ?? ''),
      'To whom: ' + shown(scope.audience ?? ''), 'What for: ' + shown(scope.purpose ?? ''), 'Named as: ' + shown(scope.attribution ?? ''),
      ...Array.isArray(scope.handoffs) ? ['Who else may get the file: ' + shown(scope.handoffs.join(', '))] : [],
      ...scope.disclosure ? ['Said beside it: ' + shown(scope.disclosure)] : [], ...no ? [] : ['Until: ' + until(scope.endsAt)]].join('\n'),
    ...(file && !byCustomer(evidence, String(person.name)) ? [] : back).map(({ at, choice, evidence }) => {
      const terms = (JSON.parse(evidence).choices as { id: string; language: string }[]).find(item => item.id === choice)
      return `This customer took something back on their own page on ${until(new Date(at).toISOString())}: ${terms ? shown(terms.language) : 'everything they gave'}. A yes from before that no longer counts.`
    }),
    ...elsewhere.map(at => `This customer took this use back in a mail or a call. It was closed here on ${until(new Date(at).toISOString())}. Say yes only if the words above are from after that.`),
    ...another ? [`This yes will not count. Only ${shown(another)} can say yes to their own words, and this record can end what they allowed before. Say no, and have your agent record a photographer or somebody else apart.`] : [],
    ...refused === 'final' ? ['This yes will not count. This person took back everything they gave for this request, and that is final for it. A yes from after that belongs to a new request.']
      : refused ? ['This yes will not count. This person said no after the date of these words, or in an imported record without a clear date.'] : [],
  ].join('\n\n')
  return { name: person.name, text }
}

/** Whose words a version shows and what its permission rests on. A person decides on that, and not on a version's ID. */
async function customerPiece(store: Store, cutId: string) {
  const row = await store.db.prepare(`SELECT c.body, json_extract(q.specification,'$.participant.name') AS name, g.evidence AS recorded FROM studio_records c
    JOIN proof_requests q ON q.id=json_extract(c.body,'$.custody.requestId') AND q.owner=c.actor
    LEFT JOIN proof_grants g ON g.id=json_extract(c.body,'$.custody.choiceId') AND g.request_id=q.id
    WHERE c.id=? AND c.kind='cut' AND c.actor=?`).bind(cutId, store.actor).first<{ body: string; name: string; recorded: string | null }>()
  if (!row) return []
  const cut = JSON.parse(row.body) as { alt: string; format: string; disclosure: string; use: Record<string, string>; grantIds: string[] }
  const grant = (await permissions(store, (JSON.parse(row.body).use.assetIds as string[])[0])).find(item => cut.grantIds.includes(item.id))
  return [`Words of the customer ${shown(row.name)}`, ...grant?.attribution ? [`Named as: ${shown(grant.attribution)}`] : [], ...cut.format === 'contribution' ? [] : [`On the picture: ${shown(cut.alt)}`],
    row.recorded ? `Their yes was not given on their page. It was recorded from: ${shown(JSON.parse(row.recorded).authority.evidence)}` : 'Their yes was given on their own page',
    `Allowed for ${shown(cut.use.channel)}, ${shown(cut.use.audience)}, for ${shown(cut.use.purpose)}, until ${until(grant?.endsAt)}`]
}

/** The words, picture or file a permission is about. */
const original = async (store: Store, grantId: string) => (await custodyGrants(store)).find(grant => grant.id === grantId)?.assetId
  ?? (await store.db.prepare("SELECT json_extract(body,'$.assetId') AS id FROM studio_records WHERE id=? AND kind='grant'").bind(grantId).first<{ id: string }>())?.id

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
  // A permission's own ID leads to nobody. With the original it is about, this call goes when that is erased.
  if (action === 'rights.record_withdrawal') {
    const about = await original(store, String(input.grantId))
    if (about) items.push(`Original: ${shown(about)}`)
  }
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
  if (action === 'rights.record_evidence' && input.requestId) {
    const yes = await describeRecord(store, input)
    if (yes) return { text: yes.text, target: { id: subject.id, name: shown(yes.name) }, items }
  }
  let version = ['placement.publish', 'placement.record'].includes(action) && subject.kind !== 'sequence' ? input.cutId : undefined
  if (action === 'delivery.send') {
    const saved = await store.db.prepare(`SELECT json_extract(body,'$.manifest.destination.id') AS destination, json_extract(body,'$.manifest.revisionId') AS version,
      json_extract(body,'$.recipientId') AS recipient, json_extract(body,'$.manifest.cta.url') AS link FROM studio_delivery WHERE id=?`)
      .bind(subject.id).first<{ destination: string; version: string; recipient: string; link: string | null }>()
    if (saved) items.push(`Goes to ${shown(saved.destination)}`, `Recipient ${shown(saved.recipient)}`, ...saved.link ? [`Its link leads to ${shown(saved.link)}`] : [], `Version: ${shown(saved.version)}`)
    version = saved?.version
  }
  if (typeof version === 'string') items.push(...await customerPiece(store, version.trim()))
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
