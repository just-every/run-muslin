import { digest, invalid, missing, object, oneOf, rows, unpack, type Db, type ReviewRow, type RevisionRow } from "./data.ts"
import { clipDuration } from "./media-formats.ts"
import type { Original } from "./media.ts"
import { getRevision, type Clip } from "./revisions.ts"
import { findSource } from "./sources.ts"

export const maxClipBytes = 700 * 1024
export const clipTypes = ["audio/wav", "video/mp4"] as const
type ClipType = (typeof clipTypes)[number]

export interface ClipReview {
  kind: "clip"
  startMs: number
  endMs: number
  type: ClipType
  durationMs: number
  sha256: string
  size: number
  disclosure: string
}

const isSha256 = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value)

export async function clipSource(db: Db, revision: RevisionRow, clip: Clip): Promise<Original> {
  const source = await findSource(db, revision.request_id, clip.sourceId)
  if (!source.answer_id || !source.original) return invalid("Clip review requires a participant-supplied source.")
  const original = unpack<Original>(source.original)
  if (original.sha256 !== clip.mediaSha256 || !original.durationMs || clip.endMs > original.durationMs ||
      (clip.startMs === 0 && clip.endMs === original.durationMs)) {
    return invalid("Clip review requires a bounded excerpt of the recorded source.")
  }
  const recorded = await db.prepare(`SELECT 1 FROM proof_original_objects
    WHERE object_key = ? AND request_id = ? AND committed_at IS NOT NULL`)
    .bind(original.objectKey, revision.request_id).first()
  if (!recorded) return missing()
  return original
}

const clipType = (source: Original): ClipType => source.type.startsWith("video/") ? "video/mp4" : "audio/wav"

export async function prepareClip(value: unknown, revision: RevisionRow, clip: Clip, original: Original) {
  const input = object(value, "Prepared clip media")
  const type = oneOf(input.type, clipTypes, "Prepared clip media type")
  const durationMs = clip.endMs - clip.startMs
  if (input.revisionId !== revision.id || input.version !== revision.version ||
      input.sourceSha256 !== original.sha256 || input.startMs !== clip.startMs || input.endMs !== clip.endMs ||
      type !== clipType(original) || input.durationMs !== durationMs) {
    return invalid("Prepared clip media must match the exact revision, source, media kind, duration and range.")
  }
  if (!isSha256(input.sha256) || input.sha256 === original.sha256 || typeof input.bytesBase64 !== "string" ||
      input.bytesBase64.length > 4 * Math.ceil(maxClipBytes / 3)) {
    return invalid("Supply separately prepared clip bytes and their SHA-256 (up to 700 KiB).")
  }
  let raw: string
  try {
    raw = atob(input.bytesBase64)
  } catch {
    return invalid("Prepared clip bytes must be base64.")
  }
  if (!raw.length || raw.length > maxClipBytes) return invalid("Prepared clip bytes must be between 1 byte and 700 KiB.")
  const bytes = Uint8Array.from(raw, value => value.charCodeAt(0))
  if (await digest(bytes.buffer) !== input.sha256 || clipDuration(bytes.buffer, type) !== durationMs) {
    return invalid("Prepared clip bytes do not match the recorded SHA-256, type or exact duration.")
  }
  const material: ClipReview = {
    kind: "clip", startMs: clip.startMs, endMs: clip.endMs, type, durationMs,
    sha256: input.sha256, size: bytes.byteLength, disclosure: clip.disclosure,
  }
  return { material, bytes }
}

const objectKey = (revision: RevisionRow, sourceSha256: string) =>
  "proof/" + revision.request_id + "/excerpt/" + revision.id + "/" + revision.version + "/" + sourceSha256
const chunkSize = 256_000

/** Append the media to the same D1 batch as its review and link. */
export function clipWrites(db: Db, revision: RevisionRow, review: ReviewRow, clip: Clip, bytes: Uint8Array) {
  const key = objectKey(revision, clip.mediaSha256)
  const writes = [db.prepare(`INSERT INTO proof_original_objects (object_key, request_id, staged_at, committed_at)
    SELECT ?, request_id, created_at, created_at FROM proof_reviews WHERE id = ?
    ON CONFLICT DO NOTHING`).bind(key, review.id)]
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    writes.push(db.prepare(`INSERT INTO proof_chunks (object_key, offset_bytes, data)
      SELECT ?, ?, ? FROM proof_reviews WHERE id = ?
      ON CONFLICT DO NOTHING`).bind(key, offset, bytes.slice(offset, offset + chunkSize), review.id))
  }
  return writes
}

export async function readClip(db: Db, revision: RevisionRow, clip: Clip, original: Original, media: ClipReview) {
  if (media.startMs !== clip.startMs || media.endMs !== clip.endMs || media.durationMs !== clip.endMs - clip.startMs ||
      media.type !== clipType(original) || !isSha256(media.sha256) || media.sha256 === original.sha256 ||
      !Number.isSafeInteger(media.size) || media.size < 1 || media.size > maxClipBytes) return missing()

  const parts = await rows<{ offset_bytes: number; data: ArrayBuffer }>(db, `SELECT offset_bytes, data FROM proof_chunks
    JOIN proof_original_objects USING (object_key) WHERE object_key = ? AND request_id = ? AND committed_at IS NOT NULL
    ORDER BY offset_bytes LIMIT ?`, objectKey(revision, clip.mediaSha256), revision.request_id, Math.ceil(media.size / chunkSize) + 1)
  const bytes = new Uint8Array(media.size)
  let offset = 0
  for (const part of parts) {
    const chunk = new Uint8Array(part.data)
    if (part.offset_bytes !== offset || chunk.length !== Math.min(chunkSize, media.size - offset) || !chunk.length) return missing()
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  if (offset !== media.size || await digest(bytes.buffer) !== media.sha256 ||
      clipDuration(bytes.buffer, media.type) !== media.durationMs) return missing()
  return bytes.buffer
}

export async function readReviewClip(db: Db, review: ReviewRow) {
  const media = unpack<ClipReview>(review.material)
  if (media.kind !== "clip" || !isSha256(media.sha256)) return missing()
  const revision = await getRevision(db, review.request_id, review.revision_id, review.version)
  if (revision.kind !== "clip") return missing()
  const clip = unpack<Clip>(revision.body)
  const original = await clipSource(db, revision, clip)
  return { media, bytes: await readClip(db, revision, clip, original, media) }
}
