import { hash, Refusal, type Input, type Store } from '../store.ts'

function day(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value
}

// One current row per reservation. Never join calls, receipts or output history.
// The ledger column drives enforcement even when the receipt has no meter.
const period = `WITH jobs AS (
  SELECT request_key AS key, version, state, encumbered_micros AS encumberedMicros,
    json_extract(job,'$.providerSpend.day') AS day,
    json_extract(job,'$.id') AS jobId, json_extract(job,'$.request.kind') AS kind,
    json_extract(job,'$.estimate.estimateMicros') AS estimateMicros,
    json_extract(job,'$.estimate.reserveMicros') AS reservedMicros,
    json_extract(job,'$.receipt.meteredMicros') AS meteredMicros,
    json_extract(job,'$.receipt.reference') IS NOT NULL AS hasReference
  FROM studio_generation_jobs WHERE company_id=? AND workspace_id=?
), selected AS (
  SELECT *, max(0,reservedMicros-encumberedMicros) AS releasedMicros,
    state IN ('uncertain','running','importing') AS pending
  FROM jobs WHERE day>=? AND day<?
)`

const summary = `SELECT count(*) AS jobs, sum(version) AS revisions,
  (SELECT count(*) FROM jobs WHERE day IS NULL) AS excludedUndatedJobs,
  sum(estimateMicros) AS estimateMicros, sum(reservedMicros) AS reservedMicros,
  sum(encumberedMicros) AS encumberedMicros, sum(releasedMicros) AS releasedMicros,
  sum(max(0,encumberedMicros-reservedMicros)) AS aboveReserveMicros,
  count(meteredMicros) AS meteredJobs, sum(meteredMicros) AS meteredMicros,
  count(*)-count(meteredMicros) AS unmeteredJobs,
  sum(CASE WHEN meteredMicros IS NULL THEN encumberedMicros ELSE 0 END) AS unmeteredEncumberedMicros,
  sum(pending) AS pendingJobs, sum(pending*encumberedMicros) AS pendingMicros,
  sum(state='uncertain') AS uncertainJobs,
  sum((state='uncertain')*encumberedMicros) AS uncertainMicros,
  sum(state='failed') AS failedJobs
  FROM selected`

export async function generationSpend(store: Store, company: string, input: Input) {
  const { from, until, limit = 20, cursor } = input
  if (Object.keys(input).some(k => !['from', 'until', 'limit', 'cursor'].includes(k)) ||
      !day(from) || !day(until) || from >= until)
    throw new Refusal('Supply UTC days from (inclusive) and until (exclusive) as YYYY-MM-DD, with optional limit and cursor.')
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 50)
    throw new Refusal('Use a limit from 1 to 50.')
  if (cursor !== undefined && (typeof cursor !== 'string' || !/^[a-f0-9]{64}\.[1-9]\d{0,14}$/.test(cursor)))
    throw new Refusal('Use nextCursor from the preceding page.')
  const offset = cursor === undefined ? 0 : Number(cursor.split('.')[1])
  const scope = [company, 'studio:' + store.actor, from, until]
  // D1 batch keeps the whole-period totals and bounded page on one snapshot.
  const [counts, page] = await store.db.batch<Record<string, unknown>>([
    store.db.prepare(period + summary).bind(...scope),
    store.db.prepare(period + `SELECT key, jobId, day, kind, state, hasReference,
      estimateMicros, reservedMicros, encumberedMicros, releasedMicros, meteredMicros
      FROM selected ORDER BY pending DESC, encumberedMicros DESC, day, key LIMIT ? OFFSET ?`)
      .bind(...scope, limit, offset),
  ])
  const { revisions, excludedUndatedJobs, ...totals } = counts.results[0] as Record<string, number | null>
  for (const [field, value] of Object.entries(totals)) {
    if (totals.jobs === 0 && value === null && field !== 'meteredMicros') totals[field] = 0
    if (value !== null && !Number.isSafeInteger(value)) throw new Refusal('Use a shorter period for exact totals.')
  }
  // Reservations are append-only and every update increments the row version.
  const snapshot = await hash(new TextEncoder().encode(JSON.stringify([scope, revisions, totals.jobs])))
  if (cursor !== undefined && (cursor !== snapshot + '.' + offset || offset >= (totals.jobs ?? 0)))
    throw new Refusal('Invalid or stale cursor. Restart the period without a cursor.')
  const next = offset + page.results.length
  return {
    from, until, basis: 'UTC reservation day [from, until), current state for this sponsor only',
    currency: 'USD', microsPerUnit: 1_000_000, excludedUndatedJobs,
    coverage: 'Whole period on every page. Metered prices recorded usage at the saved tariff, including pending jobs. Missing costs are unknown. Billing and company balance unknown.',
    overlap: 'Pending includes uncertain, running and importing. Pending and unmetered are overlapping subsets of encumbered. Released is the positive drop from original reserve per job. Do not add estimates or meter to reservations.',
    totals: { ...totals, actualChargeMicros: null },
    items: page.results.map(row => ({ ...row, hasReference: Boolean(row.hasReference) })),
    nextCursor: next < (totals.jobs ?? 0) ? snapshot + '.' + next : null,
  }
}
