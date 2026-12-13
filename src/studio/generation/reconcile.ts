import { extractMedia, identifyReceipt } from './gemini.ts';
import { sha256 } from './inputs.ts';
import { reportUsage } from './pricing.ts';
import { updateJob } from './storage.ts';
import type { GenerationDatabase, StoredJob } from './storage.ts';
import type { GeneratedOutput, GenerationIssue, GenerationObjects, GenerationOutcome, GenerationScope } from './types.ts';

const failedStatuses = new Set(['failed', 'cancelled', 'incomplete', 'requires_action', 'requires_continuation']);

/** Save the receipt before importing bytes. A stopped import resumes with GET. */
export async function recordObservation(
  db: GenerationDatabase, objects: GenerationObjects, scope: GenerationScope, stored: StoredJob,
  response: { body?: Record<string, unknown>; httpStatus?: number; refused: boolean }, candidate?: string,
): Promise<GenerationOutcome> {
  const { job } = stored;
  const { body, httpStatus, refused } = response;
  const identity = identifyReceipt(body, job, candidate);
  if (!body || !identity) {
    if (candidate && body) return { ok: false, code: 'receipt_mismatch' };
    const issue: GenerationIssue = refused ? 'provider_refused'
      : candidate ? 'provider_unavailable' : 'provider_result_unknown';
    const saved = await updateJob(db, scope, stored, {
      ...job, issue, httpStatus, ...(refused ? { state: 'failed', encumberedMicros: 0 } : {}),
    });
    return { ok: true, job: saved.job };
  }

  const measured = reportUsage(job.request.kind, body.usage);
  const receipt = {
    usage: job.receipt?.usage, ...identity, ...measured,
    observedAt: new Date().toISOString(),
  };
  const completed = receipt.status === 'completed';
  const failed = failedStatuses.has(receipt.status);
  const terminal = completed || failed;
  if (job.state === 'importing' && !completed) return { ok: true, job };

  const received = {
    ...job, receipt, httpStatus,
    encumberedMicros: terminal && measured.meteredMicros !== undefined
      ? measured.meteredMicros : Math.max(job.encumberedMicros, measured.meteredMicros ?? 0),
  };
  if (!completed) {
    const running = receipt.status === 'in_progress';
    const saved = await updateJob(db, scope, stored, {
      ...received, state: running ? 'running' : failed ? 'failed' : 'uncertain',
      issue: running ? undefined : failed ? 'provider_failed' : 'provider_result_unknown',
    });
    return { ok: true, job: saved.job };
  }

  const media = extractMedia(body, job.request.kind);
  const importing = await updateJob(db, scope, stored, {
    ...received, state: 'importing', issue: media ? 'output_pending' : 'invalid_provider_output',
  });
  if (!media || !importing.applied) return { ok: true, job: importing.job };
  const digest = await sha256(media.bytes);
  const output: GeneratedOutput = {
    key: `generation/${job.id}/${digest}`, sha256: digest, mime: media.mime,
    origin: {
      kind: 'generated',
      label: job.request.kind === 'image' ? 'AI-generated image' : 'AI-generated video',
      generationId: job.id, provider: job.estimate.provider, model: job.estimate.model,
      providerReference: receipt.reference, evidenceEligible: false,
    },
  };
  try {
    const result = await objects.put(output.key, media.bytes, { httpMetadata: { contentType: output.mime } });
    if (result === null) throw new Error('Output write declined');
  } catch {
    const saved = await updateJob(db, scope, importing, { ...importing.job, issue: 'output_storage_unavailable' });
    return { ok: true, job: saved.job };
  }
  const saved = await updateJob(db, scope, importing, { ...importing.job, state: 'completed', issue: undefined, output });
  return { ok: true, job: saved.job };
}
