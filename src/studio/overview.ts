import { isOwner } from './access.ts'
import { agentAdmission } from './agent/native.ts'
import { noesHere } from './closed-uses.ts'
import { trace } from './cuts.ts'
import { usesGiven } from './endings.ts'
import { importStates } from './import-consent.ts'
import { left } from './left-links.ts'
import { search } from './library/index.ts'
import { firstLoss } from './managed.ts'
import { movedPlaces, until } from './moved-places.ts'
import { called, line, piece, type NamedCut } from './notice-words.ts'
import { permissions } from './permissions.ts'
import { plainPlace } from './place-name.ts'
import { recordedFor, waits, writtenYes } from './proof/rights.ts'
import { dimensions, instant } from './rights/grant.ts'
import { Refusal, type Input, type Store } from './store.ts'
import { ended, nextStep, withdrawals } from './withdrawals.ts'

const DAY = 86_400_000, PAGE = 100
type Copy = Awaited<ReturnType<typeof trace>>[number]
type Grants = Awaited<ReturnType<typeof permissions>>
type Request = { id: string; owner: string; specification: string; colleague: string | null; mine: number }
type Person = (requestId: string) => { who: string; requestId?: string }
type Holder = (grant: Grants[number]) => string

const day = (at: string) => new Date(at).toISOString().slice(0, 10)
const requestOf = (grant: Grants[number]) => 'custody' in grant ? grant.custody.requestId : null
const reaches = ({ channel }: { channel: string }, use: string) => channel === '*' || channel === use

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
export async function overview(store: Store, input: Input) {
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
  const copies = await trace(store, undefined, grants)
  const byGrant = new Map(grants.map(grant => [grant.id, grant])), byCut = new Map(cuts.map(cut => [cut.id, cut])), byAsset = new Map(assets.map(asset => [asset.id, asset]))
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
    const [customer] = [...bound.map(requestOf), (cut?.custody as { requestId?: string } | undefined)?.requestId].filter(id => !!id) as string[]
    return {
      place: line(plainPlace(copy.destination)), url: copy.url, use: copy.channel, purpose: copy.use.purpose,
      what: customer && !(named && readable(byRequest.get(customer))) ? 'Words of a customer' : piece(cut),
      ...customer ? person(customer) : { who: [...new Set(bound.map(holder))].join(', ') || 'nobody on record' },
      looksAfter: copy.controller, placementId: copy.id, ...copy.deliveryId && { deliveryId: copy.deliveryId },
    }
  }

  // A delivery that was only prepared, or that the controller does not have, shows nothing.
  const placed = copies.filter(({ status }) => !['removed', 'prepared', 'absent'].includes(status)).map(copy => {
    const bound = boundTo(copy), down = ended.includes(copy.status), endsAt = down ? null : firstLoss(bound, copy.use, instant(now), Infinity)?.until ?? null
    return { copy, down, endsAt, item: { ...described(copy), recordedOn: day(copy.createdAt),
      // Muslin closes its own links. What stands elsewhere is up until somebody takes it down.
      ...down ? { ...whyDown(copy, bound, now), now: copy.kind === 'managed' ? 'Muslin closed it. Its code is still on the page' : 'still up as far as Muslin knows', next: nextStep(copy) }
        : { lastDay: until(endsAt), state: copy.status } } }
  })

  const old = await movedPlaces(store, states, { origins: new Map(assets.map(asset => [asset.source, asset.origin])), source: may('source'), now })
  const page = await usesGiven(store, own), answers = await answersOf(store, own), times = await givenAt(store, page.flatMap(({ given }) => given.map(({ givenBy }) => givenBy)))
  const shownAt = (fits: (copy: Copy) => boolean) => [...new Set(placed.filter(({ copy, down }) => !down && fits(copy)).map(({ item }) => item.place))]
  const customers = page.flatMap(({ requestId, given }) => {
    const uses = given.filter(({ scope }) => !scope.endsAt || scope.endsAt > now).map(({ scope, givenBy }) => ({
      use: scope.channel, purpose: scope.purpose, territory: scope.territory, lastDay: until(scope.endsAt), endsAt: scope.endsAt, given: times.get(givenBy) ?? null,
      ...scope.startsAt && scope.startsAt > now && { notBefore: day(scope.startsAt) },
      ...given.some(other => other.scope !== scope && dimensions.every(([one]) => other.scope[one] === scope[one]) && scope.endsAt && (!other.scope.endsAt || other.scope.endsAt > scope.endsAt)) && { allowedForLonger: true },
      shownAt: shownAt(copy => boundTo(copy).some(grant => requestOf(grant) === requestId) && dimensions.every(([one]) => copy.use[one] === scope[one])),
    }))
    return uses.length ? [{ ...person(requestId), uses }] : []
  })
  const company = grants.flatMap(grant => {
    if ('custody' in grant || !written(grant)) return []
    const channels = grant.channels.filter(channel => !grant.withdrawals.some(row => reaches(row, channel)))
    if (!channels.length || grant.endsAt && instant(grant.endsAt) <= instant(now)) return []
    return [{ who: holder(grant), ...holders && { original: byAsset.get(grant.assetId)?.name, grantId: grant.id }, assetId: grant.assetId, uses: channels.map(channel => ({
      use: channel, purpose: grant.purposes.join(', '), territory: grant.territories.join(', '), lastDay: until(grant.endsAt), endsAt: grant.endsAt ?? null, given: grant.recordedAt,
      ...grant.startsAt && instant(grant.startsAt) > instant(now) && { notBefore: day(grant.startsAt) },
      shownAt: shownAt(copy => copy.grantIds.includes(grant.id) && (channel === '*' || copy.channel === channel)),
    })) }]
  })
  const allowed = [...customers, ...company]
  const standing = new Set(page.flatMap(({ requestId, given }) => given.some(({ scope }) => !scope.endsAt || scope.endsAt > now) ? [requestId] : []))
  const allowNothing = [...answers].filter(([requestId]) => !standing.has(requestId)).map(([requestId, { outcome }]) => ({ ...person(requestId), said: outcome === 'declined' ? 'no' : 'words, and allows no use today' }))

  const soon = (endsAt?: string | null) => !!endsAt && instant(endsAt) <= instant(end), lately = (endsAt?: string | null) => !!endsAt && instant(endsAt) >= instant(since) && instant(endsAt) <= instant(now)
  const mustComeDown = [...placed.filter(({ down }) => down).map(({ item }) => item), ...old.down]
  const endsSoon = [
    ...placed.filter(({ endsAt }) => soon(endsAt)).map(({ endsAt, item }) => ({ endsAt: endsAt!, item: item as object })),
    ...old.shown.filter(({ endsAt }) => soon(endsAt)).map(({ endsAt, item }) => ({ endsAt: endsAt!, item: item as object })),
    ...allowed.flatMap(({ uses, ...whose }) => uses.filter(({ endsAt, shownAt }) => soon(endsAt) && !shownAt.length)
      .map(({ endsAt, use, purpose, lastDay }) => ({ endsAt: endsAt!, item: { ...whose, use, purpose, lastDay, place: 'nowhere yet' } }))),
  ].sort((a, b) => instant(a.endsAt) - instant(b.endsAt)).map(({ item }) => item)
  const shown = [...placed.filter(({ down }) => !down).map(({ item }) => item), ...old.shown.map(({ item }) => item)].sort((a, b) => a.place.localeCompare(b.place))
  const mayShow = allowed.map(({ uses, ...whose }) => ({ ...whose, uses: uses.map(({ endsAt: _endsAt, given, ...use }) => ({ ...use, given: given && day(given) })) }))
  const others = new Map<string, number>()
  for (const row of requests) if (!readable(row)) others.set(row.colleague ?? 'a colleague', (others.get(row.colleague ?? 'a colleague') ?? 0) + 1)
  const theirGrants = grants.filter(grant => !('custody' in grant) && !written(grant)).length
  const part = <T>(rows: T[]) => rows.slice(offset, offset + PAGE), more = offset + PAGE < Math.max(shown.length, mayShow.length, allowNothing.length)
  return {
    asOf: now, newSince: since, endsSoonUntil: day(end),
    counts: { mustComeDown: mustComeDown.length, endsSoon: endsSoon.length, unclear: old.unclear.length, shown: shown.length, mayShow: mayShow.length,
      usesShownNowhere: mayShow.flatMap(({ uses }) => uses).filter(use => !use.shownAt.length).length, allowNothing: allowNothing.length },
    mustComeDown, endsSoon, unclear: old.unclear, shown: part(shown), mayShow: part(mayShow), allowNothing: part(allowNothing), ...more && { nextOffset: offset + PAGE },
    new: {
      answers: [...answers].filter(([, { at }]) => at >= since).map(([requestId, { outcome, at }]) => ({ ...person(requestId), outcome, on: day(at) })),
      permissions: allowed.flatMap(({ uses, ...whose }) => uses.filter(({ given }) => given && given >= since).map(({ use, lastDay }) => ({ ...whose, use, lastDay }))),
      places: placed.filter(({ copy, down }) => copy.createdAt >= since && !down).map(({ item: { place, use, who } }) => ({ place, use, who })),
      takenBack: await takenBack(store, grants, since, id => readable(byRequest.get(id)), person, holder),
      ended: [...page.flatMap(({ requestId, given }) => given.filter(({ scope }) => lately(scope.endsAt)).map(({ scope }) => ({ ...person(requestId), use: scope.channel, lastDay: until(scope.endsAt) }))),
        ...grants.filter(grant => !('custody' in grant) && written(grant) && lately(grant.endsAt)).map(grant => ({ who: holder(grant), use: grant.channels.join(', '), lastDay: until(grant.endsAt) }))],
    },
    ...traced && await waiting(store, person),
    ...Object.values(old.unplaced).some(count => count) && { movedInAndShownNowhere: { ...old.unplaced, next: 'An old yes allows nothing new here. asset.search with imported:true and permission lists these people. Ask those with an old yes first.' } },
    ...others.size && { askedByColleagues: [...others].map(([colleague, requests]) => ({ colleague, requests })), theirs: 'What these customers allow is read by the colleague who asked them. The places that show it are in this answer.' },
    ...theirGrants && { permissionsOfColleagues: theirGrants, toReadThem: 'A colleague wrote down these permissions of photographers and others. Their own agent reads them, or a person in the studio.' },
    ...old.withheld && { withheld: old.withheld, withheldNeeds: 'studio:evidence:source' }, ...!named && { namesNeed: 'studio:evidence:response' }, ...!holders && { holdersNeed: 'studio:evidence:grant' },
    knows: 'Muslin knows only the places that were recorded in it. Ask whether anybody remembers another one.',
  }
}

/** When each yes came in here, on a page or written down from a mail or a call. */
async function givenAt(store: Store, ids: string[]) {
  const { results } = await store.db.prepare(`SELECT id, created_at AS at FROM proof_answers WHERE id IN (SELECT value FROM json_each(?1))
    UNION ALL SELECT id, created_at FROM proof_grants WHERE id IN (SELECT value FROM json_each(?1))`).bind(JSON.stringify(ids)).all<{ id: string; at: number }>()
  return new Map(results.map(({ id, at }) => [id, new Date(at).toISOString()]))
}

/** The newest answer to each of these requests, newest first. */
async function answersOf(store: Store, own: Request[]) {
  const { results } = await store.db.prepare(`SELECT request_id AS requestId, outcome, created_at AS at FROM proof_answers
    WHERE request_id IN (SELECT value FROM json_each(?)) ORDER BY created_at DESC, rowid DESC`)
    .bind(JSON.stringify(own.map(({ id }) => id))).all<{ requestId: string; outcome: string; at: number }>()
  const newest = new Map<string, { outcome: string; at: string }>()
  for (const { requestId, outcome, at } of results) if (!newest.has(requestId)) newest.set(requestId, { outcome, at: new Date(at).toISOString() })
  return newest
}

/** What was taken back since a day, on a customer's page or as somebody recorded it here, and how much of it is still up. */
async function takenBack(store: Store, grants: Grants, since: string, readable: (requestId: string) => boolean, person: Person, holder: Holder) {
  const onPage = (await withdrawals(store, {})).filter(({ at, type, requestId }) => at >= Date.parse(since) && type === 'withdraw' && readable(requestId))
    .map(row => ({ ...person(row.requestId), use: row.everything ? 'everything' : row.channel!, stillUp: row.left.length, on: day(new Date(row.at).toISOString()) }))
  const recorded = (await store.all<{ grantId: string; channel: string; at: string }>('withdrawal')).filter(({ at }) => at >= since).flatMap(({ grantId, channel, at }) => {
    const grant = grants.find(({ id }) => id === grantId), requestId = grant && requestOf(grant)
    if (!grant || requestId && !readable(requestId)) return []
    return [{ ...requestId ? person(requestId) : { who: holder(grant) }, use: channel === '*' ? 'everything' : channel, on: day(at) }]
  })
  return [...onPage, ...recorded]
}

/** A yes by mail or in a call that no person has read yet opens nothing. */
async function waiting(store: Store, person: Person) {
  const known = noesHere(store.db), held = [...await writtenYes(store.db, store.actor, known)].flatMap(([requestId, state]) => state === 'waits' ? [requestId] : [])
  if (!held.length) return {}
  const records = await recordedFor(store.db, store.actor, held, known)
  return { waitsForOwner: held.map(requestId => ({ ...person(requestId),
    uses: records(requestId).filter(waits).map(({ scope, period }) => ({ use: scope.channel, lastDay: until((period ?? scope).endsAt) })),
    next: 'Somebody wrote down a yes by mail or in a call. The owner reads it under Stories and presses This is their yes. Until then it opens nothing.' })) }
}
