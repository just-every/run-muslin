import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { CaptureError, requireCapture } from './errors.mjs'

const exec = promisify(execFile)
const seconds = ms => (ms / 1000).toFixed(3)

async function mediaTool(tool, args, signal) {
  try {
    return (await exec(tool, args, { signal, timeout: 60000, maxBuffer: 128 * 1024 })).stdout
  } catch (error) {
    signal.throwIfAborted()
    throw new CaptureError(error.code === 'ENOENT' ? `missing_${tool}` : `${tool}_failed`)
  }
}

export async function videoInfo(path, signal) {
  const json = await mediaTool('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,duration,codec_name', '-of', 'json', path], signal)
  const stream = JSON.parse(json).streams[0]
  const durationMs = Math.round(Number(stream?.duration) * 1000)
  requireCapture(Number.isInteger(stream?.width) && stream.width > 0 &&
    Number.isInteger(stream.height) && stream.height > 0 &&
    Number.isFinite(durationMs) && durationMs > 0, 'invalid_recorded_video')
  return { width: stream.width, height: stream.height, durationMs, codec: stream.codec_name }
}

function ffmpeg(args, signal) {
  return mediaTool('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error',
    '-filter_threads', '1', '-n', ...args], signal)
}

function vttTime(ms) {
  const fields = [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
  return fields.map(value => String(value).padStart(2, '0')).join(':') + '.' +
    String(ms % 1000).padStart(3, '0')
}

function captionFor(step) {
  const terms = step.redact?.captionTerms ?? []
  if (!terms.length && step.redact?.regions?.length) return '[redacted]'
  if (!terms.length) return step.caption
  const escaped = terms.map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return step.caption.replace(new RegExp(escaped.join('|'), 'giu'), '[redacted]')
}

async function describeFile(dir, file, mediaType) {
  const hash = createHash('sha256')
  const path = join(dir, file)
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  const { size } = await stat(path)
  requireCapture(size > 0, 'empty_capture_output')
  return { file, mediaType, bytes: size, sha256: hash.digest('hex') }
}

export async function finishMedia(recording, step, dir, signal) {
  const { width, height, durationMs } = recording
  const trim = { startMs: step.trim?.startMs ?? 0, endMs: step.trim?.endMs ?? durationMs }
  requireCapture(trim.startMs < trim.endMs && trim.endMs <= durationMs, 'trim_outside_recording')
  const regions = step.redact?.regions ?? []
  for (const rect of step.crop ? [...regions, step.crop] : regions) {
    requireCapture(rect.x + rect.width <= width && rect.y + rect.height <= height, 'region_outside_recording')
  }
  const startFrame = Math.ceil(trim.startMs / 50)
  const endFrame = Math.ceil(trim.endMs / 50)
  const filters = ['fps=20:start_time=0', 'format=yuv444p']
  const cursor = recording.event.cursor
  if (cursor) {
    const start = recording.event.startMs
    filters.push(`drawbox=x=${cursor.x - 12}:y=${cursor.y - 12}:w=24:h=24:color=yellow:t=2:` +
      `enable='between(t,${seconds(start)},${seconds(start + 350)})'`)
  }
  for (const { x, y, width, height } of regions) {
    filters.push(`drawbox=x=${x}:y=${y}:w=${width}:h=${height}:color=black:t=fill`)
  }
  if (step.crop) {
    const { x, y, width, height } = step.crop
    filters.push(`crop=${width}:${height}:${x}:${y}:exact=1`)
  }
  filters.push('pad=ceil(iw/2)*2:ceil(ih/2)*2:color=black',
    `trim=start_frame=${startFrame}:end_frame=${endFrame}`, 'setpts=PTS-STARTPTS')

  await mkdir(dir, { mode: 0o700 })
  const video = join(dir, 'video.mp4')
  await ffmpeg([...recording.inputArgs, '-i', recording.input, '-map', '0:v:0', '-an',
    '-map_metadata', '-1', '-vf', filters.join(','), '-c:v', 'libx264', '-threads', '2',
    '-pix_fmt', 'yuv420p', '-r', '20', '-fps_mode', 'cfr', '-preset', 'veryfast', '-crf', '16', '-movflags', '+faststart', video], signal)
  const exportVideo = await videoInfo(video, signal)
  const still = join(dir, 'still.png')
  const stillAtMs = Math.max(0, exportVideo.durationMs - 50)
  await ffmpeg(['-ss', seconds(stillAtMs), '-i', video, '-frames:v', '1',
    '-c:v', 'png', '-threads', '1', '-update', '1', still], signal)
  await ffmpeg(['-i', still, '-vf', "scale=w='min(iw,320)':h=-1", '-frames:v', '1',
    '-c:v', 'png', '-threads', '1', '-update', '1', join(dir, 'thumb.png')], signal)
  const types = [['video.mp4', 'video/mp4'], ['still.png', 'image/png'], ['thumb.png', 'image/png']]
  if (step.caption) {
    const caption = captionFor(step).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    await writeFile(join(dir, 'captions.vtt'), `WEBVTT\n\n00:00:00.000 --> ${vttTime(exportVideo.durationMs)}\n${caption}\n`,
      { flag: 'wx' })
    types.push(['captions.vtt', 'text/vtt'])
  }
  return {
    ...exportVideo,
    sourceDurationMs: durationMs,
    trim,
    sourceRange: { startMs: startFrame * 50, endMs: startFrame * 50 + exportVideo.durationMs },
    stillAtMs,
    crop: step.crop,
    redactedRegions: regions,
    captionRedacted: Boolean(step.caption && (regions.length || step.redact?.captionTerms?.length)),
    files: await Promise.all(types.map(([file, type]) => describeFile(dir, file, type)))
  }
}
