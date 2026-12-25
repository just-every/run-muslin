import { contactKeys, fromCustomer, noByAddress, standing, type importStates } from './import-consent.ts'
import { permissionOf, requestsByContact } from './imported.ts'
import { lastDay, line, short } from './notice-words.ts'
import { instant } from './rights/grant.ts'
import type { Store } from './store.ts'

type Moved = { place: string; lastDay: string }
const day = (at: string) => new Date(at).toISOString().slice(0, 10)
export const until = (endsAt?: string | null) => endsAt ? lastDay(new Date(instant(endsAt)).toISOString()) : 'no end date'

/** Places that came along from another tool. What the old records say is told as such and never allows a new use here. */
export async function movedPlaces(store: Store, states: Awaited<ReturnType<typeof importStates>>,
  { origins, source: readable, now }: { origins: Map<string, string>; source: boolean; now: string }) {
  const refusals = noByAddress(states), requests = await requestsByContact(store)
  const down: object[] = [], unclear: object[] = [], shown: { endsAt: string | null; item: Moved }[] = [], unplaced = { oldYes: 0, saidNo: 0, noAnswer: 0 }
  let withheld = 0
  for (const state of states) {
    const { source } = state, uses = source.uses.filter(({ observedState }) => !['removed', 'expired'].includes(observedState))
    if (fromCustomer(source) && !readable) { withheld += uses.length; continue }
    const email = source.contributor?.email, said = permissionOf(state, origins.get('import:' + source.id) === 'company', now)
    const no = ['withdrawn', 'declined'].includes(said) || !!email && contactKeys(email).some(key => refusals.has(key))
    if (!uses.length) {
      if (no) unplaced.saidNo++
      else if (['documented', 'incomplete', 'not-started', 'unmatched-source'].includes(said)) unplaced.oldYes++
      else if (said === 'unknown') unplaced.noAnswer++
      continue
    }
    const old = standing(state.permissions).filter(entry => entry.action === 'publication'), yes = old.filter(({ decision }) => decision === 'allowed')
    const ends = yes.flatMap(({ scope }) => scope?.endsAt ? [scope.endsAt] : []).sort()
    const refused = old.flatMap(({ decision, recordedAt }) => ['declined', 'withdrawn'].includes(decision) && recordedAt ? [recordedAt] : []).sort()[0]
    const { choice, terms, date } = source.legacyConsent ?? {}
    // The old yes in its own words, so that somebody can compare it with the place.
    const words = [...yes.map(({ scope, terms }) => ({ ...scope?.channel && { use: scope.channel }, ...terms && { terms: short(line(terms), 300) } })),
      ...choice ? [{ choice: short(line(choice), 100), ...terms && { terms: short(line(terms), 300) }, ...date && { date: line(date) } }] : []]
    const compare = words.length ? { check: 'Nobody has compared this place with the old yes. If that yes was for another use, take it down or ask again.', oldPermission: words } : {}
    const here = email ? requests(email).map(({ requestId, state }) => ({ requestId, state })) : []
    for (const use of uses) {
      const about = { place: line(use.destination), what: short(line(source.title ?? source.text ?? source.source.sourceId)), who: source.contributor?.name ?? (said === 'company' ? 'your own company' : 'nobody on record'),
        from: source.source.product, recordId: source.id, seen: use.observedState === 'unknown' ? 'Nobody has noted what is there now. Open it and look.' : `${use.observedState}${use.observedAt ? ' on ' + day(use.observedAt) : ''}`,
        ...here.length && { askedHere: here } }
      const next = 'Take it down there, or have whoever looks after it do so, then import the use again as removed.'
      if (no) down.push({ ...about, why: said === 'withdrawn' ? 'taken back' : 'they said no', ...refused && { since: day(refused) }, next })
      else if (said === 'expired') down.push({ ...about, why: 'its last day is over', ...ends.length && { lastDay: until(ends.at(-1)) }, next })
      else if (['documented', 'company'].includes(said)) shown.push({ endsAt: ends[0] ?? null, item: { ...about, lastDay: until(ends[0]), ...compare } })
      else unclear.push({ ...about, why: words.length ? 'an old yes is on record, but not everything it covers' : 'no yes is on record', ...ends.length && { lastDay: until(ends[0]) }, ...compare,
        next: here.length ? 'Read the request made here.' : 'Ask this person with proof.request.prepare, or take it down.' })
    }
  }
  return { down, unclear, shown, unplaced, withheld }
}
