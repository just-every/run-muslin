import { lastSaidNo, undoSelection } from '../imported.ts'
import type { Input, Store } from '../store.ts'

// Records that change what may be done with something, as against records that only use it.
const changes = ['grant', 'withdrawal', 'removal', 'removal-request', 'managed-revision', 'placement-result', 'capture-event']

// What a person and an agent read when one of these ends a request. No ID and no personal detail belongs here.
const names: Record<string, string> = {
  grant: 'the permissions', withdrawal: 'the withdrawals', removal: 'what was taken down', 'removal-request': 'what was taken down',
  'managed-revision': 'the public link', 'placement-result': 'the results', 'capture-event': 'the capture',
  brief: 'the brief', cut: 'the version', placement: 'the placement', sequence: 'the sequence',
  erased: 'what was erased', delivery: 'the delivery', 'delivery-event': 'the delivery', import: 'the imported records',
}
const other = 'the record it names'

function strings(value: unknown, into = new Set<string>()): Set<string> {
  if (typeof value === 'string') {
    // The studio trims what it is sent, so an ID between spaces names the same record.
    if (/^[A-Za-z0-9_.:-]{1,160}$/.test(value.trim())) into.add(value.trim())
  } else if (value && typeof value === 'object') for (const item of Object.values(value)) strings(item, into)
  return into
}

// Acts that only take away. Another change to the same original must not leave a permission or a link standing.
const takesAway = ['rights.record_withdrawal', 'placement.remove']

const id = (value: unknown) => typeof value === 'string' ? value.trim() : ''

/** What is recorded about the things a call names, under names a person understands. A person says yes to a call while
 * this stands, which may be weeks after it was asked, so other work in the studio must leave it alone. */
export async function standing(store: Store, action: string, input: Input): Promise<Record<string, unknown>> {
  const all = async (sql: string, ...values: unknown[]) => (await store.db.prepare(sql).bind(...values).all()).results
  const reads: Record<string, unknown[]> = { [other]: [] }
  const rows = await all(`WITH named(id) AS (SELECT value FROM json_each(?1)),
    things(id) AS (SELECT id FROM studio_records WHERE id IN named
      UNION SELECT id FROM studio_library_assets WHERE id IN named
      UNION SELECT cut_id FROM studio_delivery WHERE id IN named),
    used(id) AS (SELECT id FROM things UNION SELECT asset_id FROM studio_ingredients WHERE record_id IN things)
    SELECT kind AS source, id, body AS state FROM studio_records
      WHERE id IN named OR kind IN (SELECT value FROM json_each(?2))
        AND EXISTS(SELECT 1 FROM json_each(studio_records.body) WHERE value IN used)
    UNION ALL SELECT 'erased', asset_id, erased_at FROM studio_erased WHERE asset_id IN used
    UNION ALL SELECT 'delivery', id, body FROM studio_delivery WHERE id IN named
    UNION ALL SELECT 'delivery-event', id, body FROM studio_delivery_events WHERE id IN named
    UNION ALL SELECT 'import', id, revision FROM studio_import WHERE id IN named
    ORDER BY source, id`, JSON.stringify([...strings(input)]), JSON.stringify(takesAway.includes(action) ? [] : changes))
  for (const row of rows) (reads[names[String(row.source)] ?? other] ??= []).push(row)
  // An undo names a set, not its records. A yes covers the ones that were in it when it was asked.
  if (action === 'import.undo') reads['the records in this import'] = (await undoSelection(store, input)).map(({ source, revision }) => [source.id, revision]).sort()
  // Erasing a request takes the answers with it, so a yes from before the person answered does not cover that.
  // A stop list erases the requests it names just the same.
  const again = action === 'archive.restore' ? (input.stops as Input | null | undefined)?.erasedRequests : undefined
  const erased = action === 'proof.erase' && id(input.requestId) ? [id(input.requestId)] : Array.isArray(again) ? again.map(row => id(row?.id)) : []
  if (erased.length)
    reads['the customer\'s answers'] = await all('SELECT id FROM proof_answers WHERE request_id IN (SELECT value FROM json_each(?)) ORDER BY id', JSON.stringify(erased))
  // A yes to a mail does not outlast the answer it asks for, nor anything the customer took back since. An answer to
  // another mail leaves it alone. So does opening the page, which changes the link's row as well.
  if (action === 'proof.request.send') {
    const link = [id(input.linkId), id(input.requestId)]
    reads['the customer\'s private link'] = await all('SELECT id,packet_digest,revoked_at FROM proof_links WHERE id=? AND request_id=?', ...link)
    reads['the customer\'s answers'] = await all(`SELECT a.id FROM proof_answers a JOIN proof_links l
      ON l.request_id=a.request_id AND l.review_id IS a.review_id WHERE l.id=? AND l.request_id=? ORDER BY a.id`, ...link)
    ;(reads['the withdrawals'] ??= []).push(...await all(`SELECT w.id FROM proof_withdrawals w
      JOIN proof_answers a ON a.id=w.answer_id WHERE a.request_id=? ORDER BY w.id`, id(input.requestId)))
    // Nor a no the same person gave to another request since. The page did not say so when the owner was asked.
    const [person] = await all(`SELECT json_extract(specification,'$.participant.contact') AS contact FROM proof_requests WHERE id=?`, id(input.requestId))
    if (person && await lastSaidNo(store, String(person.contact))) reads['the customer\'s answers'].push('no')
  }
  return reads
}
