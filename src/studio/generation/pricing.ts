import { jsonObject } from './inputs.ts';
import { GENERATION_MODELS, GENERATION_PROVIDER } from './types.ts';
import type { GenerationEstimate, GenerationRequest, GenerationUsage } from './types.ts';

// Standard rates in tenths of a USD micro per token, including thinking at the text output rate.
const tariff = {
  image: { input: 2.5, text: 15, media: 300, inputLimit: 65_536, outputLimit: 4_096 },
  video: { input: 15, text: 90, media: 120, inputLimit: 131_072, outputLimit: 65_536 },
} as const;
const micros = (tenths: number) => Math.ceil(tenths / 10);

export function estimate(request: GenerationRequest, inputBytes: number): GenerationEstimate {
  const rate = tariff[request.kind];
  // 1K image or 360p clip. Hold model limits plus media, whose billing tokens
  // may be accounted separately from the model's output limit.
  const mediaTokens = request.kind === 'image' ? 1120 : 1931 * request.seconds;
  return {
    provider: GENERATION_PROVIDER,
    model: GENERATION_MODELS[request.kind],
    currency: 'USD',
    priceSchedule: 'gemini-standard-2026-12',
    estimateMicros: micros(inputBytes * rate.input + mediaTokens * rate.media),
    reserveMicros: micros(rate.inputLimit * rate.input + (rate.outputLimit + mediaTokens) * rate.media),
  };
}

const tokenCount = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000_000
    ? value : undefined;

export function reportUsage(kind: GenerationRequest['kind'], value: unknown) {
  const usage = jsonObject(value);
  if (!usage) return {};
  const inputTokens = tokenCount(usage.total_input_tokens);
  const outputTokens = tokenCount(usage.total_output_tokens);
  const thoughtTokens = tokenCount(usage.total_thought_tokens);
  const modalities = Array.isArray(usage.output_tokens_by_modality)
    ? usage.output_tokens_by_modality.map(jsonObject) : [];
  const media = modalities.filter(entry => entry?.modality === kind);
  const mediaTokens = media.length === 1 ? tokenCount(media[0]?.tokens) : undefined;
  const observed: GenerationUsage = {
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
    ...(mediaTokens === undefined ? {} : { mediaTokens }),
    ...(thoughtTokens === undefined ? {} : { thoughtTokens }),
  };
  if (inputTokens === undefined || outputTokens === undefined || mediaTokens === undefined ||
      mediaTokens > outputTokens || modalities.some(entry => !entry || (entry.modality !== 'text' && entry.modality !== kind))) {
    return { usage: observed };
  }
  const rate = tariff[kind];
  return {
    usage: observed,
    meteredMicros: micros(inputTokens * rate.input + mediaTokens * rate.media +
      (outputTokens - mediaTokens + (thoughtTokens ?? 0)) * rate.text),
  };
}
