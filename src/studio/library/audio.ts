import { fourCC, tag, view } from './binary.ts';

export function isWave(bytes: Uint8Array): boolean {
  if (bytes.length < 44 || !tag(bytes, 0, 'RIFF') || !tag(bytes, 8, 'WAVE')) return false;
  const data = view(bytes);
  if (data.getUint32(4, true) + 8 !== bytes.length) return false;

  let alignment = 0;
  let samples = false;
  for (let offset = 12; offset < bytes.length;) {
    if (offset + 8 > bytes.length) return false;
    const type = fourCC(bytes, offset);
    const size = data.getUint32(offset + 4, true);
    const start = offset + 8;
    offset = start + size + (size & 1);
    if (offset > bytes.length) return false;
    if (type === 'fmt ') {
      if (alignment || size < 16) return false;
      let codec = data.getUint16(start, true);
      const channels = data.getUint16(start + 2, true);
      const rate = data.getUint32(start + 4, true);
      const byteRate = data.getUint32(start + 8, true);
      alignment = data.getUint16(start + 12, true);
      const bits = data.getUint16(start + 14, true);
      if (codec === 0xfffe) {
        if (size < 40 || data.getUint16(start + 16, true) < 22 ||
            data.getUint16(start + 16, true) + 18 > size || data.getUint16(start + 18, true) > bits ||
            data.getUint16(start + 26, true) !== 0 || data.getUint32(start + 28) !== 0x00001000 ||
            data.getUint32(start + 32) !== 0x800000aa || data.getUint32(start + 36) !== 0x00389b71) return false;
        codec = data.getUint16(start + 24, true);
      }
      if (!channels || !rate || (codec === 1 ? ![8, 16, 24, 32].includes(bits)
        : codec !== 3 || ![32, 64].includes(bits)) ||
          alignment !== channels * bits / 8 || byteRate !== rate * alignment) return false;
    } else if (type === 'data') {
      if (!alignment || samples || !size || size % alignment !== 0) return false;
      samples = true;
    }
  }
  return samples;
}

const mpeg1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const mpeg2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const frequencies = [44100, 48000, 32000];

export function isMp3(bytes: Uint8Array): boolean {
  let offset = 0;
  if (tag(bytes, 0, 'ID3')) {
    const version = bytes[3];
    const flags = bytes[5];
    if (bytes.length < 10 || version < 2 || version > 4 || bytes[4] === 255 ||
        (flags & (version === 4 ? 0x0f : version === 3 ? 0x1f : 0x3f))) return false;
    let length = 0;
    for (let i = 6; i < 10; i++) {
      if (bytes[i] > 127) return false;
      length = length * 128 + bytes[i];
    }
    offset = 10 + length;
    if (version === 4 && (flags & 0x10)) {
      if (!tag(bytes, offset, '3DI')) return false;
      for (let i = 3; i < 10; i++) if (bytes[offset + i] !== bytes[i]) return false;
      offset += 10;
    }
  }

  let frames = 0;
  const end = tag(bytes, bytes.length - 128, 'TAG') ? bytes.length - 128 : bytes.length;
  while (offset + 4 <= end) {
    const header = bytes[offset + 1];
    const options = bytes[offset + 2];
    const mode = bytes[offset + 3];
    const version = (header >>> 3) & 3;
    const rate = frequencies[(options >>> 2) & 3] / (version === 3 ? 1 : version === 2 ? 2 : 4);
    const kbps = (version === 3 ? mpeg1 : mpeg2)[options >>> 4];
    if (bytes[offset] !== 255 || (header & 0xe6) !== 0xe2 || version === 1 ||
        !rate || !kbps || (mode & 3) === 2) return false;
    const length = Math.floor((version === 3 ? 144000 : 72000) * kbps / rate) + ((options >>> 1) & 1);
    const sideInfo = version === 3 ? ((mode >>> 6) === 3 ? 17 : 32) : ((mode >>> 6) === 3 ? 9 : 17);
    if (length <= 4 + sideInfo + (header & 1 ? 0 : 2) || offset + length > end) return false;
    offset += length;
    frames++;
  }
  return frames > 0 && offset === end;
}
