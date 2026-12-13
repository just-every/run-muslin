const ascii = (view: DataView, offset: number, length: number): string => {
  if (offset + length > view.byteLength) return ""
  return String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + offset, length))
}

export function wav(view: DataView): number | null {
  if (view.byteLength < 44 || ascii(view, 0, 4) !== "RIFF" || ascii(view, 8, 4) !== "WAVE") return null
  const limit = view.getUint32(4, true) + 8
  if (limit !== view.byteLength) return null
  let format = 0
  let data = 0
  let sampleRate = 0
  let chunks = 0
  for (let at = 12; at + 8 <= limit;) {
    if (++chunks > 8_192) return null
    const type = ascii(view, at, 4)
    const length = view.getUint32(at + 4, true)
    const start = at + 8
    if (start + length > limit) return null
    if (type === "fmt " && length >= 16) {
      const encoding = view.getUint16(start, true)
      const channels = view.getUint16(start + 2, true)
      const rate = view.getUint32(start + 4, true)
      const alignment = view.getUint16(start + 12, true)
      if ([1, 3, 65534].includes(encoding) && channels && rate && alignment) {
        format = alignment
        sampleRate = rate
      }
    }
    if (type === "data") data = length
    at = start + length + (length % 2)
  }
  return format > 0 && data >= format && data % format === 0
    ? Math.max(1, Math.round(data / format / sampleRate * 1_000)) : null
}

function* mp4Boxes(view: DataView, start: number, end: number) {
  let boxes = 0
  for (let at = start; at < end;) {
    if (++boxes > 8_192 || at + 8 > end) throw new RangeError("Invalid MP4 boxes")
    const size = view.getUint32(at)
    const header = size === 1 ? 16 : 8
    if (at + header > end) throw new RangeError("Invalid MP4 box header")
    const length = size === 1 ? Number(view.getBigUint64(at + 8)) : size || end - at
    if (length < header || length > end - at) throw new RangeError("Invalid MP4 box length")
    yield { type: ascii(view, at + 4, 4), start: at + header, end: at + length }
    at += length
  }
}

export function mp4(view: DataView, video: boolean) {
  let fileType = false
  let data = false
  let picture = false
  let sound = false
  let durationMs: number | null = null
  for (const box of mp4Boxes(view, 0, view.byteLength)) {
    if (box.type === "ftyp" && box.end - box.start >= 8) fileType = true
    if (box.type === "mdat" && box.end > box.start) data = true
    if (box.type !== "moov") continue
    for (const track of mp4Boxes(view, box.start, box.end)) {
      if (track.type === "mvhd" && track.end - track.start >= 20) {
        const version = view.getUint8(track.start)
        const offset = track.start + (version === 0 ? 12 : 20)
        if ([0, 1].includes(version) && offset + (version === 0 ? 8 : 12) <= track.end) {
          const rate = view.getUint32(offset)
          const ticks = version === 0 ? view.getUint32(offset + 4) : Number(view.getBigUint64(offset + 4))
          if (rate && ticks && Number.isSafeInteger(ticks) && ticks !== 0xffffffff) {
            durationMs = Math.round(ticks / rate * 1_000)
          }
        }
      }
      if (track.type !== "trak") continue
      for (const media of mp4Boxes(view, track.start, track.end)) {
        if (media.type !== "mdia") continue
        for (const handler of mp4Boxes(view, media.start, media.end)) {
          if (handler.type !== "hdlr" || handler.end - handler.start < 12) continue
          const kind = ascii(view, handler.start + 8, 4)
          if (kind === "vide") picture = true
          if (kind === "soun") sound = true
        }
      }
    }
  }
  return { valid: fileType && data && (video ? picture : sound && !picture), durationMs }
}

function vint(view: DataView, at: number, end: number, size: boolean) {
  if (at >= end) return null
  const first = view.getUint8(at)
  if (first === 0) return null
  const width = Math.clz32(first) - 23
  if (at + width > end || (!size && width > 4)) return null
  let value = size ? first & (0xff >>> width) : first
  let unknown = size && value === (0xff >>> width)
  for (let index = 1; index < width; index += 1) {
    const byte = view.getUint8(at + index)
    value = value * 256 + byte
    unknown = unknown && byte === 255
  }
  return { value, next: at + width, unknown }
}

function* ebml(view: DataView, start: number, end: number) {
  let elements = 0
  for (let at = start; at < end;) {
    if (++elements > 8_192) throw new RangeError("Too many WebM elements")
    const tag = vint(view, at, end, false)
    const size = tag && vint(view, tag.next, end, true)
    if (!tag || !size || (!size.unknown && size.value > end - size.next)) throw new RangeError("Invalid WebM element")
    const next = size.unknown ? end : size.next + size.value
    yield { tag: tag.value, start: size.next, end: next }
    at = next
  }
}

export function webm(view: DataView, video: boolean) {
  let fileType = false
  let cluster = false
  let picture = false
  let sound = false
  let durationMs: number | null = null
  for (const root of ebml(view, 0, view.byteLength)) {
    if (root.tag === 0x1a45dfa3) {
      for (const header of ebml(view, root.start, root.end)) {
        if (header.tag === 0x4282 && header.end - header.start === 4 && ascii(view, header.start, 4) === "webm") {
          fileType = true
        }
      }
    }
    if (root.tag !== 0x18538067) continue
    for (const entry of ebml(view, root.start, root.end)) {
      if (entry.tag === 0x1f43b675 && entry.end > entry.start) cluster = true
      if (entry.tag === 0x1549a966) {
        let scale = 1_000_000
        let ticks = 0
        for (const field of ebml(view, entry.start, entry.end)) {
          const length = field.end - field.start
          if (field.tag === 0x2ad7b1 && length > 0 && length <= 4) {
            scale = 0
            for (let at = field.start; at < field.end; at += 1) scale = scale * 256 + view.getUint8(at)
          }
          if (field.tag === 0x4489) {
            if (length === 4) ticks = view.getFloat32(field.start)
            if (length === 8) ticks = view.getFloat64(field.start)
          }
        }
        if (scale && Number.isFinite(ticks) && ticks > 0) durationMs = Math.round(ticks * scale / 1_000_000)
      }
      if (entry.tag !== 0x1654ae6b) continue
      for (const track of ebml(view, entry.start, entry.end)) {
        if (track.tag !== 0xae) continue
        for (const field of ebml(view, track.start, track.end)) {
          if (field.tag !== 0x83 || field.end - field.start !== 1) continue
          const kind = view.getUint8(field.start)
          if (kind === 1) picture = true
          if (kind === 2) sound = true
        }
      }
    }
  }
  return { valid: fileType && cluster && (video ? picture : sound && !picture), durationMs }
}

type Box = { type: string; start: number; end: number }

/** Verify the nonfragmented, zero-based H.264/AAC shape emitted by the clip preparer. */
function clipMp4(view: DataView): number | null {
  const top = [...mp4Boxes(view, 0, view.byteLength)]
  const movie = top.find(box => box.type === "moov")
  const data = top.find(box => box.type === "mdat")
  if (!movie || !data || top[0]?.type !== "ftyp" || movie.end > data.start || data.end !== view.byteLength ||
      top.filter(box => box.type !== "free").length !== 3 ||
      top.some(box => box.type === "free" && box.start !== box.end)) return null

  const children = (parent: Box | undefined) => {
    if (!parent) throw new RangeError("Missing clip container")
    return [...mp4Boxes(view, parent.start, parent.end)]
  }
  const only = (boxes: Box[], type: string, length: number) => {
    const matches = boxes.filter(box => box.type === type)
    const box = matches[0]
    if (matches.length !== 1 || box.end - box.start < length) throw new RangeError("Invalid clip " + type)
    return box.start
  }
  const movieBoxes = children(movie)
  const header = only(movieBoxes, "mvhd", 20)
  if (view.getUint8(header) !== 0 || view.getUint32(header + 12) !== 1_000) return null
  const duration = view.getUint32(header + 16)
  const tracks = movieBoxes.filter(box => box.type === "trak")
  if (!duration || tracks.length < 1 || tracks.length > 2) return null

  const kinds = new Set<string>()
  let dataBytes = 0
  for (const track of tracks) {
    const trackBoxes = children(track)
    const media = children(trackBoxes.find(box => box.type === "mdia"))
    const handler = ascii(view, only(media, "hdlr", 12) + 8, 4)
    if (!["vide", "soun"].includes(handler) || kinds.has(handler)) return null
    kinds.add(handler)
    const sound = handler === "soun"
    const edits = children(trackBoxes.find(box => box.type === "edts"))
    const edit = only(edits, "elst", 20)
    const priming = view.getUint32(edit + 12)
    if (view.getUint32(edit) !== 0 || view.getUint32(edit + 4) !== 1 || view.getUint32(edit + 8) !== duration ||
        view.getUint32(edit + 16) !== 0x10000 || priming !== (sound ? 1024 : 0)) return null

    const mediaHeader = only(media, "mdhd", 20)
    const rate = view.getUint32(mediaHeader + 12)
    const ticks = view.getUint32(mediaHeader + 16)
    if (view.getUint8(mediaHeader) !== 0 || (sound && rate !== 48_000) || !rate ||
        (ticks - priming) * 1_000 !== duration * rate) return null

    const mediaInfo = children(media.find(box => box.type === "minf"))
    const table = children(mediaInfo.find(box => box.type === "stbl"))
    if (table.some(box => box.type === "ctts")) return null
    const format = only(table, "stsd", 16)
    if (view.getUint32(format + 4) !== 1 || ascii(view, format + 12, 4) !== (sound ? "mp4a" : "avc1")) return null

    const time = only(table, "stts", 8)
    const timeRows = view.getUint32(time + 4)
    only(table, "stts", 8 + timeRows * 8)
    let sampleTicks = 0
    let count = 0
    for (let at = time + 8; at < time + 8 + timeRows * 8; at += 8) {
      const samples = view.getUint32(at)
      count += samples
      sampleTicks += samples * view.getUint32(at + 4)
    }
    const sizes = only(table, "stsz", 12)
    const fixed = view.getUint32(sizes + 4)
    if (!count || sampleTicks !== ticks || view.getUint32(sizes + 8) !== count) return null
    if (fixed) dataBytes += count * fixed
    else {
      only(table, "stsz", 12 + count * 4)
      for (let at = sizes + 12; at < sizes + 12 + count * 4; at += 4) dataBytes += view.getUint32(at)
    }
  }
  return kinds.has("vide") && dataBytes === data.end - data.start ? duration : null
}

export function clipDuration(bytes: ArrayBuffer, type: "audio/wav" | "video/mp4"): number | null {
  const view = new DataView(bytes)
  try {
    if (type === "video/mp4") return clipMp4(view)
    if (bytes.byteLength < 76 || ascii(view, 12, 4) !== "fmt " || view.getUint32(16, true) !== 16 ||
        view.getUint16(20, true) !== 1 || view.getUint16(22, true) !== 1 || view.getUint32(24, true) !== 16_000 ||
        view.getUint32(28, true) !== 32_000 || view.getUint16(32, true) !== 2 || view.getUint16(34, true) !== 16 ||
        ascii(view, 36, 4) !== "data" || view.getUint32(40, true) !== bytes.byteLength - 44 ||
        (bytes.byteLength - 44) % 32) return null
    return wav(view)
  } catch (error) {
    if (error instanceof RangeError) return null
    throw error
  }
}
