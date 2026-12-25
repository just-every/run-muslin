import { noesHere } from './closed-uses.ts'
import { trace } from './cuts.ts'
import { permissions } from './permissions.ts'
import { allowedUsesOf } from './proof/allowed-uses.ts'
import { recordedFor, writtenUses } from './proof/rights.ts'
import { sameUse, type Scope, type Specification } from './proof/terms.ts'
import { dimensions, instant } from './rights/grant.ts'
import { evaluate, type Grant } from './rights/index.ts'
import type { Store } from './store.ts'
import { ended } from './withdrawals.ts'

/** How long before its last day a use is told of. */
export const SOON = 14 * 86_400_000

type Piece = { id: string; version: number } | null
/** `source` names the words the yes is about, where they came by mail or in a call. The words from their page have none. */
type Yes = { givenBy: string; choice: string; language: string; scope: Scope; piece: Piece; source: string | null }
type Copy = Awaited<ReturnType<typeof trace>>[number]
export interface Ending {
  /** The answer and the choice in it, or the one permission somebody wrote down here. */
  givenBy: string; choice: string
  requestId: string | null; assetId: string | null; owner: string
  participant: { name: string; contact: string }
  /** The one use a customer gave. A permission the company wrote down can hold several. */
  use: Pick<Yes, 'scope' | 'source'> | null
  language: string; channel: string; territory: string; purpose: string
  endsAt: string
  /** What else the same person still allows, each with its own end or none. `but` says why the same use there does not stand in for this one. */
  others: { channel: string; endsAt: string | null; but?: string }[]
  /** They have allowed the same use of the same words for longer since. A copy under this yes ends all the same. */
  longer: boolean
}

const dated = `(SELECT a.request_id, json_extract(c.value,'$.scope.endsAt') AS ends FROM proof_answers a, json_each(a.evidence,'$.choices') c
  UNION SELECT request_id, json_extract(evidence,'$.scope.endsAt') FROM proof_grants WHERE json_extract(evidence,'$.outcome')='granted')`

/** Who else may get the file, and what has to stand beside it. A new version moves on to a longer yes only where these are the same. */
const beside = ({ handoffs = [], attribution = '', disclosure = '' }: Pick<Grant, 'handoffs' | 'attribution' | 'disclosure'>) => JSON.stringify([handoffs, attribution, disclosure])
/** Whether two yeses are to the same use of the same words, on the same terms but for their dates. */
const alike = (one: Yes, two: Yes) => one.source === two.source && sameUse(one.scope, two.scope) && beside(one.scope) === beside(two.scope)

/** Whether one yes goes on for everything another allows once that one is over. One that is over by now does not. */
export function outlives(other: Yes, use: Yes, now: string) {
  const { startsAt, endsAt, edits } = other.scope, end = use.scope.endsAt!
  return alike(other, use) && (!endsAt || endsAt > end && endsAt > now) && (!startsAt || startsAt <= end) && use.scope.edits.every(edit => edits.includes(edit))
    && (!other.piece || same(other.piece, use.piece))
}
const same = (one: Piece, two: Piece) => one?.id === two?.id && one?.version === two?.version

/** SQL for a placement `p`, or a later revision of one, that nobody has confirmed gone. */
const up = `coalesce(json_extract(p.body,'$.placementId'),p.id) NOT IN (SELECT json_extract(body,'$.placementId') FROM studio_records WHERE kind='removal')
  AND coalesce(json_extract(p.body,'$.deliveryId'),'') NOT IN (SELECT id FROM studio_delivery WHERE json_extract(body,'$.removal.status') IN ('provider_confirmed','custodian_confirmed'))`
/** SQL for a placement `p` that Muslin does not close by itself. */
const outside = `json_extract(p.body,'$.kind')<>'managed'`

/** The uses customers gave until a day before `until`. Those that were over at `since` are read only while an outside copy of
 *  the request is on record. A use they took back is not here. */
async function given(store: Store, since: string, until: string, owner?: string): Promise<Ending[]> {
  const { results: requests } = await store.db.prepare(`SELECT r.id, r.owner, r.specification FROM proof_requests r
    WHERE (?1 IS NULL OR r.owner=?1) AND EXISTS (SELECT 1 FROM ${dated} d WHERE d.request_id=r.id AND d.ends<=?3
      AND (d.ends>?2 OR r.id IN (SELECT c.request_id FROM studio_custody_assets c JOIN studio_ingredients i ON i.asset_id=c.asset_id
        JOIN studio_records p ON p.id=i.record_id WHERE p.kind='placement' AND ${up} AND ${outside})))`)
    .bind(owner ?? null, since, until).all<{ id: string; owner: string; specification: string }>()
  return (await usesGiven(store, requests)).flatMap(({ requestId, owner, participant, given, now }) =>
    given.filter(({ scope: { endsAt } }) => endsAt && endsAt <= until).map((use): Ending => ({
      givenBy: use.givenBy, choice: use.choice, requestId, assetId: null, owner, participant, use, language: use.language,
      channel: use.scope.channel, territory: use.scope.territory, purpose: use.scope.purpose, endsAt: use.scope.endsAt!,
      others: given.filter(other => other !== use && (!other.scope.endsAt || other.scope.endsAt > now)).map(({ scope, source }) => ({
        channel: scope.channel, endsAt: scope.endsAt,
        ...source !== use.source ? { but: 'for other words of theirs' } : sameUse(scope, use.scope) && beside(scope) !== beside(use.scope) ? { but: 'on other terms' } : {},
      })),
      longer: given.some(other => outlives(other, use, now)),
    })))
}

/** Every use each of these customers gave and has not taken back, also one whose last day is over. The same use until the
 *  same day, said twice, is one use. */
export async function usesGiven(store: Store, requests: { id: string; owner: string; specification: string }[]) {
  if (!requests.length) return []
  // One read for all of them: a day on which many uses end costs no more statements than another.
  const ids = requests.map(({ id }) => id), noes = noesHere(store.db), closed = await noes.closed(ids)
  const known = { ...noes, closed: async () => closed }
  const [uses, reviewed, ...recorded] = await Promise.all([
    allowedUsesOf(store.db, ids, known),
    // A review can show a piece of words that came by mail.
    store.db.prepare(`SELECT a.id, v.revision_id AS revision, v.version, s.id AS source FROM proof_answers a JOIN proof_reviews v ON v.id=a.review_id
      LEFT JOIN proof_revisions p ON p.request_id=a.request_id AND p.id=v.revision_id AND p.version=v.version
      LEFT JOIN proof_sources s ON s.id=json_extract(p.body,'$.sourceId') AND s.answer_id IS NULL
      WHERE a.request_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).all<{ id: string; revision: string; version: number; source: string | null }>(),
    ...[...new Set(requests.map(({ owner }) => owner))].map(async owner => [owner, await recordedFor(store.db, owner, ids, known)] as const),
  ])
  const written = new Map(recorded), shown = new Map(reviewed.results.map(row => [row.id, { piece: { id: row.revision, version: row.version }, source: row.source }]))
  return requests.map(({ id, owner, specification }) => {
    const { allowed, past } = uses(id), records = written.get(owner)!(id), about = new Map(records.map(record => [record.recordId, record.onPage ? null : record.sourceId]))
    const all: Yes[] = [
      ...[...allowed, ...past].map(({ answerId, choice }) => ({ givenBy: answerId, choice: choice.id, language: choice.language, scope: choice.scope, piece: null, source: null, ...shown.get(answerId) })),
      ...writtenUses(records).map(use => ({ givenBy: use.id, choice: '', language: use.language, scope: use.scope, piece: use.revision, source: about.get(use.id)! })),
    ]
    const given = all.filter((use, at) => !all.slice(0, at).some(one => alike(one, use) && one.scope.endsAt === use.scope.endsAt && (!one.piece || same(one.piece, use.piece))))
    const { participant }: Specification = JSON.parse(specification)
    return { requestId: id, owner, participant, given, now: new Date().toISOString() }
  })
}

/** What a caller has already read of every permission and every copy. */
export type Known = { grants: Awaited<ReturnType<typeof permissions>>; uses: Copy[] }

/** Permissions the company wrote down for its own material, with an end before `until` and a version that was given out under
 *  them, also as a later revision of a link. A longer one recorded since moves no copy, so it hides none here. */
async function written(store: Store, since: string, until: string, owner?: string): Promise<Ending[]> {
  const { results } = await store.db.prepare(`SELECT g.id, g.actor, g.body FROM studio_records g WHERE g.kind='grant' AND (?1 IS NULL OR g.actor=?1)
    AND julianday(json_extract(g.body,'$.endsAt'))<=julianday(?3)
    AND g.id IN (SELECT i.value FROM studio_records p, json_each(p.body,'$.grantIds') i WHERE p.kind IN ('placement','managed-revision') AND ${up}
      AND (julianday(json_extract(g.body,'$.endsAt'))>julianday(?2) OR p.kind='placement' AND ${outside}))`)
    .bind(owner ?? null, since, until).all<{ id: string; actor: string; body: string }>()
  return results.map(({ id, actor, body }) => {
    const grant: Grant = JSON.parse(body)
    return {
      givenBy: id, choice: '', requestId: null, assetId: grant.assetId, owner: actor, participant: { name: grant.holder, contact: '' }, use: null, language: grant.terms,
      channel: grant.channels.join(', '), territory: grant.territories.join(', '), purpose: grant.purposes.join(', '),
      endsAt: new Date(instant(grant.endsAt!)).toISOString(), others: [], longer: false,
    }
  })
}

/** Every recorded copy a use holds up. Before its last day those that will end with it, and after it those that did. */
function copiesOf(ending: Ending, { grants, uses }: Known) {
  const { use: given } = ending
  const own = new Map(grants.filter(grant => 'custody' in grant
    // Words from a mail have no receipt of their own, so their source stands in for it.
    ? given && grant.custody.requestId === ending.requestId && (grant.custody.receiptId === grant.custody.sourceId ? grant.custody.sourceId : null) === given.source
      && grant.endsAt === ending.endsAt && dimensions.every(([one, many]) => grant[many].includes(given.scope[one])) && beside(grant) === beside(given.scope)
    : grant.id === ending.givenBy).map(grant => [grant.id, grant]))
  const over = ending.endsAt <= new Date().toISOString(), all = new Map(grants.map(grant => [grant.id, grant]))
  return uses.filter(use => use.status !== 'removed'
    && use.grantIds.some(id => own.has(id) && !own.get(id)!.withdrawals?.some(({ channel }) => channel === '*' || channel === use.channel))
    && (over ? ended.includes(use.status) : !['blocked', 'removal required'].includes(use.status)
      && !evaluate(use.grantIds.flatMap(id => all.get(id) ?? []), use.use, ending.endsAt).allowed))
}

/** Uses that end by themselves, soonest first. `since` leaves out what ended before it. */
export async function endings(store: Store, { since, owner }: { since?: number; owner?: string } = {}) {
  const until = new Date(Date.now() + SOON).toISOString(), from = new Date(since ?? Date.now()).toISOString()
  return (await Promise.all([given(store, from, until, owner), written(store, from, until, owner)])).flat()
    .filter(use => since === undefined || use.endsAt > from).sort((a, b) => a.endsAt.localeCompare(b.endsAt))
}

/** The copies each of these uses holds up. Every original costs several statements, so only those with a copy up are read. */
export async function copiesUnder(store: Store, uses: Ending[], known?: Known) {
  if (!known) {
    const { results } = await store.db.prepare(`SELECT DISTINCT o.asset_id AS id FROM studio_ingredients i JOIN studio_records p ON p.id=i.record_id AND p.kind='placement' AND ${up}
      JOIN studio_ingredients o ON o.record_id=p.id WHERE i.asset_id IN (SELECT value FROM json_each(?1)
        UNION SELECT asset_id FROM studio_custody_assets WHERE request_id IN (SELECT value FROM json_each(?1)))`)
      .bind(JSON.stringify(uses.map(use => use.requestId ?? use.assetId))).all<{ id: string }>()
    if (!results.length) return uses.map(() => [])
    const grants = await permissions(store, results.map(({ id }) => id))
    known = { grants, uses: await trace(store, undefined, grants) }
  }
  const { grants, uses: placed } = known
  return uses.map(use => copiesOf(use, { grants, uses: placed }))
}
