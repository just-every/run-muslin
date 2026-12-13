import { decodeBase64, MAX_ASSET_BYTES } from './library/input.ts'
import { hash, Refusal } from './store.ts'

export function canonical(value: unknown): string {
  return JSON.stringify(value, (_, item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item
    return Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
  })
}

export function fingerprint(value: unknown) {
  return hash(new TextEncoder().encode(canonical(value)))
}

export function sameFacts(left: unknown, right: unknown): boolean {
  try {
    return canonical(left) === canonical(right)
  } catch {
    return false
  }
}

export function isDigest(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

export function attachmentBytes(value: string): Uint8Array<ArrayBuffer> {
  let bytes
  try {
    if (value.length > Math.ceil(MAX_ASSET_BYTES / 3) * 4) throw new Error()
    bytes = decodeBase64(value)
  } catch {
    throw new Refusal('Supply canonical base64 for a file of at most 8 MiB')
  }
  if (bytes.length > MAX_ASSET_BYTES) throw new Refusal('Attachment exceeds 8 MiB')
  return bytes
}

export async function matchesBytes(file: {bytes: number; sha256: string}, bytes: Uint8Array) {
  return file.bytes === bytes.length && file.sha256 === await hash(bytes)
}
