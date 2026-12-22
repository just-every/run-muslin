import { base64Size, decodeBase64, MAX_ASSET_BYTES } from './library/input.ts'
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
  const size = base64Size(value)
  if (size > MAX_ASSET_BYTES) throw new Refusal(`This file is ${size} bytes. One file can hold at most ${MAX_ASSET_BYTES} bytes. Nothing was stored`)
  try {
    return decodeBase64(value)
  } catch {
    throw new Refusal('Supply the file as canonical base64')
  }
}

export async function matchesBytes(file: {bytes: number; sha256: string}, bytes: Uint8Array) {
  return file.bytes === bytes.length && file.sha256 === await hash(bytes)
}
