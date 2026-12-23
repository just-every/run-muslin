import { element, uint } from './webm.ts';

const SEGMENT = 0x18538067, SEEK = 0x114d9b74, INFO = 0x1549a966, TRACKS = 0x1654ae6b, CLUSTER = 0x1f43b675, CUES = 0x1c53bb6b;
const LENGTH = 0x4489, TIME = 0xe7, BLOCK = 0xa3, GROUP = 0xa0, GROUPED = 0xa1, SPACE = 0xec;

/** When this block plays, counted from the start of its cluster. */
function offsetOf(bytes: Uint8Array, start: number): number {
  const at = start + Math.clz32(bytes[start]) - 23;
  return (bytes[at] << 24 | bytes[at + 1] << 16) >> 16;
}

/**
 * A browser writes a recording while it runs, so the file never says how long it is, and a player then shows no
 * length and no position. This adds the length and leaves every picture and sound as it is. A file that says its
 * length, or that names positions inside itself, comes back unchanged.
 */
export function withLength(bytes: Uint8Array): Uint8Array {
  const size = bytes.length;
  let segment = element(bytes, element(bytes, 0, size)?.end ?? size, size);
  while (segment?.id === SPACE && !segment.unknown) segment = element(bytes, segment.end, size);
  if (segment?.id !== SEGMENT || !segment.unknown) return bytes;

  let info: { at: number; start: number; end: number } | undefined, last = 0;
  for (let at = segment.start; at < size;) {
    const part = element(bytes, at, size);
    if (!part || part.unknown && part.id !== CLUSTER || part.id === SEEK || part.id === CUES) return bytes;
    let time = 0, next = part.end;
    if (part.id === INFO || part.id === CLUSTER) for (let from = part.start; from < part.end;) {
      const item = element(bytes, from, part.end);
      if (!item || item.id === LENGTH) return bytes;
      // An open cluster ends where the next part of the file begins.
      if (part.unknown && [SEEK, INFO, TRACKS, CLUSTER, CUES].includes(item.id)) {
        next = from;
        break;
      }
      if (item.unknown) return bytes;
      if (item.id === TIME) {
        // A time written in more than six bytes is not read here, so the length would be a guess.
        if (item.end - item.start > 6) return bytes;
        time = uint(bytes, item);
      }
      let block = item.id === BLOCK ? item : undefined;
      if (item.id === GROUP) for (let inner = item.start; inner < item.end && !block;) {
        const child = element(bytes, inner, item.end);
        if (!child) return bytes;
        if (child.id === GROUPED) block = child;
        inner = child.end;
      }
      if (block) last = Math.max(last, time + offsetOf(bytes, block.start));
      from = item.end;
    }
    if (part.id === INFO) info = { at, start: part.start, end: part.end };
    at = next;
  }
  if (!info || !last) return bytes;

  const head = new DataView(new ArrayBuffer(4 + 8 + 11));
  head.setUint32(0, INFO);
  head.setBigUint64(4, 1n << 56n | BigInt(info.end - info.start + 11));
  head.setUint16(12, LENGTH);
  head.setUint8(14, 0x88);
  head.setFloat64(15, last);
  const result = new Uint8Array(size + head.byteLength - (info.start - info.at));
  result.set(bytes.subarray(0, info.at));
  result.set(new Uint8Array(head.buffer), info.at);
  result.set(bytes.subarray(info.start), info.at + head.byteLength);
  return result;
}
