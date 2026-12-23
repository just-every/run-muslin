import { undoSelection } from '../imported.ts'
import { hash, type Input, type Store } from '../store.ts'

// Records that change what may be done with something, as against records that only use it.
const changes = ['grant', 'withdrawal', 'removal', 'removal-request', 'managed-revision', 'placement-result', 'capture-event']

function strings(value: unknown, into = new Set<string>()): Set<string> {
  if (typeof value === 'string') {
    // The studio trims what it is sent, so an ID between spaces names the same record.
    if (/^[A-Za-z0-9_.:-]{1,160}$/.test(value.trim())) into.add(value.trim())
  } else if (value && typeof value === 'object') for (const item of Object.values(value)) strings(item, into)
  return into
}

// Acts that only take away. Another change to the same original must not leave a permission or a link standing.
const takesAway = ['rights.record_withdrawal', 'placement.remove']

/** What is recorded about the things a call names. A person says yes to a call while this stands, which may be
 * weeks after it was asked, so other work in the studio must leave it alone. */
export async function standing(store: Store, action: string, input: Input) {
  const { results } = await store.db.prepare(`WITH named(id) AS (SELECT value FROM json_each(?1)),
    things(id) AS (SELECT id FROM studio_records WHERE id IN named
      UNION SELECT id FROM studio_library_assets WHERE id IN named
      UNION SELECT cut_id FROM studio_delivery WHERE id IN named),
    used(id) AS (SELECT id FROM things UNION SELECT asset_id FROM studio_ingredients WHERE record_id IN things)
    SELECT 'record' AS source, id, body AS state FROM studio_records
      WHERE id IN named OR kind IN (SELECT value FROM json_each(?2))
        AND EXISTS(SELECT 1 FROM json_each(studio_records.body) WHERE value IN used)
    UNION ALL SELECT 'erased', asset_id, erased_at FROM studio_erased WHERE asset_id IN used
    UNION ALL SELECT 'delivery', id, body FROM studio_delivery WHERE id IN named
    UNION ALL SELECT 'delivery-event', id, body FROM studio_delivery_events WHERE id IN named
    UNION ALL SELECT 'import', id, revision FROM studio_import WHERE id IN named
    ORDER BY source, id`)
    .bind(JSON.stringify([...strings(input)]), JSON.stringify(takesAway.includes(action) ? [] : changes)).all()
  // An undo names a set, not its records. A yes covers the ones that were in it when it was asked.
  const set = action === 'import.undo' ? (await undoSelection(store, input)).map(({ source, revision }) => [source.id, revision]).sort() : []
  // Erasing a request takes the answer with it, so a yes from before the person answered does not cover that.
  const answers = action === 'proof.erase' && typeof input.requestId === 'string' ? (await store.db.prepare(
    'SELECT id FROM proof_answers WHERE request_id=? ORDER BY id').bind(input.requestId.trim()).all()).results : []
  const more = [...set.length ? [set] : [], ...answers.length ? [answers] : []]
  return hash(new TextEncoder().encode(JSON.stringify(more.length ? [results, ...more] : results)))
}
