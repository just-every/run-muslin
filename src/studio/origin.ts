import type { Store } from './store.ts'

// Bind the revision chosen for this response, even if publication overtakes
// the write. Only a fresh publication can establish a recorded zero.
export async function recordOrigin(store: Store, id: string, revision: number, event: 'publish' | 200 | 304,
  at = new Date().toISOString()) {
  try {
    await store.db.prepare(`INSERT INTO studio_managed_origin
      (placement_id, revision, utc_day, published, get_200, get_304) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(placement_id, revision, utc_day) DO UPDATE SET
        published=max(published, excluded.published),
        get_200=get_200+excluded.get_200, get_304=get_304+excluded.get_304`)
      .bind(id, revision, at.slice(0, 10),
        Number(event === 'publish'), Number(event === 200), Number(event === 304)).run()
  } catch {
    // An older schema or an unavailable counter must never deny authorized bytes
    // or turn a committed publication into a failed operation.
  }
}

/** Count one visit through a placement's link. A visitor still arrives when the counter is unavailable. */
export async function recordVisit(store: Store, id: string, revision: number, at = new Date().toISOString()) {
  try {
    await store.db.prepare(`INSERT INTO studio_managed_origin (placement_id, revision, utc_day, visits) VALUES (?, ?, ?, 1)
      ON CONFLICT(placement_id, revision, utc_day) DO UPDATE SET visits=visits+1`)
      .bind(id, revision, at.slice(0, 10)).run()
  } catch {
    // As above.
  }
}

type Day = { utcDay: string; get200: number; get304: number }
type Bucket = Day & { revision: number; published: number }

type Series = { status: string; revisions?: { revision: number; coverage: string; days: Day[] | null }[] }

export async function originDelivery(store: Store, links: { id: string; revision: number }[]) {
  const buckets = new Map<string, Bucket[]>(links.map(link => [link.id, []]))
  try {
    const rows = await store.db.prepare(`SELECT placement_id AS id, revision, published, utc_day AS utcDay,
      get_200 AS get200, get_304 AS get304 FROM studio_managed_origin
      WHERE placement_id IN (SELECT value FROM json_each(?)) AND (published OR get_200 OR get_304)
      ORDER BY placement_id, revision, utc_day`)
      .bind(JSON.stringify([...buckets.keys()])).all<Bucket & { id: string }>()
    for (const { id, ...bucket } of rows.results) buckets.get(id)!.push(bucket)
  } catch {
    return new Map<string, Series>(links.map(link => [link.id, { status: 'unavailable' }]))
  }
  return new Map<string, Series>(links.map(({ id, revision: latest }) => [id, {
    status: 'recordedOnly',
    revisions: Array.from({ length: latest }, (_, index) => {
      const own = buckets.get(id)!.filter(bucket => bucket.revision === index + 1)
      const days = own.map(({ utcDay, get200, get304 }) => ({ utcDay, get200, get304 }))
      return { revision: index + 1,
        coverage: own.some(bucket => bucket.published) ? 'fromPublication' : days.length ? 'partial' : 'unknown',
        days: days.length ? days : null }
    }),
  }]))
}

type Visits = { status: string; total: number | null; coverage?: string; days?: { utcDay: string; revision: number; visits: number }[] }

/** Visits through each placement's own link. Only a recorded start makes zero mean nobody came. */
export async function linkVisits(store: Store, ids: string[]) {
  const rows = new Map<string, { utcDay: string; revision: number; published: number; visits: number }[]>(ids.map(id => [id, []]))
  try {
    const { results } = await store.db.prepare(`SELECT placement_id AS id, revision, published, utc_day AS utcDay, visits
      FROM studio_managed_origin WHERE placement_id IN (SELECT value FROM json_each(?)) ORDER BY placement_id, utc_day, revision`)
      .bind(JSON.stringify(ids)).all<{ id: string; utcDay: string; revision: number; published: number; visits: number }>()
    for (const { id, ...row } of results) rows.get(id)!.push(row)
  } catch {
    return new Map<string, Visits>(ids.map(id => [id, { status: 'unavailable', total: null }]))
  }
  return new Map<string, Visits>([...rows].map(([id, own]) => {
    const days = own.filter(row => row.visits).map(({ utcDay, revision, visits }) => ({ utcDay, revision, visits }))
    const started = own.some(row => row.published && row.revision === 1)
    return [id, { status: 'recordedOnly', coverage: started ? 'fromPublication' : days.length ? 'partial' : 'unknown',
      total: started || days.length ? days.reduce((sum, day) => sum + day.visits, 0) : null, days }]
  }))
}
