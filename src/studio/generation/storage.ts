import type { GenerationJob, GenerationScope } from './types.ts';

interface GenerationStatement {
  bind(...values: (string | number | null)[]): GenerationStatement;
  first<T>(): Promise<T | null>;
}

export interface GenerationDatabase {
  prepare(query: string): GenerationStatement;
}

export interface StoredJob {
  fingerprint: string;
  credentialId: string;
  version: number;
  job: GenerationJob;
}

interface Row {
  fingerprint: string;
  credential_id: string;
  version: number;
  job: string;
}

export async function loadJob(db: GenerationDatabase, scope: GenerationScope, key: string): Promise<StoredJob | null> {
  const row = await db.prepare(`
    SELECT fingerprint, credential_id, version, job FROM studio_generation_jobs
    WHERE company_id = ? AND workspace_id = ? AND request_key = ?
  `).bind(scope.companyId, scope.workspaceId, key).first<Row>();
  return row && { fingerprint: row.fingerprint, credentialId: row.credential_id, version: row.version, job: JSON.parse(row.job) };
}

export async function hasPending(db: GenerationDatabase, scope: GenerationScope, fingerprint: string) {
  return db.prepare(`
    SELECT 1 FROM studio_generation_jobs WHERE company_id = ? AND workspace_id = ? AND fingerprint = ?
      AND state IN ('uncertain', 'running', 'importing') LIMIT 1
  `).bind(scope.companyId, scope.workspaceId, fingerprint).first();
}

/** Single SQLite write serializes key ownership and reservations across workspaces. */
export async function reserve(
  db: GenerationDatabase, scope: GenerationScope, fingerprint: string,
  credentialId: string, ceiling: number, job: GenerationJob, writeBatch?: import('../store.ts').WriteBatch,
) {
  const insert = db.prepare(`
    INSERT INTO studio_generation_jobs
      (company_id, workspace_id, request_key, fingerprint, credential_id, state, encumbered_micros, job)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?
    WHERE ? <= ? - COALESCE(
      (SELECT SUM(encumbered_micros) FROM studio_generation_jobs WHERE company_id = ?), 0)
      AND (? IS NULL OR ? <= ? - COALESCE(
        (SELECT SUM(encumbered_micros) FROM studio_generation_jobs
         WHERE company_id=? AND json_extract(job,'$.providerSpend.day')=?),0))
      AND (? IS NULL OR ? <= ? - COALESCE(
        (SELECT SUM(encumbered_micros) FROM studio_generation_jobs
         WHERE company_id=? AND json_extract(job,'$.providerSpend.day')=? AND json_extract(job,'$.providerSpend.agent')=?),0))
      AND NOT EXISTS (
        SELECT 1 FROM studio_generation_jobs WHERE company_id = ? AND workspace_id = ? AND fingerprint = ?
          AND state IN ('uncertain', 'running', 'importing'))
    ON CONFLICT (company_id, workspace_id, request_key) DO NOTHING
    RETURNING version
  `).bind(
    scope.companyId, scope.workspaceId, job.request.key, fingerprint, credentialId, job.state,
    job.encumberedMicros, JSON.stringify(job), job.encumberedMicros, ceiling, scope.companyId,
    scope.budget?.seedMicros??null, job.encumberedMicros, scope.budget?.seedMicros??null, scope.companyId, scope.budget?.day??null,
    scope.budget?.agentMicros??null, job.encumberedMicros, scope.budget?.agentMicros??null, scope.companyId, scope.budget?.day??null, scope.budget?.agent??null,
    scope.companyId, scope.workspaceId, fingerprint,
  );
  if (!writeBatch) return insert.first<{ version: number }>();
  // Consume the held authorization with the budget reservation, before submission.
  const [claim] = await writeBatch(insert as D1PreparedStatement);
  return claim.results[0] as { version: number } | undefined;
}

/** Stale polls lose the compare-and-swap. A receipt cannot belong to two jobs. */
export async function updateJob(
  db: GenerationDatabase, scope: GenerationScope, current: StoredJob, job: GenerationJob,
): Promise<StoredJob & { applied: boolean }> {
  const reference = job.receipt?.reference ?? null;
  const row = await db.prepare(`
    UPDATE studio_generation_jobs
    SET version = version + 1, state = ?, encumbered_micros = ?, provider_reference = ?, job = ?
    WHERE company_id = ? AND workspace_id = ? AND request_key = ? AND version = ?
      AND (? IS NULL OR NOT EXISTS (
        SELECT 1 FROM studio_generation_jobs WHERE company_id = ? AND credential_id = ? AND provider_reference = ?
          AND (workspace_id <> ? OR request_key <> ?)))
    RETURNING version
  `).bind(
    job.state, job.encumberedMicros, reference, JSON.stringify(job), scope.companyId, scope.workspaceId,
    job.request.key, current.version, reference, scope.companyId, current.credentialId, reference,
    scope.workspaceId, job.request.key,
  ).first<{ version: number }>();
  if (row) return { ...current, version: row.version, job, applied: true };
  const latest = await loadJob(db, scope, job.request.key);
  if (!latest) throw new Error('Generation job disappeared during update');
  return { ...latest, applied: false };
}
