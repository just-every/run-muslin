export const MAX_ASSET_BYTES = 8 * 1024 * 1024;
export const CHUNK_CHARS = 256 * 1024;
/** What one original of this type can hold. */
export const sizeLimit = (mime: string) => mime.startsWith('text/') || mime === 'application/x-subrip' ? 1024 * 1024 : MAX_ASSET_BYTES;

const origins = ['company', 'product', 'customer', 'third-party', 'generated', 'unverified'] as const;
export type Origin = typeof origins[number];

export type LibraryErrorCode =
  | 'invalid_input'
  | 'unsupported_media_type'
  | 'invalid_base64'
  | 'asset_too_large'
  | 'invalid_media'
  | 'source_conflict'
  | 'asset_not_found'
  | 'asset_corrupt'
  | 'storage_error';

export class LibraryError extends Error {
  readonly code: LibraryErrorCode;
  readonly reason: string;
  readonly field: string | undefined;
  readonly assetName: string | undefined;

  constructor(
    code: LibraryErrorCode,
    message: string,
    field?: string,
    assetName?: string,
    options?: ErrorOptions,
  ) {
    super(assetName === undefined ? message : `${JSON.stringify(assetName)}: ${message}`, options);
    this.name = 'LibraryError';
    this.code = code;
    this.reason = message;
    this.field = field;
    this.assetName = assetName;
  }
}

type Json = null | boolean | number | string | Json[] | Evidence;
export type Evidence = { [key: string]: Json };

function encodeEvidence(value: unknown): string {
  // Bound the walk before serializing and sort object keys for idempotent replays.
  let budget = 8192;
  function copy(value: unknown, depth: number): Json {
    if (depth > 12 || --budget < 0) throw new Error('Evidence exceeds limits');
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
      budget -= value.length;
      if (budget >= 0) return value;
    }
    if (Array.isArray(value) && value.length <= budget) {
      return Array.from(value, (item: unknown) => copy(item, depth + 1));
    }
    if (value && typeof value === 'object' && !Array.isArray(value) &&
        [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
      const keys = Object.keys(value);
      if (keys.length > budget) throw new Error('Evidence exceeds limits');
      const result: Evidence = Object.create(null);
      for (const key of keys.sort()) {
        budget -= key.length;
        result[key] = copy((value as Record<string, unknown>)[key], depth + 1);
      }
      return result;
    }
    throw new Error('Evidence must contain JSON values within limits');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Evidence must be a JSON object');
  }
  const json = JSON.stringify(copy(value, 0));
  if (new TextEncoder().encode(json).length > 8192) throw new Error('Evidence exceeds 8192 bytes');
  return json;
}

/** How many bytes this much base64 holds. */
export const base64Size = (value: string) => value.length * 3 / 4 - (value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0);

export function decodeBase64(value: string): Uint8Array<ArrayBuffer> {
  if (typeof value !== 'string' || !value.length || value.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]*={0,2}(?![\s\S])/.test(value) ||
      (value.endsWith('==') && !/[AQgw]==$/.test(value)) ||
      (value.endsWith('=') && !value.endsWith('==') && !/[AEIMQUYcgkosw048]=$/.test(value))) {
    throw new Error('Expected canonical standard base64');
  }
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function parseInput(actor: string, input: Record<string, unknown>, stored?: Uint8Array<ArrayBuffer>) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new LibraryError('invalid_input', 'Expected an ingest object');
  }
  const name = input.name;
  if (typeof name !== 'string' || !name.trim() || name.length > 255) {
    throw new LibraryError('invalid_input', 'Expected a nonempty name of at most 255 characters', 'name');
  }
  const assetName = name;
  function required(field: string, value: unknown, limit: number): string {
    if (typeof value !== 'string' || !value.trim() || value.length > limit) {
      throw new LibraryError('invalid_input', `Expected a nonempty string of at most ${limit} characters`, field, assetName);
    }
    return value;
  }
  required('actor', actor, 255);
  const [mime, ...parameters] = required('mime', input.mime, 127).toLowerCase().split(';').map((part) => part.trim());
  if (parameters.length) {
    const parameter = parameters[0];
    const codecs = /^(audio|video)\//.test(mime) &&
      /^codecs[ \t]*=[ \t]*(?:"[a-z0-9., _-]+"|[a-z0-9., _-]+)$/.test(parameter);
    const charset = (mime.startsWith('text/') || mime === 'application/x-subrip') &&
      /^charset[ \t]*=[ \t]*(?:"utf-8"|utf-8)$/.test(parameter);
    if (parameters.length !== 1 || (!codecs && !charset)) {
      throw new LibraryError('unsupported_media_type', 'Unsupported media type parameter', 'mime', name);
    }
  }
  const source = required('source', input.source, 2048);
  const rightsRef = required('rightsRef', input.rightsRef, 2048);
  const origin = input.origin as Origin;
  if (!origins.includes(origin)) {
    throw new LibraryError('invalid_input', `Expected one of ${origins.join(', ')}`, 'origin', name);
  }
  let evidence: string | null = null;
  if (input.evidence !== undefined) {
    try {
      evidence = encodeEvidence(input.evidence);
    } catch {
      throw new LibraryError('invalid_input', 'Expected a JSON object of at most 8192 UTF-8 bytes and 12 levels', 'evidence', name);
    }
  }
  let capturedAt: string | null = null;
  if (input.capturedAt !== undefined) {
    const value = input.capturedAt;
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value) ||
        !Number.isFinite(Date.parse(value))) {
      throw new LibraryError('invalid_input', 'Expected an ISO 8601 UTC timestamp', 'capturedAt', name);
    }
    capturedAt = new Date(value).toISOString();
    if (capturedAt !== (value.length === 20 ? value.replace('Z', '.000Z') : value)) {
      throw new LibraryError('invalid_input', 'Expected a valid calendar timestamp', 'capturedAt', name);
    }
  }

  const base64 = stored ? '' : input.bytesBase64;
  if (typeof base64 !== 'string' || !stored && !base64.length) {
    throw new LibraryError('invalid_base64', 'Expected nonempty standard base64', 'bytesBase64', name);
  }
  const limit = sizeLimit(mime), size = stored?.length ?? base64Size(base64);
  if (size > limit) {
    throw new LibraryError('asset_too_large', `This original is ${size} bytes. One of this type can hold at most ${limit} bytes`, 'bytesBase64', name);
  }
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = stored ?? decodeBase64(base64);
  } catch {
    throw new LibraryError('invalid_base64', 'Expected canonical standard base64', 'bytesBase64', name);
  }
  return { name, mime, origin, source, rightsRef, evidence, capturedAt, base64, bytes };
}
