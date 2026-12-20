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

export async function originDelivery(store: Store, id: string, latest: number) {
  const revisions = Array.from({ length: latest }, (_, index) => ({
    revision: index + 1, recordedAtPublication: false, days: [] as Day[],
  }))
  try {
    const rows = await store.db.prepare(`SELECT revision, published, utc_day AS utcDay,
      get_200 AS get200, get_304 AS get304 FROM studio_managed_origin
      WHERE placement_id=? AND revision<=? ORDER BY revision, utc_day`).bind(id, latest).all<Bucket>()
    for (const { revision, published, ...day } of rows.results) {
      const entry = revisions[revision - 1]
      if (published) entry.recordedAtPublication = true
      entry.days.push(day)
    }
  } catch {
    return { status: 'unavailable' }
  }
  return { status: 'recordedOnly', revisions: revisions.map(({ revision, recordedAtPublication, days }) => ({
    revision, coverage: recordedAtPublication ? 'fromPublication' : days.length ? 'partial' : 'unknown',
    days: days.length ? days : null,
  })) }
}
