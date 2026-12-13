import { digest, id, integer, invalid, now, ProofError, text } from "./data.ts"
import { mp4, wav, webm } from "./media-formats.ts"

export const maxMedia = 16 * 1024 * 1024
export interface PrivateMedia {
  put(key:string,body:ArrayBuffer,options:{sha256:string;httpMetadata:{contentType:string}}):Promise<unknown>
  delete(key:string):Promise<void>
  get(key:string):Promise<{size:number;body:BodyInit;checksums:{sha256?:ArrayBuffer}}|null>
}
const storage = new WeakMap<D1Database, PrivateMedia>()

/** Register the deployment's private uploads binding before dispatching proof handlers. */
export function bindProofMedia(db: D1Database, bucket: PrivateMedia): void {
  storage.set(db, bucket)
}

function bucket(db: D1Database): PrivateMedia {
  const binding = storage.get(db)
  if (!binding) throw new ProofError(503, "storage_unavailable", "Private recording storage is unavailable.")
  return binding
}

export interface Original {
  objectKey: string
  type: string
  name: string
  size: number
  sha256: string
  durationMs: number | null
  durationMethod: "container" | "supplied" | "unknown"
}

interface Upload {
  bytes: ArrayBuffer
  info: Omit<Original, "objectKey">
}

export function originalInfo(original: Original | null) {
  if (!original) return null
  const { objectKey: _, ...info } = original
  return info
}

export async function boundedBody(request: Request, max: number): Promise<ArrayBuffer> {
  const declared = request.headers.get("content-length")
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > max)) {
    throw new ProofError(413, "too_large", "The contribution exceeds the upload limit.")
  }
  if (!request.body) return new ArrayBuffer(0)
  const reader = request.body.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const result = await reader.read()
      if (result.done) break
      size += result.value.byteLength
      if (size > max) {
        await reader.cancel()
        throw new ProofError(413, "too_large", "The contribution exceeds the upload limit.")
      }
      parts.push(result.value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.byteLength
  }
  return bytes.buffer
}

export async function inspectUpload(file: Blob, filename: unknown, duration: unknown): Promise<Upload> {
  const name = text(filename, "Original filename", 255)
  if (!file.size || file.size > maxMedia) return invalid(name + " must be between 1 byte and 16 MiB.")
  const declared = file.type.split(";", 1)[0].toLowerCase()
  const type = declared === "audio/x-m4a" ? "audio/mp4" : declared
  const bytes = await file.arrayBuffer()
  const view = new DataView(bytes)
  const video = type.startsWith("video/")
  let inspection: { valid: boolean; durationMs: number | null } = { valid: false, durationMs: null }
  try {
    if (type === "audio/wav" || type === "audio/x-wav") {
      const durationMs = wav(view)
      inspection = { valid: durationMs !== null, durationMs }
    } else if (type === "video/mp4" || type === "audio/mp4") inspection = mp4(view, video)
    else if (type === "video/webm" || type === "audio/webm") inspection = webm(view, video)
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
  }
  if (!inspection.valid) return invalid(name + " is not a supported WAV, MP4 or WebM file matching its declared type.")
  const supplied = duration == null ? null : integer(duration, "Source duration in milliseconds", 1, 86_400_000)
  const measured = inspection.durationMs && inspection.durationMs <= 86_400_000 ? inspection.durationMs : null
  return {
    bytes,
    info: {
      type: type === "audio/x-wav" ? "audio/wav" : type,
      name,
      size: bytes.byteLength,
      sha256: await digest(bytes),
      durationMs: measured ?? supplied,
      durationMethod: measured ? "container" : supplied ? "supplied" : "unknown",
    },
  }
}

export async function storeOriginal(db: D1Database, requestId: string, upload: Upload): Promise<Original> {
  const privateBucket = bucket(db)
  const original = { ...upload.info, objectKey: "proof/" + requestId + "/" + id() }
  await db.prepare("INSERT INTO proof_original_objects (object_key,request_id,staged_at) VALUES (?, ?, ?)")
    .bind(original.objectKey, requestId, now()).run()
  try {
    await privateBucket.put(original.objectKey, upload.bytes, {
      sha256: upload.info.sha256, httpMetadata: { contentType: upload.info.type },
    })
  } catch (error) {
    await discardOriginal(db, original)
    throw error
  }
  return original
}

export async function discardOriginal(db: D1Database, original: Original | null): Promise<void> {
  if (!original) return
  await bucket(db).delete(original.objectKey)
  await db.prepare("DELETE FROM proof_original_objects WHERE object_key = ? AND committed_at IS NULL")
    .bind(original.objectKey).run()
}

export async function readOriginal(db: D1Database, original: Original): Promise<Response> {
  const blob = await bucket(db).get(original.objectKey)
  const checksum = blob?.checksums.sha256
  const sha256 = checksum && Array.from(new Uint8Array(checksum), byte => byte.toString(16).padStart(2, "0")).join("")
  if (!blob || blob.size !== original.size || sha256 !== original.sha256) {
    throw new ProofError(503, "original_unavailable", "The private original could not be read.")
  }
  const extension = original.type === "audio/wav" ? "wav" : original.type.split("/")[1]
  return new Response(blob.body, {
    headers: {
      "Content-Type": original.type,
      "Content-Length": String(original.size),
      "Content-Disposition": 'attachment; filename="contribution.' + extension + '"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Referrer-Policy": "no-referrer",
      "X-Proof-SHA256": original.sha256,
    },
  })
}
