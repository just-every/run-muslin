import { tag, view } from './binary.ts';

const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  let crc = byte << 24;
  for (let bit = 0; bit < 8; bit++) crc = (crc << 1) ^ (crc < 0 ? 0x04c11db7 : 0);
  return crc;
});

function pageCrc(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0;
  for (let i = start; i < end; i++) {
    const byte = i >= start + 22 && i < start + 26 ? 0 : bytes[i];
    crc = (crc << 8) ^ crcTable[(crc >>> 24) ^ byte];
  }
  return crc >>> 0;
}

export function isOggAudio(bytes: Uint8Array): boolean {
  const data = view(bytes);
  const prefix = new Uint8Array(30);
  let stream = 0;
  let sequence = 0;
  let pending = false;
  let last = false;
  let codec: 'opus' | 'vorbis' | undefined;
  let packets = 0;
  let length = 0;
  for (let offset = 0; offset < bytes.length;) {
    if (last || offset + 27 > bytes.length || !tag(bytes, offset, 'OggS') || bytes[offset + 4] !== 0) return false;
    const flags = bytes[offset + 5];
    const serial = data.getUint32(offset + 14, true);
    if (sequence === 0) stream = serial;
    if (flags > 7 || !!(flags & 1) !== pending || !!(flags & 2) !== (sequence === 0) ||
        serial !== stream || data.getUint32(offset + 18, true) !== sequence++) return false;
    last = !!(flags & 4);
    const count = bytes[offset + 26];
    const table = offset + 27;
    const body = table + count;
    if (body > bytes.length) return false;
    let end = body;
    for (let i = table; i < body; i++) end += bytes[i];
    if (end > bytes.length || data.getUint32(offset + 22, true) !== pageCrc(bytes, offset, end)) return false;

    let position = body;
    for (let i = table; i < body; i++) {
      const size = bytes[i];
      if (length < prefix.length) {
        const copied = Math.min(size, prefix.length - length);
        prefix.set(bytes.subarray(position, position + copied), length);
      }
      length += size;
      position += size;
      pending = size === 255;
      if (pending) continue;
      if (packets === 0) {
        if (length >= 19 && tag(prefix, 0, 'OpusHead') && prefix[8] > 0 && prefix[8] < 16 && prefix[9] > 0 &&
            (prefix[18] === 0 ? prefix[9] <= 2 && length === 19 : length >= 21 + prefix[9])) codec = 'opus';
        else if (length === 30 && prefix[0] === 1 && tag(prefix, 1, 'vorbis') && view(prefix).getUint32(7) === 0 &&
            prefix[11] > 0 && view(prefix).getUint32(12, true) > 0 && (prefix[29] & 1)) codec = 'vorbis';
        else return false;
      } else if (packets === 1) {
        if (codec === 'opus' ? length < 16 || !tag(prefix, 0, 'OpusTags')
          : length < 12 || prefix[0] !== 3 || !tag(prefix, 1, 'vorbis')) return false;
      } else if (codec === 'vorbis' && packets === 2) {
        if (length <= 7 || prefix[0] !== 5 || !tag(prefix, 1, 'vorbis')) return false;
      } else if (!length || (codec === 'vorbis' && (prefix[0] & 1))) {
        return false;
      }
      packets++;
      length = 0;
    }
    offset = end;
  }
  return last && !pending && packets >= (codec === 'opus' ? 3 : 4);
}
