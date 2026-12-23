import { tag } from './binary.ts';

type Element = { id: number; start: number; end: number; unknown: boolean };

function vint(bytes: Uint8Array, start: number, end: number, id = false) {
  const first = bytes[start];
  if (start >= end || !first) return;
  let length = 1;
  let marker = 0x80;
  while (!(first & marker)) {
    marker >>>= 1;
    length++;
  }
  if (start + length > end || (id && length > 4)) return;
  let value = id ? first : first & (marker - 1);
  let unknown = !id && value === marker - 1;
  for (let offset = start + 1; offset < start + length; offset++) {
    value = value * 256 + bytes[offset];
    unknown &&= bytes[offset] === 255;
  }
  if (!unknown && !Number.isSafeInteger(value)) return;
  return { value, length, unknown };
}

export function element(bytes: Uint8Array, offset: number, end: number): Element | undefined {
  const id = vint(bytes, offset, end, true);
  if (!id) return;
  const size = vint(bytes, offset + id.length, end);
  if (!size) return;
  const start = offset + id.length + size.length;
  if (!size.unknown && size.value > end - start) return;
  return { id: id.value, start, end: size.unknown ? end : start + size.value, unknown: size.unknown };
}

function children(bytes: Uint8Array, start: number, end: number): Element[] | undefined {
  const entries: Element[] = [];
  for (let offset = start; offset < end;) {
    const child = element(bytes, offset, end);
    if (!child || child.unknown || entries.length >= 32768) return;
    entries.push(child);
    offset = child.end;
  }
  return entries;
}

export function uint(bytes: Uint8Array, item: Element | undefined): number {
  if (!item || item.end === item.start || item.end - item.start > 6) return 0;
  let value = 0;
  for (let i = item.start; i < item.end; i++) value = value * 256 + bytes[i];
  return value;
}

function matches(bytes: Uint8Array, item: Element | undefined, values: string[]): boolean {
  return !!item && values.some((value) => item.end - item.start === value.length && tag(bytes, item.start, value));
}

function blockTrack(bytes: Uint8Array, block: Element): number | undefined {
  const { start, end } = block;
  const track = vint(bytes, start, end);
  if (!track?.value || track.unknown || start + track.length + 3 >= end) return;
  const flags = bytes[start + track.length + 2];
  const lacing = (flags >>> 1) & 3;
  let offset = start + track.length + 3;
  if (!lacing) return track.value;
  const count = bytes[offset++] + 1;
  if (count < 2) return;
  if (lacing === 2) return offset < end && (end - offset) % count === 0 ? track.value : undefined;

  let total = 0;
  let previous = 0;
  for (let i = 1; i < count; i++) {
    let size = 0;
    if (lacing === 1) {
      let part = 255;
      while (part === 255) {
        if (offset >= end) return;
        part = bytes[offset++];
        size += part;
      }
    } else {
      const length = vint(bytes, offset, end);
      if (!length || length.unknown || length.length > 4) return;
      offset += length.length;
      size = i === 1 ? length.value : previous + length.value - (2 ** (7 * length.length - 1) - 1);
    }
    if (size <= 0) return;
    previous = size;
    total += size;
  }
  if (total < end - offset) return track.value;
}

const segmentChildren = new Set([0x114d9b74, 0x1549a966, 0x1654ae6b, 0x1f43b675, 0x1c53bb6b,
  0x1941a469, 0x1043a770, 0x1254c367]);

function cluster(bytes: Uint8Array, item: Element, tracks: Set<number>): number | undefined {
  let timestamp = false;
  let offset = item.start;
  for (; offset < item.end;) {
    const child = element(bytes, offset, item.end);
    if (!child) return;
    if (item.unknown && segmentChildren.has(child.id)) break;
    if (child.unknown) return;
    if (child.id === 0xe7) {
      if (timestamp || child.end - child.start < 1 || child.end - child.start > 8) return;
      timestamp = true;
    }
    let block: Element | undefined;
    if (child.id === 0xa3) block = child;
    if (child.id === 0xa0) {
      const group = children(bytes, child.start, child.end);
      block = group?.find((entry) => entry.id === 0xa1);
      if (!block) return;
    }
    if (block) {
      const track = blockTrack(bytes, block);
      if (track === undefined) return;
      tracks.add(track);
    }
    offset = child.end;
  }
  if (timestamp) return offset;
}

export function isWebm(bytes: Uint8Array, kind: 'video' | 'audio'): boolean {
  const header = element(bytes, 0, bytes.length);
  if (!header || header.id !== 0x1a45dfa3 || header.unknown) return false;
  const fields = children(bytes, header.start, header.end);
  if (!matches(bytes, fields?.find((entry) => entry.id === 0x4282), ['webm'])) return false;
  let segment = element(bytes, header.end, bytes.length);
  // A top-level Void may pad the space between the header and segment.
  while (segment?.id === 0xec && !segment.unknown) segment = element(bytes, segment.end, bytes.length);
  if (!segment || segment.id !== 0x18538067 || segment.end !== bytes.length) return false;

  const tracks = new Set<number>();
  const matching = new Set<number>();
  const blocks = new Set<number>();
  let info = false;
  for (let offset = segment.start; offset < segment.end;) {
    const item = element(bytes, offset, segment.end);
    if (!item || (item.unknown && item.id !== 0x1f43b675)) return false;
    offset = item.end;
    if (item.id === 0x1549a966) {
      const groups = children(bytes, item.start, item.end);
      if (!groups) return false;
      const scale = groups.find((entry) => entry.id === 0x2ad7b1);
      if (scale && !uint(bytes, scale)) return false;
      info = true;
    } else if (item.id === 0x1654ae6b) {
      const entries = children(bytes, item.start, item.end);
      if (!entries) return false;
      for (const entry of entries.filter((entry) => entry.id === 0xae)) {
        const properties = children(bytes, entry.start, entry.end);
        if (!properties) return false;
        const number = uint(bytes, properties.find((entry) => entry.id === 0xd7));
        const type = uint(bytes, properties.find((entry) => entry.id === 0x83));
        const codec = properties.find((entry) => entry.id === 0x86);
        if (!number || !type || tracks.has(number) || (kind === 'audio' && type === 1)) return false;
        tracks.add(number);
        if (kind === 'video' && type === 1) {
          const video = properties.find((entry) => entry.id === 0xe0);
          const dimensions = video && children(bytes, video.start, video.end);
          if (!dimensions || !uint(bytes, dimensions.find((entry) => entry.id === 0xb0)) ||
              !uint(bytes, dimensions.find((entry) => entry.id === 0xba)) ||
              !matches(bytes, codec, ['V_VP8', 'V_VP9', 'V_AV1'])) return false;
          matching.add(number);
        } else if (kind === 'audio' && type === 2) {
          if (!matches(bytes, codec, ['A_OPUS', 'A_VORBIS'])) return false;
          matching.add(number);
        }
      }
    } else if (item.id === 0x1f43b675) {
      const end = cluster(bytes, item, blocks);
      if (end === undefined) return false;
      offset = end;
    }
  }
  return info && [...blocks].every((track) => tracks.has(track)) && [...matching].some((track) => blocks.has(track));
}
