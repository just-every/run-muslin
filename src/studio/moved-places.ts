import { contactKeys, fromCustomer, noByAddress, standing, type importStates } from './import-consent.ts'
import { lastWords, permissionOf, requestsByContact } from './imported.ts'
import { lastDay, line, short } from './notice-words.ts'
import { instant } from './rights/grant.ts'
import type { Store } from './store.ts'

type States = Awaited<ReturnType<typeof importStates>>
type Moved = { place: string; lastDay: string }
const day = (at: string) => new Date(at).toISOString().slice(0, 10)
export const until = (endsAt?: string | null) => endsAt ? lastDay(new Date(instant(endsAt)).toISOString()) : 'no end date'
/** The places of one record where it can still be seen, as far as anybody noted. */
const live = ({ source }: States[number]) => source.uses.filter(({ observedState }) => !['removed', 'expired'].includes(observedState))

// Only a heading that says somebody looks after it. An owner, an author or a contact can be anybody.
const caretaker = /^((who )?looks after( (it|this|the))?( (page|place|placement|copy|website))?|((page|place|placement|copy|website) )?looked after by|(page|place|placement|copy|website) (custodian|caretaker|maintainer|managed by|maintained by))$/
const heading = (column: string) => column.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const blank = /^[^\p{L}\p{N}]*(unknown|not known|n[^\p{L}\p{N}]a|none|nobody|no ?one|tbd|tbc)?[^\p{L}\p{N}]*$/iu
/** Who looks after the places of a record. A known use has no field for it, so only a column of the old export can say.
 *  Whoever may read the record may read its columns: only customer records have any. */
function looksAfter({ otherColumns, source: { product }, uses }: States[number]['source']) {
  const named = otherColumns?.values.filter(({ column, value }) => caretaker.test(heading(column)) && !blank.test(value)) ?? []
  // Nobody stands in for them: not the person who gave it, not whoever holds its rights, not the old tool.
  if (!named.length) return { who: { looksAfter: 'not known' }, ask: ` Muslin cannot tell from the old record who looks after this place. Do not take \`who\` or \`from\` for them: ask the person you work for who runs it.${
    otherColumns ? ' asset.search with imported:true and this recordId as query shows its other columns.' : ''}` }
  const said = [...new Set(named.map(({ value }) => short(line(value))))].join('; ')
  return { who: { looksAfter: said, looksAfterFrom: `${named.map(({ column }) => `“${short(line(column))}”`).join(', ')} in the ${product} export of ${day(otherColumns!.asOf)}. ${
    uses.length > 1 ? `It is said once for the ${uses.length} places of this record, so ask them whether this one is theirs.` : 'Nobody has checked here that it still holds.'}` }, ask: '' }
}

/** Where something of one person can still be seen that came along from another tool. */
export function movedPlacesOf(states: States, contact: string) {
  const theirs = new Set(contactKeys(contact))
  return [...new Set(states.filter(({ source }) => contactKeys(source.contributor?.email ?? '').some(key => theirs.has(key))).flatMap(live).map(({ destination }) => line(destination)))]
}

/** Places that came along from another tool. What the old records say is told as such and never allows a new use here. */
export async function movedPlaces(store: Store, states: States, { origins, source: readable, now }: { origins: Map<string, string>; source: boolean; now: string }) {
  const refusals = noByAddress(states), [requests, heard] = await Promise.all([requestsByContact(store), lastWords(store)])
  const down: object[] = [], unclear: object[] = [], shown: { endsAt: string | null; item: Moved }[] = [], unplaced = { oldYes: 0, saidNo: 0, noAnswer: 0 }
  const over = ({ scope }: { scope?: { endsAt?: string | null } | null }) => !!scope?.endsAt && instant(scope.endsAt) <= instant(now)
  let withheld = 0
  for (const state of states) {
    const { source } = state, uses = live(state)
    if (fromCustomer(source) && !readable) { withheld += uses.length; continue }
    const email = source.contributor?.email, said = permissionOf(state, origins.get('import:' + source.id) === 'company', now)
    // What they said here since counts for the old yes too: on a page of any request to them, in a letter or in a call.
    const last = email ? await heard(email) : null
    const no = ['withdrawn', 'declined'].includes(said) || !!email && contactKeys(email).some(key => refusals.has(key)) || last?.no === 'no'
    if (!uses.length) {
      if (no) unplaced.saidNo++
      else if (['documented', 'incomplete', 'not-started', 'unmatched-source'].includes(said)) unplaced.oldYes++
      else if (said === 'unknown') unplaced.noAnswer++
      continue
    }
    const old = standing(state.permissions).filter(entry => entry.action === 'publication'), yes = old.filter(({ decision }) => decision === 'allowed')
    const days = (entries: typeof yes) => entries.flatMap(({ scope }) => scope?.endsAt ? [scope.endsAt] : []).sort()
    const [next] = days(yes.filter(entry => !over(entry))), ended = days(yes).at(-1), partly = yes.some(over)
    const [refused] = [...old.flatMap(({ decision, recordedAt }) => ['declined', 'withdrawn'].includes(decision) && recordedAt ? [recordedAt] : []),
      ...last?.no === 'no' ? [new Date(last.at).toISOString()] : []].sort()
    const { choice, terms, date } = source.legacyConsent ?? {}
    // The old yes in its own words, so that somebody can compare it with the place. They can hold an address or a price.
    const words = [...yes.map(entry => ({ ...entry.scope?.channel && { use: entry.scope.channel }, ...entry.terms && { terms: short(line(entry.terms), 300) }, ...over(entry) && { overSince: until(entry.scope!.endsAt) } })),
      ...choice ? [{ choice: short(line(choice), 100), ...terms && { terms: short(line(terms), 300) }, ...date && { date: line(date) } }] : []]
    const compare = words.length ? { check: 'Nobody has compared this place with the old yes. If that yes was for another use, take it down or ask again.',
      ...readable ? { oldPermission: words } : { oldPermissionNeeds: 'studio:evidence:source' } } : {}
    const { who: caring, ask } = looksAfter(source)
    const here = email ? requests(email).map(({ requestId, state }) => ({ requestId, state })) : []
    for (const use of uses) {
      const about = { place: line(use.destination), what: short(line(source.title ?? source.text ?? source.source.sourceId)), who: source.contributor?.name ?? (said === 'company' ? 'your own company' : 'nobody on record'),
        from: source.source.product, recordId: source.id, seen: use.observedState === 'unknown' ? 'Nobody has noted what is there now. Open it and look.' : `${use.observedState}${use.observedAt ? ' on ' + day(use.observedAt) : ''}`,
        ...here.length && { askedHere: here }, ...caring }
      const remove = `Take it down there, or have whoever looks after it do so.${ask} Then note it: import the same record again, with this use as removed.`
      if (no) down.push({ ...about, why: said === 'withdrawn' ? 'taken back' : 'they said no', ...refused && { since: day(refused) }, next: remove })
      else if (said === 'expired') down.push({ ...about, why: 'its last day is over', ...ended && { lastDay: until(ended) }, next: remove })
      else if (['documented', 'company'].includes(said) && last?.no !== 'less' && !partly) shown.push({ endsAt: next ?? null, item: { ...about, lastDay: until(next), ...compare } })
      else unclear.push({ ...about, why: last?.no === 'less' ? 'they asked here to allow less' : partly ? 'one of their old yeses is over, and it can be the one for this place'
        : words.length ? 'an old yes is on record, but not everything it covers' : 'no yes is on record', ...next && { lastDay: until(next) }, ...compare,
        next: (here.length ? 'Read the request made here.' : 'Ask this person with proof.request.prepare, or take it down.') + ask })
    }
  }
  return { down, unclear, shown, unplaced, withheld }
}
