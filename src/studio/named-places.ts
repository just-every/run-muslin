import type { Copy, Grants } from './overview.ts'
import { concrete, grantFailures, instant } from './rights/grant.ts'

// Whether the permission behind a copy outside Muslin names the place recorded for it. Only what the permission lists
// counts, letter by letter: `placements`, and the destination/recipient pairs in `handoffs`. Its terms are for people to
// read. Nothing here allows a use, and nothing here ends one.

/** A permission names the place, or the place without its address, or names no place, or only who may get the file, or others. */
type Fit = 'named' | 'address' | 'silent' | 'files' | 'others'
const doubts: Fit[] = ['others', 'files', 'address', 'silent', 'named']

/** Campaign tags do not make another page. */
function address(text?: string | null) {
  if (!text || !/^https?:\/\//i.test(text) || !URL.canParse(text)) return null
  const url = new URL(text)
  for (const tag of [...url.searchParams.keys()]) if (/^utm_/.test(tag)) url.searchParams.delete(tag)
  return url.href
}

function fitOf({ placements, handoffs = [] }: Grants[number], { destination, controller, url, deliveryId }: Copy): Fit {
  const where = address(url) ?? address(destination)
  if (where && placements?.some(place => address(place) === where)) return 'named'
  // A delivery went to a pair that was checked when it was prepared. Here its recipient is known by the delivery alone.
  const pair = handoffs.some(entry => deliveryId ? entry.startsWith(destination + '/') : entry === destination + '/' + controller)
  // An address written as the name of the place does not stand for another address.
  if ((pair || placements?.includes(destination)) && (!address(destination) || address(destination) === where)) return url ? 'address' : 'named'
  if (placements?.length && placements.every(concrete)) return 'others'
  return handoffs.length && !placements?.length ? 'files' : 'silent'
}

const told = {
  others: { why: 'the permission names the places it is for, and this is not one of them',
    check: 'Compare the place and its address with permissionNames. That list limits Muslin\'s own links, so whether the permission also reaches a copy elsewhere stands in its exact terms.',
    next: 'Read the exact terms with grant.find. Ask the rights holder about this place if they leave it open, or have the copy taken down.' },
  files: { check: 'The permission names who else may get the file, and this place with whoever looks after it is not among them. Find out whether the file was handed over there. A picture the company put up itself needs no such entry.' },
  address: { check: 'The permission names this place, but not the address recorded for it. Open the address and see whether it is that place.' },
  silent: { check: 'The permission names no place, so nothing on record says whether it reaches this one. Compare the place and its address with the exact terms.' },
}

/** What to check about one copy outside Muslin that a permission still covers, or null when that permission names its place. */
export function placeToCheck(copy: Copy, bound: Grants, now: string) {
  if (copy.kind === 'managed') return null
  const counts = bound.filter(grant => !grantFailures(grant, copy.use, instant(now)).length)
  // Every part of a piece needs a permission. For one part, a permission that names the place is enough.
  const parts = copy.use.assetIds.map(assetId => {
    const fits = counts.filter(grant => grant.assetId === assetId).map(grant => ({ grant, fit: fitOf(grant, copy) }))
    return { fits, fit: fits.some(({ fit }) => fit === 'named') ? 'named' as const : doubts.find(doubt => fits.some(({ fit }) => fit === doubt)) ?? 'silent' as const }
  })
  const fit = doubts.find(doubt => parts.some(part => part.fit === doubt))
  if (!fit || fit === 'named') return null
  return { unclear: fit === 'others', says: told[fit], grants: parts.filter(part => part.fit === fit).flatMap(({ fits }) => fits.filter(row => row.fit === fit).map(({ grant }) => grant)) }
}

/** The places and recipients a permission lists, as they were recorded, with the original that grant.find takes. */
export const namesOf = ({ id, assetId, placements, handoffs }: Grants[number]) =>
  placements?.length || handoffs?.length ? [{ grantId: id, assetId, ...placements?.length && { places: placements }, ...handoffs?.length && { recipients: handoffs } }] : []
