import { generationProtocol } from './config.ts';
import { jsonObject } from './inputs.ts';
import type { GeneratedOutput, GenerationJob } from './types.ts';

export type GenerationFetch = (request: Request) => Promise<Response>;
export const validReference = (value: unknown): value is string =>
  typeof value === 'string' && /^v1_[A-Za-z0-9_-]{1,300}$/.test(value);

const refusalStatuses = new Map([
  [400, 'INVALID_ARGUMENT'], [401, 'UNAUTHENTICATED'], [403, 'PERMISSION_DENIED'],
  [404, 'NOT_FOUND'], [429, 'RESOURCE_EXHAUSTED'],
]);
const interactionStatuses = new Set([
  'in_progress', 'completed', 'failed', 'cancelled', 'incomplete', 'requires_action', 'requires_continuation',
]);
const maxResponseBytes = 24 * 1024 * 1024;

function createBody(job: GenerationJob, prompt: string) {
  const request = job.request;
  return {
    model: job.estimate.model,
    input: [{ type: 'text', text: prompt }],
    background: true,
    store: true,
    labels: { muslin_job: job.id },
    response_format: request.kind === 'image'
      ? { type: 'image', aspect_ratio: '1:1', image_size: '1K', mime_type: 'image/png' }
      : { type: 'video', aspect_ratio: '16:9', duration: `${request.seconds}s`, resolution: '360p', delivery: 'inline' },
  };
}

async function responseJson(response: Response) {
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parts: string[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxResponseBytes) {
        await reader.cancel();
        return;
      }
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
    return jsonObject(JSON.parse(parts.join('')));
  } finally {
    reader.releaseLock();
  }
}

export async function callGemini(
  network: GenerationFetch, apiKey: string,
  operation: { job: GenerationJob; prompt: string } | { reference: string },
) {
  const submitting = 'job' in operation;
  const path = submitting ? '/interactions' : `/interactions/${operation.reference}`;
  let httpStatus: number | undefined;
  try {
    const response = await network(new Request(generationProtocol.apiBase + path, {
      method: submitting ? 'POST' : 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(45_000),
      headers: {
        'x-goog-api-key': apiKey,
        'Api-Revision': generationProtocol.apiRevision,
        ...(submitting ? { 'Content-Type': 'application/json' } : {}),
      },
      body: submitting ? JSON.stringify(createBody(operation.job, operation.prompt)) : undefined,
    }));
    httpStatus = response.status;
    // Workers support manual redirects. Never follow a new location with a company credential.
    if (response.redirected || (httpStatus >= 300 && httpStatus < 400)) {
      await response.body?.cancel();
      return { httpStatus, refused: false };
    }
    const body = await responseJson(response);
    if (response.ok) return { body, httpStatus, refused: false };
    const status = refusalStatuses.get(httpStatus);
    const refused = submitting && status !== undefined && jsonObject(body?.error)?.status === status;
    return { httpStatus, refused };
  } catch {
    return { httpStatus, refused: false };
  }
}

export function identifyReceipt(body: Record<string, unknown> | undefined, job: GenerationJob, candidate?: string) {
  if (!body || !validReference(body.id)) return;
  const current = job.receipt?.reference;
  const label = jsonObject(body.labels)?.muslin_job;
  if (body.model !== undefined && body.model !== job.estimate.model) return;
  if (label !== undefined && label !== job.id) return;
  if (candidate && (candidate !== body.id || (current && current !== candidate))) return;
  // A recovered ID must be correlated by metadata returned by authenticated GET.
  if (candidate && !current && (body.model !== job.estimate.model || label !== job.id)) return;
  const status = typeof body.status === 'string' && interactionStatuses.has(body.status) ? body.status : 'unknown';
  return { reference: body.id, status };
}

export function extractMedia(body: Record<string, unknown>, kind: GenerationJob['request']['kind']) {
  const mime: GeneratedOutput['mime'] = kind === 'image' ? 'image/png' : 'video/mp4';
  const steps = Array.isArray(body.steps) ? body.steps.map(jsonObject) : [];
  const media = steps.filter(step => step?.type === 'model_output').flatMap(step =>
    Array.isArray(step?.content) ? step.content.map(jsonObject).filter(part => part?.type === kind) : []);
  const part = media[0];
  if (media.length !== 1 || part?.mime_type !== mime || typeof part.data !== 'string') return;
  let raw: string;
  try {
    raw = atob(part.data);
  } catch {
    return;
  }
  const signatureMatches = kind === 'image'
    ? raw.startsWith('\x89PNG\r\n\x1a\n') && raw.slice(12, 16) === 'IHDR'
    : raw.length >= 16 && raw.slice(4, 8) === 'ftyp';
  if (!signatureMatches) return;
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index);
  return { mime, bytes: bytes.buffer };
}
