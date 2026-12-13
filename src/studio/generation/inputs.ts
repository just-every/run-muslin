import { GENERATION_PROVIDER } from './types.ts';
import type { GenerationAuthority, GenerationJob, GenerationRequest, GenerationRevision, GenerationScope } from './types.ts';

const encoder = new TextEncoder();
export const validKey = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:@/-]{0,159}$/.test(value);

export function jsonObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function revision(value: unknown): GenerationRevision | undefined {
  const ref = jsonObject(value);
  if (ref && Object.keys(ref).length === 2 && validKey(ref.id) && validKey(ref.revision)) {
    return { id: ref.id, revision: ref.revision };
  }
}

/** Constructs a closed request so caller-supplied URLs, media and prompt fields are rejected. */
export function parseGenerationRequest(value: unknown): GenerationRequest | undefined {
  const request = jsonObject(value);
  if (!request || !validKey(request.key) || !validKey(request.use)) return;
  const prompt = revision(request.prompt);
  if (!prompt) return;
  const allowed = ['key', 'use', 'prompt', 'context', 'kind', 'purpose'];
  if (request.kind === 'video') allowed.push('seconds');
  if (Object.keys(request).some(key => !allowed.includes(key))) return;

  const context: GenerationRevision[] = [];
  if (request.context !== undefined) {
    if (!Array.isArray(request.context) || request.context.length > 3) return;
    for (const value of request.context) {
      const ref = revision(value);
      if (!ref) return;
      context.push(ref);
    }
  }

  const common = { key: request.key, use: request.use, prompt, context };
  if (request.kind === 'image' && (request.purpose === 'background' || request.purpose === 'concept')) {
    return { ...common, kind: 'image', purpose: request.purpose };
  }
  if (request.kind === 'video' && request.purpose === 'b-roll' && typeof request.seconds === 'number' &&
      Number.isInteger(request.seconds) && request.seconds >= 3 && request.seconds <= 8) {
    return { ...common, kind: 'video', purpose: 'b-roll', seconds: request.seconds };
  }
}

export async function sha256(value: string | ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', typeof value === 'string' ? encoder.encode(value) : value);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function prepareInputs(authority: GenerationAuthority, scope: GenerationScope, request: GenerationRequest) {
  const inputs: GenerationJob['inputs'][number][] = [];
  const text: string[] = [];
  for (const source of [request.prompt, ...(request.context ?? [])]) {
    const input = await authority.resolveText(scope, source);
    const grant = input?.grant;
    if (!input?.text.trim() || !grant || grant.provider !== GENERATION_PROVIDER ||
        grant.permitsStoredProcessing !== true || !grant.uses.includes(request.use) ||
        !grant.terms.trim() || !validKey(grant.id) || !validKey(grant.revision)) return;
    text.push(input.text);
    inputs.push({ source, grant: { id: grant.id, revision: grant.revision }, terms: grant.terms });
  }
  const prompt = text.join('\n\n');
  if (encoder.encode(prompt).byteLength > 4096) return;
  return { prompt, inputs, inputSha256: await sha256(prompt) };
}
