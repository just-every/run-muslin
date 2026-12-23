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
    yield { type: ascii(view, at + 4, 4), at, start: at + header, end: at + length }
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

function* ebml(view: DataView, start: number, end: number, limit = 8_192) {
  let elements = 0
  for (let at = start; at < end;) {
    if (++elements > limit) throw new RangeError("Too many WebM elements")
    const tag = vint(view, at, end, false)
    const size = tag && vint(view, tag.next, end, true)
    if (!tag || !size || (!size.unknown && size.value > end - size.next)) throw new RangeError("Invalid WebM element")
    const next = size.unknown ? end : size.next + size.value
    yield { tag: tag.value, at, start: size.next, end: next }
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

type Part = { type: string; at: number; start: number; end: number }

// What a player needs. Every other box is something a phone, camera or editor added.
const mp4Kept: Record<string, string[]> = {
  file: ["ftyp", "styp", "moov", "moof", "mdat", "sidx", "mfra"],
  moov: ["mvhd", "trak", "mvex", "iods"],
  trak: ["tkhd", "mdia", "edts", "tref"],
  mdia: ["mdhd", "hdlr", "minf", "elng"],
  minf: ["vmhd", "smhd", "hdlr", "dinf", "stbl"],
  stbl: ["stsd", "stts", "ctts", "cslg", "stsc", "stsz", "stz2", "stco", "co64", "stss", "stsh", "stps", "sdtp", "sgpd", "sbgp", "subs", "saiz", "saio"],
  moof: ["mfhd", "traf"],
  traf: ["tfhd", "tfdt", "trun", "sdtp", "sgpd", "sbgp", "subs", "saiz", "saio", "senc"],
}

/** Where the samples of an MP4 track are stored in the file, apart from those in fragments. */
function* sampleRanges(view: DataView, track: Part) {
  const find = (box: Part | undefined, ...types: string[]) =>
    box && [...mp4Boxes(view, box.start, box.end)].find(child => types.includes(child.type))
  const table = find(find(find(track, "mdia"), "minf"), "stbl")
  const [sizes, groups, offsets] = [find(table, "stsz", "stz2"), find(table, "stsc"), find(table, "stco", "co64")]
  if (!sizes || !groups || !offsets) return
  const fixed = sizes.type === "stsz" ? view.getUint32(sizes.start + 4) : 0, bits = sizes.type === "stsz" ? 32 : view.getUint8(sizes.start + 7)
  // No player can find samples of another width, and a width of none would count without end.
  if (![4, 8, 16, 32].includes(bits)) return
  const width = offsets.type === "co64" ? 8 : 4
  const sizeOf = (sample: number) => {
    const at = sizes.start + 12 + Math.floor(sample * bits / 8)
    return bits === 32 ? view.getUint32(at) : bits === 16 ? view.getUint16(at) : bits === 8 ? view.getUint8(at)
      : view.getUint8(at) >>> (sample % 2 ? 0 : 4) & 15
  }
  // Samples do not overlap, so together they cannot be longer than the file.
  let row = groups.start + 8, sample = 0, left = view.byteLength
  const count = view.getUint32(sizes.start + 8)
  for (let at = offsets.start + 8, chunk = 1; at + width <= offsets.end && left > 0; at += width, chunk += 1) {
    while (row + 24 <= groups.end && view.getUint32(row + 12) <= chunk) row += 12
    if (row + 12 > groups.end) return
    const samples = view.getUint32(row + 4)
    let length = fixed * samples
    if (!fixed) for (const last = Math.min(count, sample + samples); sample < last; sample += 1) length += sizeOf(sample)
    const start = width === 8 ? Number(view.getBigUint64(at)) : view.getUint32(at)
    yield { start, end: start + Math.min(length, left) }
    left -= length
  }
}

/** Where the samples of these tracks are in the fragments that a recorder writes one after another. */
function* fragmentRanges(view: DataView, fragments: Part[], tracks: Set<number>, sizes: Map<number, number>) {
  for (const fragment of fragments) {
    let previous = fragment.at
    for (const track of mp4Boxes(view, fragment.start, fragment.end)) {
      if (track.type !== "traf") continue
      const parts = [...mp4Boxes(view, track.start, track.end)], header = parts.find(part => part.type === "tfhd")
      if (!header) throw new RangeError("Invalid MP4 fragment")
      const flags = view.getUint32(header.start), id = view.getUint32(header.start + 4)
      const base = flags & 1 ? Number(view.getBigUint64(header.start + 8)) : flags & 0x20000 ? fragment.at : previous
      const usual = header.start + 8 + (flags & 1 ? 8 : 0) + (flags & 2 ? 4 : 0) + (flags & 8 ? 4 : 0)
      const size = flags & 0x10 ? view.getUint32(usual) : sizes.get(id) ?? 0
      let position = base
      for (const run of parts) {
        if (run.type !== "trun") continue
        const has = view.getUint32(run.start), samples = view.getUint32(run.start + 4)
        const first = run.start + 8 + (has & 1 ? 4 : 0) + (has & 4 ? 4 : 0), before = has & 0x100 ? 4 : 0
        const stride = before + (has & 0x200 ? 4 : 0) + (has & 0x400 ? 4 : 0) + (has & 0x800 ? 4 : 0)
        if (has & 1) position = base + view.getInt32(run.start + 8)
        let length = has & 0x200 ? 0 : samples * size
        if (has & 0x200) for (let n = 0; n < samples; n += 1) length += view.getUint32(first + n * stride + before)
        if (tracks.has(id)) yield { start: position, end: position + length }
        position += length
      }
      previous = position
    }
  }
}

/** Notes a camera or encoder leaves between the pictures of H.264 and HEVC, such as its settings, the time and the position.
 *  A player skips them by their length, so that stays. */
function clearNotes(bytes: Uint8Array, view: DataView, { start, end }: { start: number; end: number }, { width, hevc }: Pictures) {
  for (let at = start, next = at; at + width < end; at = next) {
    let length = 0
    for (let n = 0; n < width; n += 1) length = length * 256 + view.getUint8(at + n)
    const first = view.getUint8(at + width)
    next = at + width + length
    if (!length) continue
    if (next > end || next > bytes.length) return
    if (hevc ? ![39, 40].includes(first >>> 1 & 63) : (first & 31) !== 6) continue
    // After two zeros a 3 is only there to keep them apart from the start of a picture. It is not counted.
    let from = at + width + (hevc ? 2 : 1), zeros = 0
    const read = () => {
      if (zeros >= 2 && bytes[from] === 3) from += 1, zeros = 0
      const value = from < next ? bytes[from] : 0
      zeros = value ? 0 : zeros + 1
      from += 1
      return value
    }
    const number = () => {
      let sum = 0, value = 255
      while (value === 255 && from < next) sum += value = read()
      return sum
    }
    while (from + 2 < next) {
      const type = number(), size = number()
      for (let n = 0; n < size && from < next; n += 1) if (read() && type === 5) bytes[from - 1] = 255
    }
  }
}

type Pictures = { width: number; hevc: boolean; setup: Part }

/** How the pictures of a track are written, when they are H.264 or HEVC. */
function pictures(view: DataView, format: Part): Pictures | undefined {
  if (!["avc1", "avc3", "hvc1", "hev1"].includes(format.type)) return
  const setup = [...mp4Boxes(view, format.start + 78, format.end)].find(box => box.type === "avcC" || box.type === "hvcC")
  const hevc = setup?.type === "hvcC", at = (setup?.start ?? 0) + (hevc ? 21 : 4)
  if (setup && at < setup.end) return { width: (view.getUint8(at) & 3) + 1, hevc, setup }
}

/** HEVC also lists such notes where it describes the whole track, each kind in a list of its own. */
function clearSetup(bytes: Uint8Array, view: DataView, { hevc, setup }: Pictures) {
  if (!hevc) return
  for (let at = setup.start + 23, lists = view.getUint8(setup.start + 22); lists > 0; lists -= 1) {
    const start = at + 3
    at = start
    for (let count = view.getUint16(start - 2); count > 0; count -= 1) at += 2 + view.getUint16(at)
    if (at > setup.end) throw new RangeError("Invalid HEVC description")
    clearNotes(bytes, view, { start, end: at }, { width: 2, hevc, setup })
  }
}

function clearMp4(bytes: Uint8Array, view: DataView) {
  const root = [...mp4Boxes(view, 0, bytes.length)], other = new Set<number>(), sizes = new Map<number, number>()
  const remove: Part[] = [], empty: { start: number; end: number }[] = [], films = new Map<number, Pictures>()
  const read = (box: Part, within: string) => {
    if (!mp4Kept[within].includes(box.type)) return remove.push(box)
    if (["mvhd", "tkhd", "mdhd"].includes(box.type)) empty.push({ start: box.start + 4, end: box.start + (view.getUint8(box.start) === 1 ? 20 : 12) })
    // The names of the track and of the encoder. Cameras write their own there.
    if (box.type === "hdlr") empty.push({ start: Math.min(box.start + 24, box.end), end: box.end })
    // Where an editor had the media on its own disk.
    if (box.type === "dinf") for (const list of mp4Boxes(view, box.start, box.end))
      if (list.type === "dref") for (const place of mp4Boxes(view, list.start + 8, list.end)) empty.push({ start: Math.min(place.start + 4, place.end), end: place.end })
    if (!Object.hasOwn(mp4Kept, box.type)) return
    const inside = [...mp4Boxes(view, box.start, box.end)]
    if (box.type === "trak") {
      const media = inside.find(item => item.type === "mdia"), header = inside.find(item => item.type === "tkhd")
      const parts = media ? [...mp4Boxes(view, media.start, media.end)] : [], handler = parts.find(item => item.type === "hdlr")
      const kind = handler ? ascii(view, handler.start + 8, 4) : ""
      // Cameras keep a position for every second in a track of its own, as data, text or subtitles.
      if (kind !== "vide" && kind !== "soun") {
        if (header) other.add(view.getUint32(header.start + (view.getUint8(header.start) === 1 ? 20 : 12)))
        empty.push(...sampleRanges(view, box))
        return remove.push(box)
      }
      const info = parts.find(item => item.type === "minf"), table = info && [...mp4Boxes(view, info.start, info.end)].find(item => item.type === "stbl")
      const formats = table && [...mp4Boxes(view, table.start, table.end)].find(item => item.type === "stsd")
      if (kind === "vide" && formats) for (const format of mp4Boxes(view, formats.start + 8, formats.end)) if (format.end - format.start >= 78) {
        empty.push({ start: format.start + 42, end: format.start + 74 })
        const film = pictures(view, format)
        if (!film || !header) continue
        clearSetup(bytes, view, film)
        films.set(view.getUint32(header.start + (view.getUint8(header.start) === 1 ? 20 : 12)), film)
        for (const range of sampleRanges(view, box)) clearNotes(bytes, view, range, film)
      }
    }
    for (const item of inside) {
      if (box.type === "moov" && item.type === "mvex") for (const extension of mp4Boxes(view, item.start, item.end))
        if (extension.type === "trex") sizes.set(view.getUint32(extension.start + 4), view.getUint32(extension.start + 16))
      read(item, box.type)
    }
  }
  for (const box of root) read(box, "file")
  const fragments = root.filter(box => box.type === "moof")
  for (const [id, film] of films) for (const range of fragmentRanges(view, fragments, new Set([id]), sizes)) clearNotes(bytes, view, range, film)
  if (other.size) {
    empty.push(...fragmentRanges(view, fragments, other, sizes))
    for (const fragment of fragments) {
      const tracks = [...mp4Boxes(view, fragment.start, fragment.end)].filter(box => box.type === "traf").map(box => {
        const { start } = [...mp4Boxes(view, box.start, box.end)].find(part => part.type === "tfhd")!
        return { box, flags: view.getUint32(start), id: view.getUint32(start + 4) }
      })
      // Without a base of its own, a track starts where the one before it ended, so that one has to stay.
      if (tracks.every(track => track.flags & 0x20001)) remove.push(...tracks.filter(track => other.has(track.id)).map(track => track.box))
    }
  }
  for (const { start, end } of empty) bytes.fill(0, start, end)
  for (const box of remove) {
    bytes.set(new TextEncoder().encode("free"), box.at + 4)
    bytes.fill(0, box.start, box.end)
  }
}

const webmCluster = 0x1f43b675, webmSegment = [0x114d9b74, 0x1549a966, 0x1654ae6b, webmCluster, 0x1c53bb6b, 0x1941a469, 0x1043a770, 0x1254c367]

function clearWebm(bytes: Uint8Array, view: DataView) {
  const other = new Set<number>()
  // An element of the same size that every player skips.
  const remove = (entry: { at: number; start: number; end: number }) => {
    bytes.fill(0, entry.at, entry.end)
    const width = Math.min(8, entry.start - entry.at - 1)
    bytes[entry.at] = 0xec
    let size = entry.end - entry.at - 1 - width
    for (let at = entry.at + width; at > entry.at; at -= 1, size = Math.floor(size / 256)) bytes[at] = size % 256
    bytes[entry.at + 1] |= 0x80 >>> (width - 1)
  }
  const number = (entry: { start: number; end: number } | undefined) => {
    let value = 0
    for (let at = entry?.start ?? 0; at < (entry?.end ?? 0); at += 1) value = value * 256 + bytes[at]
    return value
  }
  for (const root of ebml(view, 0, bytes.length)) {
    if (root.tag !== 0x18538067) {
      if (root.tag !== 0x1a45dfa3) remove(root)
      continue
    }
    for (let next = root.start; next < root.end;) {
      const [entry] = ebml(view, next, root.end)
      next = entry.end
      if (entry.tag === 0x1549a966) {
        for (const field of ebml(view, entry.start, entry.end)) {
          // Players expect the two names of the programs that made the file, so those stay and are empty.
          if (field.tag === 0x4d80 || field.tag === 0x5741) bytes.fill(0, field.start, field.end)
          else if (field.tag !== 0x2ad7b1 && field.tag !== 0x4489) remove(field)
        }
      } else if (entry.tag === 0x1654ae6b) {
        for (const track of ebml(view, entry.start, entry.end)) {
          // A checksum or padding between the tracks has no fields of its own.
          if (track.tag !== 0xae) {
            remove(track)
            continue
          }
          const fields = [...ebml(view, track.start, track.end)], kind = number(fields.find(field => field.tag === 0x83))
          if (kind !== 1 && kind !== 2) {
            other.add(number(fields.find(field => field.tag === 0xd7)))
            remove(track)
          } else for (const field of fields) {
            // Its name, what is said about its codec and attachments, and a checksum over them.
            if ([0x536e, 0x258688, 0x3a9697, 0x3b4040, 0x26b240, 0x7446, 0xbf].includes(field.tag)) remove(field)
          }
        }
      } else if (entry.tag === webmCluster) {
        for (const item of ebml(view, entry.start, entry.end, Infinity)) {
          // A live recorder leaves the length open. Such a cluster ends where the next part of the file begins.
          if (webmSegment.includes(item.tag)) {
            next = item.at
            break
          }
          const block = item.tag === 0xa0 ? [...ebml(view, item.start, item.end)].find(field => field.tag === 0xa1) : item.tag === 0xa3 ? item : null
          const track = block && vint(view, block.start, block.end, true)
          if (track ? other.has(track.value) : ![0xe7, 0xab, 0xa7].includes(item.tag)) remove(item)
        }
      // Only the index of the file and of its pictures stay beside these. Titles, chapters, tags and attachments go.
      } else if (entry.tag !== 0x114d9b74 && entry.tag !== 0x1c53bb6b) remove(entry)
    }
  }
}

/** A copy for publication. Phones and cameras write where, when and with what a recording was made beside the picture
 *  and sound. Whatever a player does not need becomes empty space of the same size, so what plays is unchanged byte for byte. */
export function withoutDetails(original: Uint8Array, type: string): Uint8Array {
  const bytes = original.slice(), view = new DataView(bytes.buffer)
  if (type.endsWith("/mp4")) clearMp4(bytes, view)
  else if (type.endsWith("/webm")) clearWebm(bytes, view)
  else if (type === "audio/wav") {
    for (let at = 12; at + 8 <= bytes.length;) {
      const length = view.getUint32(at + 4, true), end = Math.min(at + 8 + length, bytes.length)
      if (!["fmt ", "fact", "data"].includes(ascii(view, at, 4))) {
        bytes.set(new TextEncoder().encode("JUNK"), at)
        bytes.fill(0, at + 8, end)
      }
      at += 8 + length + length % 2
    }
  }
  return bytes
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
