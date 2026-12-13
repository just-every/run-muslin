import { createHash } from "node:crypto"
import { constants } from "node:fs"
import { mkdtemp, open, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { extname, join } from "node:path"
import { maxClipBytes } from "../../src/studio/proof/clip-media.ts"
import { integer, key, object } from "../../src/studio/proof/data.ts"
import { clipDuration } from "../../src/studio/proof/media-formats.ts"
import { maxMedia } from "../../src/studio/proof/media.ts"
import { ff } from "./local.ts"

const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex")
const seconds = (ms: number) => (ms / 1_000).toFixed(3)
const formats: Record<string, string> = { ".wav": "wav", ".mp4": "mov", ".m4a": "mov", ".webm": "matroska" }

async function boundedFile(path: string, limit: number) {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size < 1 || info.size > limit) throw new Error("Input is empty or exceeds its file size limit.")
    const bytes = Buffer.alloc(info.size)
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0)
    if (bytesRead !== bytes.length || (await file.stat()).size !== info.size) throw new Error("Input changed while reading.")
    return bytes
  } finally {
    await file.close()
  }
}

async function main() {
  const [source, revisionFile, output, ...extra] = process.argv.slice(2)
  if (!source || !revisionFile || !output || extra.length) {
    throw new Error("Usage: node --experimental-strip-types scripts/render/clip.ts SOURCE REVISION.json NEW-CLIP-MEDIA.json")
  }
  const format = formats[extname(source).toLowerCase()]
  if (!format) throw new Error("Use a local WAV, MP4, M4A or WebM source.")
  const revision = object(JSON.parse((await boundedFile(revisionFile, 64 * 1024)).toString("utf8")), "Revision")
  const material = object(revision.material, "Revision material")
  if (material.kind !== "clip") throw new Error("Supply the exact saved clip revision.")
  const revisionId = key(revision.id, "Revision ID")
  const version = integer(revision.version, "Revision version", 1)
  const startMs = integer(material.startMs, "Clip start", 0, 86_399_999)
  const endMs = integer(material.endMs, "Clip end", startMs + 1, 86_400_000)
  const sourceBytes = await boundedFile(source, maxMedia)
  const sourceSha256 = hash(sourceBytes)
  if (sourceSha256 !== material.mediaSha256) throw new Error("Source SHA-256 does not match the exact clip revision.")

  const work = await mkdtemp(join(tmpdir(), "muslin-clip-"))
  try {
    await writeFile(join(work, "source"), sourceBytes, { mode: 0o600, flag: "wx" })
    const signal = AbortSignal.timeout(60_000)
    const input = ["-protocol_whitelist", "file", "-f", format, "-i", "source"]
    const { stdout } = await ff("ffprobe", [
      "-v", "error", ...input, "-show_entries", "stream=codec_type:stream_disposition=attached_pic:format=duration", "-of", "json",
    ], work, signal, "Cannot inspect the source")
    const probe = JSON.parse(stdout) as {
      streams: { codec_type: string; disposition?: { attached_pic?: number } }[]
      format: { duration?: string }
    }
    const sourceMs = Math.round(Number(probe.format.duration) * 1_000)
    if (Number.isFinite(sourceMs) && (endMs > sourceMs || (startMs === 0 && endMs === sourceMs))) {
      throw new Error("The selected excerpt must be a proper subset of the source.")
    }
    const video = probe.streams.some(stream => stream.codec_type === "video" && !stream.disposition?.attached_pic)
    if (!video && !probe.streams.some(stream => stream.codec_type === "audio")) throw new Error("The source has no playable recording.")

    const durationMs = endMs - startMs
    const sampleRate = video ? 48_000 : 16_000
    const samples = durationMs * (sampleRate / 1_000)
    const start = seconds(startMs)
    const range = "start=" + start + ":end=" + seconds(endMs)
    const audio = `atrim=${range},asetpts=PTS-${start}/TB,aresample=${sampleRate}:async=1:first_pts=0,` +
      `apad=whole_len=${samples},atrim=end_sample=${samples}`

    // Set a frame cadence that fills the exact millisecond span. Trim source PTS before any frame padding.
    const frames = Math.max(1, Math.floor(durationMs * 25 / 1_000))
    const timescale = frames * 1_000
    const picture = `trim=${range},setpts=PTS-${start}/TB,fps=${timescale}/${durationMs}:start_time=0:round=up,` +
      `tpad=stop=-1:stop_mode=clone,trim=end_frame=${frames},` +
      "scale=w='min(960,iw)':h='min(960,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2"
    const encoding = video ? [
      "-map", "0:V:0", "-map", "0:a:0?", "-vf", picture, "-c:v", "libx264", "-pix_fmt", "yuv420p",
      "-crf", "28", "-threads", "1", "-bf", "0", "-c:a", "aac", "-b:a", "64k",
      "-video_track_timescale", String(timescale), "-use_editlist", "1", "-movflags", "+faststart", "-f", "mp4",
    ] : ["-map", "0:a:0", "-c:a", "pcm_s16le", "-f", "wav"]
    await ff("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-nostdin", "-n", "-xerror", "-abort_on", "empty_output_stream",
      "-copyts", "-start_at_zero", "-threads", "1", ...input, "-filter_threads", "1", "-af", audio, "-ac", "1",
      ...encoding, "-map_metadata", "-1", "-map_chapters", "-1", "-fflags", "+bitexact", "-fs", String(maxClipBytes + 1), "clip",
    ], work, signal, "Cannot prepare the selected source range")

    const path = join(work, "clip")
    if ((await stat(path)).size > maxClipBytes) throw new Error("The prepared excerpt exceeds 700 KiB. Select a shorter range.")
    const bytes = await readFile(path, { signal })
    const type = video ? "video/mp4" : "audio/wav"
    if (clipDuration(Uint8Array.from(bytes).buffer, type) !== durationMs) {
      throw new Error("FFmpeg did not produce a playable excerpt of the exact requested duration.")
    }
    await writeFile(output, JSON.stringify({
      clipMedia: { revisionId, version, sourceSha256, startMs, endMs, type, durationMs, sha256: hash(bytes), bytesBase64: bytes.toString("base64") },
    }) + "\n", { mode: 0o600, flag: "wx", signal })
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Cannot prepare clip media.")
  process.exitCode = 1
})
