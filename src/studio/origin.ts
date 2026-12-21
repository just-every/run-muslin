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

type Day = { utcDay: string; get200: number; get304: number }
type Bucket = Day & { revision: number; published: number }

type Series = { status: string; revisions?: { revision: number; coverage: string; days: Day[] | null }[] }

export async function originDelivery(store: Store, links: { id: string; revision: number }[]) {
  const buckets = new Map<string, Bucket[]>(links.map(link => [link.id, []]))
  try {
    const rows = await store.db.prepare(`SELECT placement_id AS id, revision, published, utc_day AS utcDay,
      get_200 AS get200, get_304 AS get304 FROM studio_managed_origin
      WHERE placement_id IN (SELECT value FROM json_each(?)) ORDER BY placement_id, revision, utc_day`)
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
