import { isOwner } from './access.ts'
import { agentAdmission } from './agent/native.ts'
import { trace } from './cuts.ts'
import { usesGiven } from './endings.ts'
import { importStates } from './import-consent.ts'
import { left } from './left-links.ts'
import { search } from './library/index.ts'
import { firstLoss } from './managed.ts'
import { movedPlaces, until } from './moved-places.ts'
import { namesOf, placeToCheck } from './named-places.ts'
import { called, line, piece, type NamedCut } from './notice-words.ts'
import { answersOf, day, givenAt, takenBack, writtenDown } from './overview-people.ts'
import { companyUses, customerUses, reaches, requestOf } from './overview-uses.ts'
import { permissions } from './permissions.ts'
import { instant } from './rights/grant.ts'
import { Refusal, type Input, type Store } from './store.ts'
import { studioTours } from './tours.ts'
import { ended, nextStep } from './withdrawals.ts'

const DAY = 86_400_000, PAGE = 100
export type Copy = Awaited<ReturnType<typeof trace>>[number]
export type Grants = Awaited<ReturnType<typeof permissions>>
export type Request = { id: string; owner: string; specification: string; colleague: string | null; mine: number }
export type Person = (requestId: string) => { who: string; requestId?: string }
export type Holder = (grant: Grants[number]) => string

function asked(input: Input) {
  const since = input.since == null ? Date.now() - 7 * DAY : instant(String(input.since)), days = input.days ?? 30, offset = input.offset ?? 0
  if (!Number.isFinite(since)) throw new Refusal('Check since: a day such as 2027-01-08, or a UTC time')
  if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 366) throw new Refusal('Check days: a whole number from 1 to 366')
  if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0) throw new Refusal('Check offset: nextOffset from the last page')
  return { since: new Date(since).toISOString(), end: new Date(Date.now() + days * DAY).toISOString(), offset }
}

/** Why a copy may not be shown any more, and since which day. */
function whyDown(copy: Copy, grants: Grants, now: string) {
  const back = grants.flatMap(grant => grant.withdrawals.filter(row => reaches(row, copy.channel) && row.at <= now).map(({ at }) => at)).sort()[0]
  if (back) return { why: 'taken back', since: day(back) }
  const over = grants.flatMap(({ endsAt }) => endsAt && instant(endsAt) <= instant(now) ? [endsAt] : []).sort().at(-1)
  if (over) return { why: 'its last day is over', lastDay: until(over) }
  return { why: copy.reasons.length ? 'no permission on record covers it' : 'somebody was asked to take it down and has not confirmed' }
}

/** One answer to “What may we show, what is new, and what must come down?”: every place on record with who allowed it and
 *  until when, every use somebody allows that nothing shows yet, and what changed since a day. It reads and changes nothing. */
export async function overview(store: Store, input: Input, origin: string) {
  const { since, end, offset } = asked(input), now = new Date().toISOString()
  const scopes = agentAdmission(input)?.scopes, may = (kind: string) => !scopes || scopes.includes('studio:evidence:' + kind)
  // The same scopes that open who answered and what they wrote.
  const named = may('response') || may('source'), traced = named || may('status') || may('rights')
  // As in grant.find, an agent reads the permissions its own sponsor wrote down.
  const holders = may('grant') || may('rights'), written = (grant: Grants[number]) => !scopes || grant.actor === store.actor
  const holder: Holder = grant => !written(grant) ? 'a rights holder a colleague wrote down' : holders ? grant.holder : 'a rights holder'
  const [grants, cuts, assets, states, requests, owns] = await Promise.all([
    permissions(store), store.all<NamedCut>('cut'), search(store.db), importStates(store),
    // An operator reads only the customers they asked, and the owner also those of a colleague who has gone.
    store.db.prepare(`SELECT r.id, r.owner, r.specification, (SELECT display_name FROM oa_operators WHERE id=r.owner) AS colleague, r.owner=?1 OR ${left} AS mine
      FROM proof_requests r ORDER BY r.created_at DESC, r.rowid DESC`).bind(store.actor).all<Request>().then(found => found.results), isOwner(store),
  ])
  const [copies, tours] = await Promise.all([trace(store, undefined, grants), studioTours(store)])
  const byGrant = new Map(grants.map(grant => [grant.id, grant])), byCut = new Map(cuts.map(cut => [cut.id, cut])), byAsset = new Map(assets.map(asset => [asset.id, asset]))
  // A direct picture can outlive its page. Only the release's ordered IDs
  // identify its steps, even if a standalone link has an identical label.
  const byId = new Map(copies.map(copy => [copy.id, copy]))
  const steps = new Map(tours.flatMap(({ sequenceId, url, destination, controller, parts, cuts }) => {
    const complete = parts.length === cuts.length && new Set(parts).size === parts.length
    const allStepsAvailable = complete && parts.every((id, i) => {
      const p = byId.get(id), cut = byCut.get(cuts[i])
      return p?.kind === 'managed' && p.controller === controller && p.status === 'available' &&
        cut && p.cutId === cut.id && p.digest === cut.digest && JSON.stringify(p.grantIds) === JSON.stringify(cut.grantIds)
    })
    const page = { sequenceId, url: new URL(url, origin).href, allStepsAvailable }
    return parts.map((id, i) => [id, { destination, walkthrough: { ...page, step: i + 1 } }] as const)
  }))
  const readable = (row?: Request) => !!row && (row.owner === store.actor || !!owns && !!row.mine)
  const byRequest = new Map(requests.map(row => [row.id, row])), own = requests.filter(readable)

  const person: Person = requestId => {
    const row = byRequest.get(requestId)
    if (!row) return { who: 'a customer who is no longer on record' }
    if (!readable(row)) return { who: `a customer asked by ${row.colleague ?? 'a colleague'}` }
    return { who: named ? called(JSON.parse(row.specification).participant) : 'a customer', ...traced && { requestId } }
  }
  const boundTo = (copy: Copy) => copy.grantIds.flatMap(id => byGrant.get(id) ?? [])
  function described(copy: Copy) {
    const bound = boundTo(copy), cut = byCut.get(copy.cutId)
    const step = steps.get(copy.id)
    const [customer] = [...bound.map(requestOf), (cut?.custody as { requestId?: string } | undefined)?.requestId].filter(id => !!id) as string[]
    return {
      place: line(step?.destination ?? copy.destination), url: copy.url && new URL(copy.url, origin).href, use: copy.channel, purpose: copy.use.purpose,
      ...copy.kind === 'managed' && { audience: copy.use.audience, territory: copy.use.territory },
      ...step && { walkthrough: step.walkthrough },
      what: customer && !(named && readable(byRequest.get(customer))) ? 'Words of a customer' : piece(cut),
      ...customer ? person(customer) : { who: [...new Set(bound.map(holder))].join(', ') || 'nobody on record' },
      looksAfter: copy.controller, placementId: copy.id, ...copy.deliveryId && { deliveryId: copy.deliveryId },
    }
  }

  /** What a permission lists is part of its terms, so it takes the scope that opens grant.find. */
  function listed(grants: Grants) {
    const theirs = grants.filter(grant => 'custody' in grant ? readable(byRequest.get(grant.custody.requestId)) : written(grant)).flatMap(namesOf)
    return !theirs.length ? {} : may('grant') ? { permissionNames: theirs } : { permissionNamesNeed: 'studio:evidence:grant' }
  }

  // A delivery that was only prepared, or that the controller does not have, shows nothing.
  const placed = copies.filter(({ status }) => !['removed', 'prepared', 'absent'].includes(status)).map(copy => {
    const bound = boundTo(copy), down = ended.includes(copy.status), endsAt = down ? null : firstLoss(bound, copy.use, instant(now), Infinity)?.until ?? null
    const doubt = down ? null : placeToCheck(copy, bound, now)
    return { copy, down, unclear: !!doubt?.unclear, endsAt, item: { ...described(copy), recordedOn: day(copy.createdAt),
      // Muslin closes its own links. What stands elsewhere is up until somebody takes it down.
      ...down ? { ...whyDown(copy, bound, now), now: copy.kind === 'managed' ? 'Muslin closed it. Its code is still on the page' : 'still up as far as Muslin knows', next: nextStep(copy) }
        : { lastDay: until(endsAt), state: copy.status, ...doubt && { ...doubt.says, ...listed(doubt.grants) } } } }
  })

  const [old, page, answers, letters] = await Promise.all([
    movedPlaces(store, states, { origins: new Map(assets.map(asset => [asset.source, asset.origin])), source: may('source'), now }),
    usesGiven(store, own), answersOf(store, own), writtenDown(store, own, person),
  ])
  const times = await givenAt(store, page.flatMap(({ given }) => given.map(({ givenBy }) => givenBy)))
  const shownAt = (fits: (copy: Copy) => boolean) => [...new Set(placed.filter(({ copy, down }) => !down && fits(copy)).map(({ item }) => item.place))]
  const allowed = [...customerUses(page, { now, times, person, shownAt, bound: boundTo }),
    ...companyUses(grants, { now, written, holder, holders, original: assetId => byAsset.get(assetId)?.name, shownAt })]
  const standing = new Set(page.flatMap(({ requestId, given }) => given.some(({ scope }) => !scope.endsAt || scope.endsAt > now) ? [requestId] : []))
  const allowNothing = own.flatMap(({ id }) => {
    const answer = answers.get(id), letter = letters.states.get(id)
    if (standing.has(id) || !answer && (!letter || letter === 'waits')) return []
    return [{ ...person(id), said: answer?.outcome === 'declined' ? 'no' : answer ? 'words, and allows no use today' : letter === 'no' ? 'no, by mail or in a call' : 'yes, by mail or in a call, and that is over' }]
  })

  const soon = (endsAt?: string | null) => !!endsAt && instant(endsAt) <= instant(end), lately = (endsAt?: string | null) => !!endsAt && instant(endsAt) >= instant(since) && instant(endsAt) <= instant(now)
  const mustComeDown = [...placed.filter(({ down }) => down).map(({ item }) => item), ...old.down]
  const endsSoon = [
    ...placed.filter(({ endsAt }) => soon(endsAt)).map(({ endsAt, item }) => ({ endsAt: endsAt!, item: item as object })),
    ...old.shown.filter(({ endsAt }) => soon(endsAt)).map(({ endsAt, item }) => ({ endsAt: endsAt!, item: item as object })),
    ...allowed.flatMap(({ uses, ...whose }) => uses.filter(({ endsAt, shownAt }) => soon(endsAt) && !shownAt.length)
      .map(({ endsAt, use, purpose, lastDay }) => ({ endsAt: endsAt!, item: { ...whose, use, purpose, lastDay, place: 'nowhere yet' } }))),
  ].sort((a, b) => instant(a.endsAt) - instant(b.endsAt)).map(({ item }) => item)
  // A permission runs for these, and the places it names are others. Nobody can call them allowed before somebody has looked.
  const unclear = [...placed.filter(row => row.unclear).map(({ item }) => item), ...old.unclear]
  const shown = [...placed.filter(row => !row.down && !row.unclear).map(({ item }) => item), ...old.shown.map(({ item }) => item)].sort((a, b) => a.place.localeCompare(b.place))
  const mayShow = allowed.map(({ uses, ...whose }) => ({ ...whose, uses: uses.map(({ endsAt: _endsAt, given, ...use }) => ({ ...use, given: given && day(given) })) }))
  const others = new Map<string, number>()
  for (const row of requests) if (!readable(row)) others.set(row.colleague ?? 'a colleague', (others.get(row.colleague ?? 'a colleague') ?? 0) + 1)
  const theirGrants = grants.filter(grant => !('custody' in grant) && !written(grant)).length
  const part = <T>(rows: T[]) => rows.slice(offset, offset + PAGE), more = offset + PAGE < Math.max(shown.length, mayShow.length, allowNothing.length)
  return {
    asOf: now, newSince: since, endsSoonUntil: day(end),
    counts: { mustComeDown: mustComeDown.length, endsSoon: endsSoon.length, unclear: unclear.length, shown: shown.length, mayShow: mayShow.length,
      usesShownNowhere: mayShow.flatMap(({ uses }) => uses).filter(use => !use.shownAt.length).length, allowNothing: allowNothing.length },
    mustComeDown, endsSoon, unclear, shown: part(shown), mayShow: part(mayShow), allowNothing: part(allowNothing), ...more && { nextOffset: offset + PAGE },
    new: {
      answers: [...answers].filter(([, { at }]) => at >= since).map(([requestId, { outcome, at }]) => ({ ...person(requestId), outcome, on: day(at) })),
      permissions: allowed.flatMap(({ uses, ...whose }) => uses.filter(({ given }) => given && given >= since).map(({ use, lastDay }) => ({ ...whose, use, lastDay }))),
      places: placed.filter(({ copy, down }) => copy.createdAt >= since && !down).map(({ item: { place, use, who } }) => ({ place, use, who })),
      takenBack: await takenBack(store, own, grants, since, person, holder, named || holders),
      ended: [...page.flatMap(({ requestId, given }) => given.filter(({ scope }) => lately(scope.endsAt)).map(({ scope }) => ({ ...person(requestId), use: scope.channel, lastDay: until(scope.endsAt) }))),
        ...grants.filter(grant => !('custody' in grant) && written(grant) && lately(grant.endsAt)).map(grant => ({ who: holder(grant), use: grant.channels.join(', '), lastDay: until(grant.endsAt) }))],
    },
    ...traced && letters.waiting.length && { waitsForOwner: letters.waiting },
    ...Object.values(old.unplaced).some(count => count) && { movedInAndShownNowhere: { ...old.unplaced, next: 'An old yes allows nothing new here. asset.search with imported:true and permission lists these people. Ask those with an old yes first.' } },
    ...others.size && { askedByColleagues: [...others].map(([colleague, requests]) => ({ colleague, requests })), theirs: 'What these customers allow is read by the colleague who asked them. The places that show it are in this answer.' },
    ...theirGrants && { permissionsOfColleagues: theirGrants, toReadThem: 'A colleague wrote down these permissions of photographers and others. Their own agent reads them, or a person in the studio.' },
    ...old.withheld && { withheld: old.withheld, withheldNeeds: 'studio:evidence:source' }, ...!named && { namesNeed: 'studio:evidence:response' }, ...!holders && { holdersNeed: 'studio:evidence:grant' },
    knows: 'Muslin knows only the places that were recorded in it. Ask whether anybody remembers another one.',
  }
}
