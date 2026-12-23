import type { WriteBatch } from '../store.ts';
import type { StoredOriginal } from '../stored.ts';
import { validateMedia } from './format.ts';
import { CHUNK_CHARS, decodeBase64, LibraryError, MAX_ASSET_BYTES, parseInput } from './input.ts';
import type { Evidence, Origin } from './input.ts';
import { packEvidence, unpackEvidence, type AssetProvenance, type VerifiedCapture } from './provenance.ts';

export { LibraryError } from './input.ts';
export type { Evidence, LibraryErrorCode, Origin } from './input.ts';

export interface Asset {
  id: string;
  name: string;
  mime: string;
  origin: Origin;
  digest: string;
  source: string;
  rightsRef: string;
  createdAt: string;
  capturedAt?: string;
  actor: string;
  evidence?: Evidence;
  provenance: AssetProvenance;
  byteLength: number;
}

type AssetRow = Omit<Asset, 'evidence' | 'capturedAt' | 'provenance'> & {
  evidence: string | null;
  capturedAt: string | null;
};

type Chunk = { ordinal: number; base64: string };

const columns = `id, name, mime, origin, digest, source, rights_ref AS rightsRef, created_at AS createdAt,
  captured_at AS capturedAt, actor, evidence, byte_length AS byteLength`;

function toAsset({ evidence, capturedAt, ...row }: AssetRow): Asset {
  const facts = unpackEvidence(row.origin, row.digest, evidence);
  return { ...row, ...facts, ...(capturedAt === null ? {} : { capturedAt }) };
}

// Use the same receipt predicate for single originals and film selections.
const generationJob = `SELECT json_extract(job, '$.id') FROM studio_generation_jobs
  WHERE state='completed' AND json_extract(job, '$.output.key')=a.source
    AND json_extract(job, '$.output.sha256')=a.digest AND json_extract(job, '$.output.mime')=a.mime
    AND json_extract(job, '$.output.origin.kind')='generated' LIMIT 1`;

function classified(asset: Asset, jobId?: string | null): Asset {
  if (asset.origin !== 'generated') return asset;
  return jobId
    ? { ...asset, provenance: { status: 'verified', kind: 'generation', jobId, outputSha256: asset.digest } }
    : { ...asset, origin: 'unverified' };
}

async function classifyGeneration(db: D1Database, asset: Asset): Promise<Asset> {
  if (asset.origin !== 'generated') return asset;
  const row = await db.prepare(`SELECT (${generationJob}) AS jobId FROM (SELECT ? AS source, ? AS digest, ? AS mime) a`)
    .bind(asset.source, asset.digest, asset.mime).first<{ jobId: string | null }>();
  return classified(asset, row?.jobId);
}

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function storageError(action: string, cause?: unknown, name?: string): LibraryError {
  return new LibraryError('storage_error', `Private media storage failed to ${action}`, undefined, name, { cause });
}

export function ingest(db: D1Database, actor: string, input: Record<string, unknown>, writeBatch?: WriteBatch,
  stored?: StoredOriginal): Promise<Asset> {
  return writeAsset(db, actor, input, undefined, writeBatch, stored);
}

// This entry point receives evidence from trusted server-side capture code.
export function ingestObservedCapture(db: D1Database, actor: string, input: Record<string, unknown>,
  observation: VerifiedCapture): Promise<Asset> {
  return writeAsset(db, actor, input, observation);
}

async function writeAsset(db: D1Database, actor: string, input: Record<string, unknown>,
  observation?: VerifiedCapture, writeBatch?: WriteBatch, held?: StoredOriginal): Promise<Asset> {
  const parsed = parseInput(actor, input, held?.bytes);
  const claimedOrigin = parsed.origin;
  const supplied = parsed.evidence === null ? undefined : JSON.parse(parsed.evidence) as Evidence;
  const provenance = observation ?? { status: 'supplied', claimedOrigin } as const;
  const classified = observation ? 'product' : claimedOrigin === 'company' || claimedOrigin === 'generated'
    ? claimedOrigin : 'unverified';
  const data = { ...parsed, origin: classified, evidence: packEvidence(supplied, provenance) };
  await validateMedia(data.mime, data.bytes, data.name);
  const digest = await sha256(data.bytes);
  if (observation && observation.outputSha256 !== digest) {
    throw new LibraryError('source_conflict', 'Capture bytes differ from the observed output', 'bytesBase64', data.name);
  }
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  // The observed take can be attached only while its authorization is open.
  const captureOpen = observation ? `AND NOT EXISTS (
    SELECT 1 FROM studio_records WHERE kind='capture-event' AND
      json_extract(body,'$.captureId')=? AND json_extract(body,'$.state')='cancelled'
  )` : '';
  const captureArgs = observation ? [observation.captureId] : [];
  let stored: AssetRow | undefined;
  try {
    // The losing side of a replay has no row with its proposed ID, so it writes no chunks.
    const statements = [
      db.prepare(`INSERT INTO studio_library_assets
        (id, name, mime, origin, digest, source, rights_ref, created_at, captured_at, actor, evidence, byte_length)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE NOT EXISTS (
          SELECT 1 FROM studio_library_assets
          WHERE digest=? AND (
            (?='product' AND origin IN ('generated','customer')) OR
            (? IN ('company','generated') AND origin IN ('product','unverified','customer','third-party','generated') AND origin<>?)
          )
        )
        ${captureOpen} ON CONFLICT (source, digest) DO NOTHING`)
        .bind(id, data.name, data.mime, data.origin, digest, data.source, data.rightsRef,
          createdAt, data.capturedAt, actor, data.evidence, data.bytes.length, digest, data.origin, data.origin, data.origin, ...captureArgs),
    ];
    const characters = Math.ceil(data.bytes.length / 3) * 4;
    for (let start = 0; start < characters; start += CHUNK_CHARS) {
      const end = Math.min(start + CHUNK_CHARS, characters);
      const chunk = held?.slice(start, end) ?? { sql: '?', key: data.base64.slice(start, end) };
      statements.push(db.prepare(`INSERT INTO studio_library_chunks (asset_id, ordinal, base64)
        SELECT id, ${start / CHUNK_CHARS}, ${chunk.sql} FROM studio_library_assets WHERE id = ?`).bind(chunk.key, id));
    }
    const lookup = db.prepare(`SELECT ${columns} FROM studio_library_assets WHERE source = ? AND digest = ? ${captureOpen}`)
      .bind(data.source, digest, ...captureArgs);
    // A matching original needs only a read and the provenance checks below.
    // A concurrent insert after this lookup must still fail the guarded write.
    if (writeBatch) stored = await lookup.first<AssetRow>() ?? undefined;
    if (!stored) {
      statements.push(lookup);
      const results = writeBatch
        ? await writeBatch(statements[0]!, statements.slice(1))
        : await db.batch<AssetRow>(statements);
      if (results.length !== statements.length || results.some(result => !result.success)) {
        throw new Error('Incomplete ingest transaction');
      }
      stored = results[results.length - 1]?.results[0] as AssetRow | undefined;
    }
  } catch (cause) {
    if (writeBatch) throw cause;
    throw storageError('ingest the original', cause, data.name);
  }

  if (!stored) throw new LibraryError('source_conflict',
    observation ? 'Capture was cancelled or conflicts with the existing source classification' : 'Preserve the classification of these bytes',
    'origin', data.name);
  const fields = ['mime', 'origin', 'rightsRef', 'capturedAt'] as const;
  for (const field of fields) {
    if (data[field] !== null && stored[field] !== data[field]) {
      throw new LibraryError('source_conflict', 'This source and digest already have different provenance',
        field, data.name);
    }
  }
  try {
    const asset = toAsset(stored);
    if (!observation && asset.provenance.status === 'supplied' && asset.provenance.claimedOrigin !== claimedOrigin) {
      throw new LibraryError('source_conflict', 'This source and digest already have a different origin', 'origin', data.name);
    }
    if (JSON.stringify(asset.provenance) !== JSON.stringify(provenance) ||
        (supplied !== undefined && JSON.stringify(asset.evidence) !== JSON.stringify(supplied))) {
      throw new LibraryError('source_conflict', 'This source and digest already have different evidence', 'evidence', data.name);
    }
    return await classifyGeneration(db, asset);
  } catch (cause) {
    if (cause instanceof LibraryError) throw cause;
    throw new LibraryError('asset_corrupt', 'Stored original has invalid metadata', 'id', stored.name, { cause });
  }
}

export async function search(db: D1Database): Promise<Asset[]> {
  try {
    const result = await db.prepare(`SELECT ${columns} FROM studio_library_assets ORDER BY created_at DESC, id`)
      .all<AssetRow>();
    if (!result.success) throw new Error('Asset query failed');
    const assets: Asset[] = [];
    for (const row of result.results) assets.push(await classifyGeneration(db, toAsset(row)));
    return assets;
  } catch (cause) {
    throw storageError('list originals', cause);
  }
}

function validateId(id: string): void {
  if (typeof id !== 'string' || !id.trim() || id.length > 255) {
    throw new LibraryError('invalid_input', 'Expected an original media ID', 'id');
  }
}

/** What is on record about an original, without loading its bytes. */
export async function describe(db: D1Database, id: string): Promise<Asset> {
  validateId(id);
  const row = await db.prepare(`SELECT ${columns} FROM studio_library_assets WHERE id = ?`).bind(id).first<AssetRow>();
  if (!row) throw new LibraryError('asset_not_found', 'Original media was not found', 'id');
  return classifyGeneration(db, toAsset(row));
}

export async function read(db: D1Database, id: string): Promise<{ asset: Asset; bytes: Uint8Array<ArrayBuffer> }> {
  validateId(id);
  let assets: D1Result<AssetRow>;
  let chunks: D1Result<Chunk>;
  try {
    // Both reads share one snapshot, including when erase runs concurrently.
    const results = await db.batch<AssetRow | Chunk>([
      db.prepare(`SELECT ${columns} FROM studio_library_assets WHERE id = ?`).bind(id),
      db.prepare('SELECT ordinal, base64 FROM studio_library_chunks WHERE asset_id = ? ORDER BY ordinal').bind(id),
    ]);
    [assets, chunks] = results as [D1Result<AssetRow>, D1Result<Chunk>];
    if (!assets?.success || !chunks?.success) throw new Error('Original query failed');
  } catch (cause) {
    throw storageError('read the original', cause);
  }

  const row = assets.results[0];
  if (!row) throw new LibraryError('asset_not_found', 'Original media was not found', 'id');
  return verifyOriginal(row, chunks.results, asset => classifyGeneration(db, asset));
}

async function verifyOriginal(row: AssetRow, chunks: Chunk[], classify: (asset: Asset) => Asset | Promise<Asset>) {
  try {
    if (!Number.isInteger(row.byteLength) || row.byteLength < 1 || row.byteLength > MAX_ASSET_BYTES) {
      throw new Error('Invalid stored length');
    }
    const bytes = new Uint8Array(row.byteLength);
    const encodedLength = Math.ceil(bytes.length / 3) * 4;
    let offset = 0;
    for (const [ordinal, chunk] of chunks.entries()) {
      const expected = Math.min(CHUNK_CHARS, encodedLength - ordinal * CHUNK_CHARS);
      if (chunk.ordinal !== ordinal || chunk.base64.length !== expected) throw new Error('Invalid chunk layout');
      const part = decodeBase64(chunk.base64);
      bytes.set(part, offset);
      offset += part.length;
    }
    if (offset !== bytes.length || await sha256(bytes) !== row.digest) throw new Error('Original digest mismatch');
    return { asset: await classify(toAsset(row)), bytes };
  } catch (cause) {
    throw new LibraryError('asset_corrupt', 'Stored original failed its integrity check', 'id', row.name, { cause });
  }
}

async function selectionRows<T>(query: D1PreparedStatement) {
  try {
    const result = await query.all<T>();
    if (!result.success) throw new Error('Original query failed');
    return result.results;
  } catch (cause) {
    throw storageError('read the selected originals', cause);
  }
}

// Originals are immutable. Preflight the whole selection before loading any
// chunks, then verify each group against those exact lengths and digests.
// The ingredient triggers fence concurrent erasure at the eventual write.
export async function* readSelection(db: D1Database, ids: string[], maxMiB: number) {
  const unique = [...new Set(ids)];
  unique.forEach(validateId);
  type Selected = AssetRow & { jobId: string | null };
  const rows = await selectionRows<Selected>(db.prepare(`SELECT ${columns},
    CASE WHEN origin='generated' THEN (${generationJob}) END AS jobId
    FROM studio_library_assets a WHERE id IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(unique)));
  const byId = new Map(rows.map(row => [row.id, row]));
  const ordered = unique.map(id => {
    const row = byId.get(id);
    if (!row) throw new LibraryError('asset_not_found', 'Missing original revision ' + id, 'id');
    return row;
  });
  if (ordered.reduce((sum, row) => sum + row.byteLength, 0) > maxMiB * 1024 ** 2) {
    throw new LibraryError('asset_too_large', `Select exact originals totaling at most ${maxMiB} MiB`, 'sources');
  }

  // One D1 binding even for 128 IDs. Keep each base64 response
  // within the same byte budget as a single maximum-sized original.
  for (let at = 0; at < ordered.length;) {
    const first = at;
    let size = 0;
    do {
      size += ordered[at++].byteLength;
    } while (at < ordered.length && size + ordered[at].byteLength <= MAX_ASSET_BYTES);
    const group = ordered.slice(first, at);
    const chunks = await selectionRows<Chunk & { asset_id: string }>(db.prepare(`
      SELECT asset_id, ordinal, base64 FROM studio_library_chunks
      WHERE asset_id IN (SELECT value FROM json_each(?)) ORDER BY asset_id, ordinal`)
      .bind(JSON.stringify(group.map(row => row.id))));
    const parts = new Map<string, Chunk[]>();
    for (const chunk of chunks) {
      if (!parts.has(chunk.asset_id)) parts.set(chunk.asset_id, []);
      parts.get(chunk.asset_id)!.push(chunk);
    }
    for (const { jobId, ...row } of group) {
      yield await verifyOriginal(row, parts.get(row.id) ?? [], asset => classified(asset, jobId));
    }
  }
}

export async function erase(db: D1Database, id: string, preceding: D1PreparedStatement[] = [], following: D1PreparedStatement[] = []): Promise<void> {
  validateId(id);
  try {
    const results = await db.batch([...preceding, db.prepare('DELETE FROM studio_library_assets WHERE id = ?').bind(id), ...following]);
    if (results.some(result => !result.success)) throw new Error('Original deletion failed');
  } catch (cause) {
    throw storageError('erase the original', cause);
  }
}
