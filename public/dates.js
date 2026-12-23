export const when=at=>new Date(at).toLocaleString([],{dateStyle:'long',timeStyle:'short'})
const midnight=at=>at.endsWith('T00:00:00.000Z')
/** The last day a use runs. It stops at the moment in `at`, so at midnight UTC that is the day before. */
export const lastDay=at=>midnight(at)?new Date(Date.parse(at)-1).toLocaleDateString([],{dateStyle:'long',timeZone:'UTC'})+' (UTC)':when(at)
export const until=at=>(midnight(at)?'The end of ':'')+lastDay(at)
/** The moment a use stops when `day`, as a date field gives it, is the last day it runs. */
export const after=day=>new Date(Date.parse(day)+86400000).toISOString()
/** The other way round: the last day of a use that stops at `at`, as a date field takes it. */
export const dayOf=at=>new Date(Date.parse(at)-1).toISOString().slice(0,10)

export const places={website:'Your website',organic:'Posts you do not pay for',paid:'Paid ads'}
export const where=channel=>Object.hasOwn(places,channel)?places[channel]:channel
