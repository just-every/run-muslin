import { noesHere } from './closed-uses.ts'
import { trace } from './cuts.ts'
import { permissions } from './permissions.ts'
import { allowedUses } from './proof/allowed-uses.ts'
import { recordedFor, writtenUses } from './proof/rights.ts'
import { sameUse, type Scope, type Specification, type Use } from './proof/terms.ts'
import { dimensions, instant } from './rights/grant.ts'
import { evaluate, type Grant } from './rights/index.ts'
import type { Store } from './store.ts'
import { ended } from './withdrawals.ts'

/** How long before its last day a use is told of. */
export const SOON = 14 * 86_400_000

type Piece = { id: string; version: number } | null
type Yes = { givenBy: string; choice: string; language: string; scope: Scope; piece: Piece }
type Copy = Awaited<ReturnType<typeof trace>>[number]
export interface Ending {
  /** The answer and the choice in it, or the one permission somebody wrote down here. */
  givenBy: string; choice: string
  requestId: string | null; assetId: string | null; owner: string
  participant: { name: string; contact: string }
  /** The one use a customer gave. A permission the company wrote down can hold several. */
  use: Use | null
  language: string; channel: string; territory: string; purpose: string
  endsAt: string
  /** What else the same person still allows, each with its own end or none. */
  others: { channel: string; endsAt: string | null }[]
}

const dated = `(SELECT a.request_id, json_extract(c.value,'$.scope.endsAt') AS ends FROM proof_answers a, json_each(a.evidence,'$.choices') c
  UNION SELECT request_id, json_extract(evidence,'$.scope.endsAt') FROM proof_grants WHERE json_extract(evidence,'$.outcome')='granted')`

/** Whether one yes goes on for everything another allows once that one is over. */
function outlives(other: Yes, use: Yes) {
  const { startsAt, endsAt, edits } = other.scope, end = use.scope.endsAt!
  return sameUse(other.scope, use.scope) && (!endsAt || endsAt > end) && (!startsAt || startsAt <= end) && use.scope.edits.every(edit => edits.includes(edit))
    && (!other.piece || same(other.piece, use.piece))
}
const same = (one: Piece, two: Piece) => one?.id === two?.id && one?.version === two?.version

/** The uses customers gave until a day before `until`. A use they took back is not here, and neither is one they allowed for longer since. */
async function given(store: Store, since: string, until: string, only: { owner?: string; id?: string }): Promise<Ending[]> {
  const { results: requests } = await store.db.prepare(`SELECT r.id, r.owner, r.specification FROM proof_requests r
    WHERE (?1 IS NULL OR r.owner=?1) AND (?2 IS NULL OR r.id=?2) AND EXISTS (SELECT 1 FROM ${dated} d WHERE d.request_id=r.id AND d.ends<=?4
      AND (d.ends>?3 OR EXISTS (SELECT 1 FROM studio_custody_assets c WHERE c.request_id=r.id)))`)
    .bind(only.owner ?? null, only.id ?? null, since, until).all<{ id: string; owner: string; specification: string }>()
  const known = noesHere(store.db)
  return (await Promise.all(requests.map(async ({ id, owner, specification }) => {
    const [{ allowed, past }, records, reviewed] = await Promise.all([
      allowedUses(store.db, id, known), recordedFor(store.db, owner, [id], known).then(of => of(id)),
      store.db.prepare(`SELECT a.id, v.revision_id AS revision, v.version FROM proof_answers a JOIN proof_reviews v ON v.id=a.review_id WHERE a.request_id=?`)
        .bind(id).all<{ id: string; revision: string; version: number }>(),
    ])
    const pieces = new Map(reviewed.results.map(row => [row.id, { id: row.revision, version: row.version }]))
    const all: Yes[] = [
      ...[...allowed, ...past].map(({ answerId, choice }) => ({ givenBy: answerId, choice: choice.id, language: choice.language, scope: choice.scope, piece: pieces.get(answerId) ?? null })),
      ...writtenUses(records).map(use => ({ givenBy: use.id, choice: '', language: use.language, scope: use.scope, piece: use.revision })),
    ]
    // The same use until the same day, said twice, is one use.
    const uses = all.filter((use, at) => !all.slice(0, at).some(one => sameUse(one.scope, use.scope) && one.scope.endsAt === use.scope.endsAt && (!one.piece || same(one.piece, use.piece))))
    const { participant }: Specification = JSON.parse(specification), now = new Date().toISOString()
    return uses.filter(({ scope: { endsAt } }) => endsAt && endsAt <= until).filter(use => !uses.some(other => outlives(other, use))).map((use): Ending => ({
      givenBy: use.givenBy, choice: use.choice, requestId: id, assetId: null, owner, participant, use: use.scope, language: use.language,
      channel: use.scope.channel, territory: use.scope.territory, purpose: use.scope.purpose, endsAt: use.scope.endsAt!,
      others: uses.filter(other => other !== use && (!other.scope.endsAt || other.scope.endsAt > now)).map(({ scope }) => ({ channel: scope.channel, endsAt: scope.endsAt })),
    }))
  }))).flat()
}

type Known = { grants: Awaited<ReturnType<typeof permissions>>; uses: Copy[] }

/** Permissions the company wrote down for its own material, with an end before `until` and a version that was given out under them. */
async function written(store: Store, since: string | null, until: string, only: { owner?: string; id?: string }, read: () => Promise<Known>): Promise<Ending[]> {
  const { results } = await store.db.prepare(`SELECT g.id FROM studio_records g WHERE g.kind='grant' AND (?1 IS NULL OR g.actor=?1) AND (?2 IS NULL OR g.id=?2)
    AND julianday(json_extract(g.body,'$.endsAt'))<=julianday(?3) AND (?4 IS NULL OR julianday(json_extract(g.body,'$.endsAt'))>julianday(?4))
    AND EXISTS (SELECT 1 FROM studio_records p, json_each(p.body,'$.grantIds') i WHERE p.kind='placement' AND i.value=g.id
      AND NOT EXISTS (SELECT 1 FROM studio_records d WHERE d.kind='removal' AND json_extract(d.body,'$.placementId')=p.id))`)
    .bind(only.owner ?? null, only.id ?? null, until, since).all<{ id: string }>()
  if (!results.length) return []
  const { grants } = await read()
  const covers = (other: Grant, grant: Grant) => other.id !== grant.id && other.assetId === grant.assetId && !other.withdrawals?.length
    && (!other.endsAt || instant(other.endsAt) > instant(grant.endsAt!)) && (!other.startsAt || instant(other.startsAt) <= instant(grant.endsAt!))
    && [...dimensions.map(([, many]) => many), 'edits' as const].every(many => other[many].includes('*') || grant[many].every(value => other[many].includes(value)))
  return grants.filter(grant => !('custody' in grant) && results.some(({ id }) => id === grant.id) && !grants.some(other => covers(other, grant))).map(grant => ({
    givenBy: grant.id, choice: '', requestId: null, assetId: grant.assetId, owner: grant.actor, participant: { name: grant.holder, contact: '' }, use: null, language: grant.terms,
    channel: grant.channels.join(', '), territory: grant.territories.join(', '), purpose: grant.purposes.join(', '),
    endsAt: new Date(instant(grant.endsAt!)).toISOString(), others: [],
  }))
}

/** Every recorded copy a use holds up. Before its last day those that will end with it, and after it those that did. */
function copiesOf(ending: Ending, { grants, uses }: Known) {
  const { use: given } = ending
  const own = new Map(grants.filter(grant => 'custody' in grant
    ? given && grant.custody.requestId === ending.requestId && grant.endsAt === ending.endsAt && dimensions.every(([one, many]) => grant[many].includes(given[one]))
    : grant.id === ending.givenBy).map(grant => [grant.id, grant]))
  const over = ending.endsAt <= new Date().toISOString(), all = new Map(grants.map(grant => [grant.id, grant]))
  return uses.filter(use => use.status !== 'removed'
    && use.grantIds.some(id => own.has(id) && !own.get(id)!.withdrawals?.some(({ channel }) => channel === '*' || channel === use.channel))
    && (over ? ended.includes(use.status) : !['blocked', 'removal required'].includes(use.status)
      && !evaluate(use.grantIds.flatMap(id => all.get(id) ?? []), use.use, ending.endsAt).allowed))
}

/** Uses that end by themselves, soonest first, once read with the copies they hold up. `since` leaves out what ended before it. */
export async function endings(store: Store, { since, ...only }: { since?: number; owner?: string; id?: string } = {}) {
  let known: Promise<Known> | undefined
  const read = () => known ??= permissions(store).then(async grants => ({ grants, uses: await trace(store, undefined, grants) }))
  const until = new Date(Date.now() + SOON).toISOString(), from = since === undefined ? null : new Date(since).toISOString()
  const found = (await Promise.all([given(store, from ?? new Date().toISOString(), until, only), written(store, from, until, only, read)])).flat()
    .filter(use => !from || use.endsAt > from).sort((a, b) => a.endsAt.localeCompare(b.endsAt))
  return { found, copies: async (ending: Ending) => copiesOf(ending, await read()) }
}
