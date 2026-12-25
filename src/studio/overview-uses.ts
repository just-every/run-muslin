import { outlives, type usesGiven } from './endings.ts'
import type { Copy, Grants, Holder, Person } from './overview.ts'
import { day } from './overview-people.ts'
import { until } from './moved-places.ts'
import { dimensions, instant } from './rights/grant.ts'

// Every use somebody allows today, with what limits it: a use read without its limits is a use nobody allowed.

type ShownAt = (fits: (copy: Copy) => boolean) => string[]
export const requestOf = (grant: Grants[number]) => 'custody' in grant ? grant.custody.requestId : null
export const reaches = ({ channel }: { channel: string }, use: string) => channel === '*' || channel === use

/** The uses customers gave, on their page or in a mail that a person has read. */
export function customerUses(page: Awaited<ReturnType<typeof usesGiven>>, { now, times, person, shownAt, bound }:
  { now: string; times: Map<string, string>; person: Person; shownAt: ShownAt; bound: (copy: Copy) => Grants }) {
  return page.flatMap(({ requestId, given }) => {
    const uses = given.filter(({ scope }) => !scope.endsAt || scope.endsAt > now).map(use => {
      const { scope, givenBy, piece } = use
      return {
        use: scope.channel, purpose: scope.purpose, territory: scope.territory, audience: scope.audience, publisher: scope.publisher,
        lastDay: until(scope.endsAt), endsAt: scope.endsAt, given: times.get(givenBy) ?? null,
        ...scope.startsAt && scope.startsAt > now && { notBefore: day(scope.startsAt) },
        ...piece ? { onlyThisPiece: true } : scope.edits.includes('exact_confirmation') && { onlyAfterTheySawIt: true },
        ...scope.endsAt && given.some(other => other !== use && outlives(other, use, now)) && { allowedForLonger: true },
        shownAt: shownAt(copy => bound(copy).some(grant => requestOf(grant) === requestId) && dimensions.every(([one]) => copy.use[one] === scope[one])),
      }
    })
    return uses.length ? [{ ...person(requestId), uses }] : []
  })
}

/** The uses of pictures, films and other material that somebody wrote down for the company. */
export function companyUses(grants: Grants, { now, written, holder, holders, original, shownAt }:
  { now: string; written: (grant: Grants[number]) => boolean; holder: Holder; holders: boolean; original: (assetId: string) => string | undefined; shownAt: ShownAt }) {
  return grants.flatMap(grant => {
    if ('custody' in grant || !written(grant)) return []
    const back = grant.withdrawals.map(({ channel }) => channel), channels = grant.channels.filter(channel => !grant.withdrawals.some(row => reaches(row, channel)))
    if (!channels.length || grant.endsAt && instant(grant.endsAt) <= instant(now)) return []
    return [{ who: holder(grant), ...holders && { original: original(grant.assetId), grantId: grant.id }, assetId: grant.assetId, uses: channels.map(channel => ({
      use: channel, ...channel === '*' && back.length && { except: back }, purpose: grant.purposes.join(', '), territory: grant.territories.join(', '),
      audience: grant.audiences.join(', '), publisher: grant.publishers.join(', '), lastDay: until(grant.endsAt), endsAt: grant.endsAt ?? null, given: grant.recordedAt,
      ...grant.startsAt && instant(grant.startsAt) > instant(now) && { notBefore: day(grant.startsAt) },
      shownAt: shownAt(copy => copy.grantIds.includes(grant.id) && (channel === '*' || copy.channel === channel)),
    })) }]
  })
}
