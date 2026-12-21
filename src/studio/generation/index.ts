import { configurationIssue } from './config.ts';
import type { EligibleConfig } from './config.ts';
import { callGemini, validReference } from './gemini.ts';
import type { GenerationFetch } from './gemini.ts';
import { parseGenerationRequest, prepareInputs, sha256, validKey } from './inputs.ts';
import { estimate } from './pricing.ts';
import { recordObservation } from './reconcile.ts';
import { hasPending, loadJob, reserve, updateJob } from './storage.ts';
import type { GenerationDatabase, StoredJob } from './storage.ts';
import type {
  GenerationAuthority, GenerationBlock, GenerationEstimate, GenerationJob, GenerationObjects,
  GenerationOutcome, GenerationRequest, GenerationScope,
} from './types.ts';

export { generationConfigFromEnvironment, generationProtocol } from './config.ts';
export type { CompanyAiEnvironment } from './config.ts';
export type { GenerationFetch } from './gemini.ts';
export type { GenerationDatabase } from './storage.ts';
export type * from './types.ts';

export interface GenerationDependencies {
  readonly db: GenerationDatabase;
  readonly writeBatch?: import('../store.ts').WriteBatch;
  readonly objects: GenerationObjects;
  readonly authority: GenerationAuthority;
  readonly fetch?: GenerationFetch;
}

export type GenerationEstimateOutcome =
  | { readonly ok: true; readonly estimate: GenerationEstimate }
  | { readonly ok: false; readonly code: GenerationBlock };

const blocked = (code: GenerationBlock) => ({ ok: false, code }) as const;

function existing(record: StoredJob, fingerprint: string): GenerationOutcome {
  return record.fingerprint === fingerprint
    ? { ok: true, job: record.job }
    : blocked('idempotency_conflict');
}

/** Bind to the authenticated request's authority and workspace. Integration wires
 * the protocol's external declaration, D1 migration and a private output bucket.
 * Schedule reconciliation for pending jobs through the same authority. */
export function createGeneration(deps: GenerationDependencies) {
  const { db, objects, authority } = deps;
  const network: GenerationFetch = deps.fetch ?? (request => fetch(request));

  async function configuration(scope: GenerationScope) {
    const config = await authority.configuration(scope);
    const issue = configurationIssue(config);
    return issue ? blocked(issue) : { ok: true as const, config: config as EligibleConfig };
  }

  async function prepare(scope: GenerationScope, request: GenerationRequest) {
    const settings = await configuration(scope);
    if (!settings.ok) return settings;
    const input = await prepareInputs(authority, scope, request);
    if (!input) return blocked('input_restricted');
    const quote = estimate(request, new TextEncoder().encode(input.prompt).byteLength);
    const decision = await authority.authorize(scope, {
      operation: 'submit', request, estimate: quote, inputs: input.inputs, approvedPrompt: input.prompt,
    });
    if (decision !== 'allowed') return blocked(decision);
    return { ...settings, ...input, quote };
  }

  async function estimateGeneration(scope: GenerationScope, value: GenerationRequest): Promise<GenerationEstimateOutcome> {
    const request = parseGenerationRequest(value);
    if (!request) return blocked('invalid_request');
    const prepared = await prepare(scope, request);
    return prepared.ok ? { ok: true, estimate: prepared.quote } : prepared;
  }

  async function startGeneration(scope: GenerationScope, value: GenerationRequest): Promise<GenerationOutcome> {
    const request = parseGenerationRequest(value);
    if (!request) return blocked('invalid_request');
    const fingerprint = await sha256(JSON.stringify({ ...request, key: undefined }));
    const prior = await loadJob(db, scope, request.key);
    if (prior) return existing(prior, fingerprint);

    const prepared = await prepare(scope, request);
    if (!prepared.ok) return prepared;
    const { config, quote, inputs, inputSha256 } = prepared;
    const job: GenerationJob = {
      ...(scope.budget && {providerSpend:{agent:scope.budget.agent,day:scope.budget.day}}),
      id: crypto.randomUUID(), request, estimate: quote, inputs, inputSha256, useTerms: config.useTerms,
      state: 'uncertain', issue: 'awaiting_provider_receipt', encumberedMicros: quote.reserveMicros,
    };
    const claim = await reserve(db, scope, fingerprint, config.credentialId, config.ceilingMicros, job, deps.writeBatch);
    if (!claim) {
      const winner = await loadJob(db, scope, request.key);
      if (winner) return existing(winner, fingerprint);
      return blocked(await hasPending(db, scope, fingerprint) ? 'reconciliation_required' : 'budget_exhausted');
    }
    const stored = { fingerprint, credentialId: config.credentialId, version: claim.version, job };

    // Re-evaluate current rights, company policy and Pause after claiming the key.
    const latest = await prepare(scope, request);
    let issue: GenerationBlock | undefined;
    if (!latest.ok) issue = latest.code;
    else if (latest.inputSha256 !== inputSha256 || JSON.stringify(latest.inputs) !== JSON.stringify(inputs)) {
      issue = 'input_restricted';
    } else if (latest.config.credentialId !== config.credentialId || latest.config.useTerms !== config.useTerms ||
        latest.config.ceilingMicros !== config.ceilingMicros) {
      issue = 'invalid_configuration';
    }
    if (!latest.ok || issue) {
      const saved = await updateJob(db, scope, stored, { ...job, state: 'failed', encumberedMicros: 0, issue });
      return { ok: true, job: saved.job };
    }

    const response = await callGemini(network, latest.config.apiKey, { job, prompt: latest.prompt });
    return recordObservation(db, objects, scope, stored, response);
  }

  /** When create loses its reference, a candidate from provider records can be
   * supplied for authenticated readback. A missing ID never releases the hold. */
  async function reconcileGeneration(scope: GenerationScope, key: string, candidate?: string): Promise<GenerationOutcome> {
    if (!validKey(key) || (candidate !== undefined && !validReference(candidate))) return blocked('invalid_request');
    const stored = await loadJob(db, scope, key);
    if (!stored) return blocked('job_missing');
    const { job } = stored;
    if (job.state === 'completed' || job.state === 'failed') return { ok: true, job };
    const known = job.receipt?.reference;
    if (known && candidate && known !== candidate) return blocked('receipt_mismatch');
    const reference = known ?? candidate;
    if (!reference) return blocked('reconciliation_required');
    const settings = await configuration(scope);
    if (!settings.ok) return settings;
    if (settings.config.credentialId !== stored.credentialId) return blocked('ineligible_credential');
    const decision = await authority.authorize(scope, {
      operation: 'reconcile', request: job.request, estimate: job.estimate, inputs: job.inputs,
    });
    if (decision !== 'allowed') return blocked(decision);
    const response = await callGemini(network, settings.config.apiKey, { reference });
    return recordObservation(db, objects, scope, stored, response, reference);
  }

  async function getGeneration(scope: GenerationScope, key: string): Promise<GenerationOutcome> {
    if (!validKey(key)) return blocked('invalid_request');
    const stored = await loadJob(db, scope, key);
    return stored ? { ok: true, job: stored.job } : blocked('job_missing');
  }

  return { estimateGeneration, startGeneration, reconcileGeneration, getGeneration };
}
