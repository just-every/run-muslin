export const GENERATION_PROVIDER = 'google-gemini';
export const GENERATION_API = 'https://generativelanguage.googleapis.com/v1beta';
export const GENERATION_MODELS = {
  image: 'gemini-3.1-flash-lite-image',
  video: 'gemini-omni-1.2-flash',
} as const;

export interface GenerationScope {
  readonly companyId: string;
  readonly workspaceId: string;
  readonly budget?: {agent:string;day:string;revision:number;seedMicros:number|null;agentMicros:number|null};
}

export interface GenerationRevision {
  readonly id: string;
  readonly revision: string;
}

export type GenerationRequest = {
  readonly key: string;
  /** Declared destination/use evaluated by company policy and every input grant. */
  readonly use: string;
  readonly prompt: GenerationRevision;
  readonly context?: readonly GenerationRevision[];
} & (
  | { readonly kind: 'image'; readonly purpose: 'background' | 'concept' }
  | { readonly kind: 'video'; readonly purpose: 'b-roll'; readonly seconds: number }
);

export interface GenerationConfig {
  readonly enabled: boolean;
  readonly apiBase?: string;
  readonly apiKey?: string;
  /** Stable company configuration ID for the provider project, across key rotation. */
  readonly credentialId?: string;
  readonly externalDeclared: boolean;
  readonly paidProject: boolean;
  /** Company-wide lifetime ceiling for this adapter, in millionths of a USD. */
  readonly ceilingMicros: number;
  readonly useTerms: string;
}

export interface GenerationInput {
  readonly text: string;
  readonly grant: GenerationRevision & {
    readonly provider: typeof GENERATION_PROVIDER;
    readonly permitsStoredProcessing: boolean;
    readonly uses: readonly string[];
    readonly terms: string;
  };
}

export interface GenerationEstimate {
  readonly provider: typeof GENERATION_PROVIDER;
  readonly model: (typeof GENERATION_MODELS)[keyof typeof GENERATION_MODELS];
  readonly currency: 'USD';
  readonly priceSchedule: 'gemini-standard-2026-12';
  readonly estimateMicros: number;
  readonly reserveMicros: number;
}

export interface GenerationUsage {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly mediaTokens?: number;
  readonly thoughtTokens?: number;
}

export type GenerationBlock =
  | 'invalid_request' | 'disabled' | 'undeclared_external' | 'ineligible_credential'
  | 'invalid_configuration' | 'input_restricted' | 'paused' | 'policy_blocked'
  | 'promotion_prohibited' | 'budget_exhausted' | 'idempotency_conflict'
  | 'reconciliation_required' | 'receipt_mismatch' | 'job_missing';

export type GenerationState = 'uncertain' | 'running' | 'importing' | 'completed' | 'failed';
export type GenerationIssue = GenerationBlock | 'awaiting_provider_receipt' | 'provider_refused'
  | 'provider_unavailable' | 'provider_result_unknown' | 'provider_failed'
  | 'invalid_provider_output' | 'output_pending' | 'output_storage_unavailable';

export interface GenerationReceipt {
  readonly reference: string;
  readonly status: string;
  readonly observedAt: string;
  readonly usage?: GenerationUsage;
  /** Calculated from reported usage at the saved tariff, in USD micros. */
  readonly meteredMicros?: number;
}

export interface GeneratedOrigin {
  readonly kind: 'generated';
  readonly label: 'AI-generated image' | 'AI-generated video';
  readonly generationId: string;
  readonly provider: typeof GENERATION_PROVIDER;
  readonly model: GenerationEstimate['model'];
  readonly providerReference: string;
  readonly evidenceEligible: false;
}

export interface GeneratedOutput {
  readonly key: string;
  readonly sha256: string;
  readonly mime: 'image/png' | 'video/mp4';
  /** Retain this origin on derivatives and in delivery manifests. */
  readonly origin: GeneratedOrigin;
}

export interface GenerationJob {
  readonly providerSpend?: {agent:string;day:string};
  readonly id: string;
  readonly request: GenerationRequest;
  readonly estimate: GenerationEstimate;
  readonly inputs: readonly {
    readonly source: GenerationRevision;
    readonly grant: GenerationRevision;
    readonly terms: string;
  }[];
  readonly inputSha256: string;
  readonly useTerms: string;
  readonly state: GenerationState;
  readonly issue?: GenerationIssue;
  readonly httpStatus?: number;
  readonly receipt?: GenerationReceipt;
  readonly output?: GeneratedOutput;
  /** Amount counted toward the ceiling, including holds and unmetered charges. */
  readonly encumberedMicros: number;
}

export type GenerationOutcome =
  | { readonly ok: true; readonly job: GenerationJob }
  | { readonly ok: false; readonly code: GenerationBlock };

export type GenerationPolicyAction = {
  readonly request: GenerationRequest;
  readonly estimate: GenerationEstimate;
  readonly inputs: GenerationJob['inputs'];
} & (
  | { readonly operation: 'submit'; readonly approvedPrompt: string }
  | { readonly operation: 'reconcile' }
);

/** Trusted server-side ports. Resolve current company policy, Pause and rights for the
 * authenticated actor/role. Resolve text from immutable source revisions, never from
 * raw prompts forwarded by a client. Decline text derived from any restricted source. */
export interface GenerationAuthority {
  configuration(scope: GenerationScope): Promise<GenerationConfig | null>;
  resolveText(scope: GenerationScope, source: GenerationRevision): Promise<GenerationInput | null>;
  authorize(scope: GenerationScope, action: GenerationPolicyAction):
    Promise<'allowed' | 'paused' | 'policy_blocked' | 'promotion_prohibited'>;
}

/** A private R2Bucket implements this port. Keys are content-addressed within the job. */
export interface GenerationObjects {
  put(key: string, value: ArrayBuffer, options: {
    httpMetadata: { contentType: GeneratedOutput['mime'] };
  }): Promise<unknown>;
}
