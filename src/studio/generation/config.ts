import { GENERATION_API, GENERATION_PROVIDER } from './types.ts';
import type { GenerationBlock, GenerationConfig } from './types.ts';

export const generationProtocol = {
  provider: GENERATION_PROVIDER,
  apiBase: GENERATION_API,
  apiRevision: '2026-05-20',
  external: {
    id: 'media-generation-provider',
    required: false,
    requiredWhen: 'Company Gemini media generation is enabled',
    why: 'Google Gemini generates optional decorative illustrations and B-roll.',
    data: ['rights-cleared creative prompt text', 'output settings', 'opaque generation job label', 'provider interaction IDs'],
    adapters: ['studio.generation.v1'],
  },
  providerTerms: 'https://ai.google.dev/gemini-api/terms',
} as const;

export interface CompanyAiEnvironment {
  readonly AI_ENABLED?: boolean | string;
  readonly AI_BASE_URL?: string;
  readonly AI_API_KEY?: string;
}

/** Uses Base's existing direct AI settings. A Gemini endpoint must be explicitly
 * selected. Declaration, paid-project status, terms and the ceiling come from
 * trusted installation/company configuration. The API key stays in server custody. */
export function generationConfigFromEnvironment(
  env: CompanyAiEnvironment,
  settings: Omit<GenerationConfig, 'enabled' | 'apiBase' | 'apiKey'>,
): GenerationConfig {
  return {
    ...settings,
    enabled: env.AI_ENABLED === true || env.AI_ENABLED === 'true',
    apiBase: env.AI_BASE_URL,
    apiKey: env.AI_API_KEY,
  };
}

export type EligibleConfig = GenerationConfig & { apiKey: string; credentialId: string };

const providerEndpoints = new Set([GENERATION_API, `${GENERATION_API}/openai`]);

export function configurationIssue(config: GenerationConfig | null): GenerationBlock | undefined {
  if (!config?.enabled) return 'disabled';
  if (!config.externalDeclared) return 'undeclared_external';
  if (!config.paidProject || !config.credentialId || !config.apiKey ||
      !/^[\x21-\x7e]+$/.test(config.apiKey) ||
      !providerEndpoints.has(config.apiBase?.replace(/\/$/, '') ?? '')) {
    return 'ineligible_credential';
  }
  if (!Number.isSafeInteger(config.ceilingMicros) || config.ceilingMicros < 0 || !config.useTerms.trim()) {
    return 'invalid_configuration';
  }
}
