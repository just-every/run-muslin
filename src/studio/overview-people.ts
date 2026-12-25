import { noesHere } from './closed-uses.ts'
import type { Grants, Holder, Person, Request } from './overview.ts'
import { until } from './moved-places.ts'
import { byCustomer } from './proof/material.ts'
import { isHolder, type Evidence } from './proof/records.ts'
import { materialYes, recordedFor, waits, writtenYes } from './proof/rights.ts'
import type { Specification } from './proof/terms.ts'
import type { Store } from './store.ts'
import { withdrawals } from './withdrawals.ts'

// What people said since a day, and what they said that somebody still has to read.

export const day = (at: string) => new Date(at).toISOString().slice(0, 10)
const iso = (at: number) => new Date(at).toISOString()
const FILE = 'a picture, a logo or another file for this story'
const ids = (own: Request[]) => JSON.stringify(own.map(({ id }) => id))

/** When each yes came in here, on a page or written down from a mail or a call. */
export async function givenAt(store: Store, given: string[]) {
  const { results } = await store.db.prepare(`SELECT id, created_at AS at FROM proof_answers WHERE id IN (SELECT value FROM json_each(?1))
    UNION ALL SELECT id, created_at FROM proof_grants WHERE id IN (SELECT value FROM json_each(?1))`).bind(JSON.stringify(given)).all<{ id: string; at: number }>()
  return new Map(results.map(({ id, at }) => [id, iso(at)]))
}

/** The newest answer to each of these requests, newest first. */
export async function answersOf(store: Store, own: Request[]) {
  const { results } = await store.db.prepare(`SELECT request_id AS requestId, outcome, created_at AS at FROM proof_answers
    WHERE request_id IN (SELECT value FROM json_each(?)) ORDER BY created_at DESC, rowid DESC`).bind(ids(own)).all<{ requestId: string; outcome: string; at: number }>()
  const newest = new Map<string, { outcome: string; at: string }>()
  for (const { requestId, outcome, at } of results) if (!newest.has(requestId)) newest.set(requestId, { outcome, at: iso(at) })
  return newest
}

/** What was taken back since a day: on a customer's page, in a mail or a call, or as somebody recorded it here. */
export async function takenBack(store: Store, own: Request[], grants: Grants, since: string, person: Person, holder: Holder, named: boolean) {
  const mine = new Map(own.map(row => [row.id, row])), from = Date.parse(since)
  const onPage = (await withdrawals(store, {})).filter(({ at, requestId }) => at >= from && mine.has(requestId)).map(row => ({
    ...person(row.requestId), use: row.everything ? 'everything' : row.channel!, ...row.type === 'narrow' && { asked: 'to allow less. The old terms are over until they agree to new ones' },
    // A link of Muslin's own closed at once. Only what stands elsewhere is still up.
    stillUp: row.left.filter(({ kind }) => kind !== 'managed').length, on: day(iso(row.at)) }))
  const { results } = await store.db.prepare(`SELECT request_id AS requestId, subject, evidence, created_at AS at FROM proof_grants
    WHERE request_id IN (SELECT value FROM json_each(?)) AND created_at>=? AND json_extract(evidence,'$.outcome')='declined' ORDER BY created_at DESC, rowid DESC`)
    .bind(ids(own), from).all<{ requestId: string; subject: string; evidence: string; at: number }>()
  const written = results.map(({ requestId, subject, evidence, at }) => {
    const record: Evidence = JSON.parse(evidence), file = !subject.startsWith('source:')
    const theirs = (file ? byCustomer : isHolder)(record, (JSON.parse(mine.get(requestId)!.specification) as Specification).participant.name)
    return { ...person(requestId), ...!theirs && { who: named ? record.authority.holder : 'a rights holder' }, use: record.scope.channel, how: 'by mail or in a call', ...file && { about: FILE }, on: day(iso(at)) }
  })
  const recorded = (await store.all<{ grantId: string; channel: string; at: string }>('withdrawal')).filter(({ at }) => at >= since).flatMap(({ grantId, channel, at }) => {
    const grant = grants.find(({ id }) => id === grantId), requestId = grant && 'custody' in grant ? grant.custody.requestId : null
    if (!grant || requestId && !mine.has(requestId)) return []
    return [{ ...requestId ? person(requestId) : { who: holder(grant) }, use: channel === '*' ? 'everything' : channel, on: day(at) }]
  })
  return [...onPage, ...written, ...recorded]
}

/** What is written down of a yes or a no by mail or in a call to these requests, and the yeses no person has read yet. A
 *  request of somebody who has gone is read where it was made. */
export async function writtenDown(store: Store, own: Request[], person: Person) {
  const known = noesHere(store.db), mine = new Set(own.map(({ id }) => id))
  const found = await Promise.all([...new Set(own.map(({ owner }) => owner))].map(async owner => {
    const [states, files] = await Promise.all([writtenYes(store.db, owner, known), materialYes(store.db, owner, known)])
    const held = [...states].flatMap(([requestId, state]) => state === 'waits' && mine.has(requestId) ? [requestId] : [])
    const records = await recordedFor(store.db, owner, held, known)
    const next = owner === store.actor ? 'The owner reads it under Stories and presses This is their yes. Until then it opens nothing.'
      : 'Whoever wrote it down has no access here any more, so nobody can confirm it and it opens nothing. Ask this person again.'
    const uses = (waiting: { recordedAt: string; scope: { channel: string }; period: { endsAt: string | null } }[]) =>
      waiting.map(({ recordedAt, scope, period }) => ({ use: scope.channel, lastDay: until(period.endsAt), writtenDownOn: day(recordedAt) }))
    return { states: [...states].filter(([requestId]) => mine.has(requestId)), waiting: [
      ...held.map(requestId => ({ ...person(requestId), uses: uses(records(requestId).filter(waits)), next: 'Somebody wrote down a yes by mail or in a call. ' + next })),
      ...[...files].filter(([requestId]) => mine.has(requestId)).map(([requestId, waiting]) => ({ ...person(requestId), about: FILE, uses: uses(waiting), next: 'Somebody wrote down a yes to it. ' + next }))] }
  }))
  return { states: new Map(found.flatMap(({ states }) => states)), waiting: found.flatMap(({ waiting }) => waiting) }
}
