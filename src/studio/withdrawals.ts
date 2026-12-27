import { trace } from './cuts.ts'
import { contactKeys } from './import-consent.ts'
import { permissions } from './permissions.ts'
import type { AnswerEvidence } from './proof/answers.ts'
import type { Specification } from './proof/terms.ts'
import { dimensions } from './rights/grant.ts'
import type { Store } from './store.ts'

/** How long a withdrawal is news: the owner's mail is tried that long, and one that nothing shows is listed that long. */
export const NEWS = 7 * 86_400_000

/** SQL for a withdrawal `w` that says again what the customer already withdrew, or asked for last. */
export const repeated = `EXISTS (SELECT 1 FROM proof_withdrawals e
  WHERE e.answer_id=w.answer_id AND (e.created_at,e.rowid)<(w.created_at,w.rowid) AND e.choice IN ('private_intake',w.choice)
    AND (json_extract(e.request,'$.type')='withdraw' OR e.request=w.request AND e.choice=w.choice AND NOT EXISTS (SELECT 1 FROM proof_withdrawals m
      WHERE m.answer_id=w.answer_id AND m.choice=w.choice AND (m.created_at,m.rowid)>(e.created_at,e.rowid) AND (m.created_at,m.rowid)<(w.created_at,w.rowid))))`

type Row = {
  id: string; choice: string; type: 'withdraw' | 'narrow'; at: number; evidence: string
  requestId: string; specification: string; revision: string | null; version: number | null
}
type Use = Awaited<ReturnType<typeof trace>>[number]

/** A copy whose permission is over and that nobody has seen gone yet. */
export const ended = ['blocked', 'removal required', 'removal requested']

/** Finds the permissions of other requests to the same person that a no to everything on one page ended in that moment. */
async function endedWith(store: Store, grants: Awaited<ReturnType<typeof permissions>>) {
  const { results } = await store.db.prepare(`SELECT id, json_extract(specification,'$.participant.contact') AS contact FROM proof_requests`)
    .all<{ id: string; contact: string | null }>()
  const people = new Map(results.map(({ id, contact }) => [id, contactKeys(contact ?? '')]))
  return (requestId: string, at: number) => {
    const theirs = people.get(requestId) ?? [], moment = new Date(at).toISOString()
    return grants.filter(grant => 'custody' in grant && grant.custody.requestId !== requestId && grant.withdrawals.some(row => row.at === moment)
      && people.get(grant.custody.requestId)?.some(key => theirs.includes(key)))
  }
}

/** Tells whether a no to everything at a time left a copy up that came from another request to the same person. */
export async function leftByNo(store: Store) {
  const grants = await permissions(store), uses = (await trace(store, undefined, grants)).filter(use => ended.includes(use.status))
  const other = await endedWith(store, grants)
  return (requestId: string, at: number) => {
    const over = new Set(other(requestId, at).map(grant => grant.id))
    return uses.some(use => use.grantIds.some(id => over.has(id)))
  }
}

/** What customers withdrew on their own page, newest first, with every recorded use it ended and where each one stands now. */
export async function withdrawals(store: Store, only: { owner?: string; id?: string }) {
  const { results } = await store.db.prepare(`SELECT w.id, w.choice, json_extract(w.request,'$.type') AS type, w.created_at AS at,
      a.evidence, r.id AS requestId, r.specification, v.revision_id AS revision, v.version
    FROM proof_withdrawals w JOIN proof_answers a ON a.id=w.answer_id JOIN proof_requests r ON r.id=a.request_id
    LEFT JOIN proof_reviews v ON v.id=a.review_id
    WHERE (?1 IS NULL OR r.owner=?1) AND (?2 IS NULL OR w.id=?2) AND NOT ${repeated}
    ORDER BY w.created_at DESC, w.rowid DESC`).bind(only.owner ?? null, only.id ?? null).all<Row>()
  if (!results.length) return []
  const grants = await permissions(store), uses = await trace(store, undefined, grants)
  const other = results.some(row => row.choice === 'private_intake') ? await endedWith(store, grants) : null
  return results.map(row => {
    const { participant }: Specification = JSON.parse(row.specification)
    const choice = (JSON.parse(row.evidence) as AnswerEvidence).choices.find(item => item.id === row.choice)
    const given = grants.flatMap(grant => 'custody' in grant && grant.custody.requestId === row.requestId ? [grant] : [])
    // The same reach as the permission check: everything after private_intake, otherwise each choice for the same use.
    const over = new Set([...given.filter(grant => grant.withdrawals?.length
      && (row.choice === 'private_intake' || choice && dimensions.every(([one, many]) => grant[many].includes(choice.scope[one])))
      && (!row.revision || grant.custody.revision?.id === row.revision && grant.custody.revision.version === row.version)),
    ...row.choice === 'private_intake' && other ? other(row.requestId, row.at) : []].map(grant => grant.id))
    const all = new Set(given.map(grant => grant.id))
    const hit = uses.filter(use => use.grantIds.some(id => over.has(id)))
    return {
      id: row.id, requestId: row.requestId, type: row.type, at: row.at, everything: row.choice === 'private_intake',
      channel: choice?.scope.channel ?? null, language: choice?.language ?? null, participant,
      left: hit.filter(use => ended.includes(use.status)), down: hit.filter(use => use.status === 'removed'),
      allowed: uses.filter(use => !hit.includes(use) && use.grantIds.some(id => all.has(id)) && ![...ended, 'removed'].includes(use.status)),
    }
  })
}
export type Withdrawal = Awaited<ReturnType<typeof withdrawals>>[number]

/** Somebody still has something to take down, or has only just been able to learn of it. `moved` are the places that came
 *  along from another tool and can still show something of this person. */
export const open = ({ left, down, at }: Withdrawal, moved: string[]) => left.length > 0 || moved.length > 0 || !down.length && at > Date.now() - NEWS

export function nextStep(use: Use) {
  if (use.kind === 'managed') return 'Muslin closed it, and it no longer loads. What the page says about it, such as its description or a caption, stays until its code is taken out there. '
    + 'Once it is out, call placement.remove with this placementId.'
  if (use.deliveryId) return 'Call placement.remove with this deliveryId, then placement.reconcile until the controller confirms.'
  if (use.status === 'removal requested') return `${use.controller} was asked and has not confirmed. Look yourself or ask again. When it is gone, call placement.reconcile with this placementId and custodianReceipt.`
  return `Take it down with the tool that posted it, or ask ${use.controller} and log that with placement.remove and request. When it is gone, call placement.reconcile with this placementId and custodianReceipt.`
}
