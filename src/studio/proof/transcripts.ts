import { conflict, integer, invalid, json, list, literal, missing, now, object, owned, unpack, type Db } from "./data.ts"
import type { Original } from "./media.ts"
import { findSource } from "./sources.ts"

interface Segment {
  startMs: number
  endMs: number
  words: string
}

interface TranscriptRow {
  source_id: string
  version: number
  segments: string
  actor: string
  created_at: number
}

export async function readTranscript(db: Db, sourceId: string, version: unknown) {
  const row = await db.prepare("SELECT * FROM proof_transcripts WHERE source_id = ? AND version = ?")
    .bind(sourceId, integer(version, "Transcript version", 1)).first<TranscriptRow>()
  if (!row) return missing()
  return {
    sourceId, version: row.version, segments: unpack<Segment[]>(row.segments), actor: row.actor,
    at: row.created_at, attribution: "operator_transcript" as const,
  }
}

export async function transcribe(db: Db, actor: string, input: Record<string, unknown>) {
  const request = await owned(db, actor, input.requestId)
  const source = await findSource(db, request.id, input.sourceId)
  if (!source.original) return invalid("Attach the spoken recording before transcribing it.")
  const duration = unpack<Original>(source.original).durationMs
  if (!duration) return invalid("A timed transcript requires a known recording duration.")
  const expected = integer(input.expectedVersion, "Expected transcript version", 0, 1_000_000)
  let cursor = 0
  const segments = list(input.segments, "Transcript segments", 1, 250).map(entry => {
    const segment = object(entry, "Transcript segment")
    const startMs = integer(segment.startMs, "Transcript segment start", cursor, duration - 1)
    const endMs = integer(segment.endMs, "Transcript segment end", startMs + 1, duration)
    cursor = endMs
    return { startMs, endMs, words: literal(segment.words, "Spoken words", 1_000) }
  })
  if (segments.map(segment => segment.words).join("\n").length > 36_000) return invalid("The transcript exceeds 36,000 characters.")
  const result = await db.prepare(`INSERT INTO proof_transcripts (source_id,version,segments,actor,created_at)
    SELECT ?, ?, ?, ?, ? WHERE (SELECT COALESCE(MAX(version),0) FROM proof_transcripts WHERE source_id = ?) = ?
    ON CONFLICT DO NOTHING`)
    .bind(source.id, expected + 1, json(segments), actor, now(), source.id, expected).run()
  if (!result.meta.changes) return conflict("The transcript has a newer version. Read it before revising.")
  return readTranscript(db, source.id, expected + 1)
}
