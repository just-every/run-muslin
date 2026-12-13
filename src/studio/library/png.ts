import { fourCC, view } from './binary.ts';

const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  let crc = byte;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  return crc;
});

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

const adam7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4],
  [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

async function checkScanlines(
  parts: Uint8Array<ArrayBuffer>[],
  width: number,
  height: number,
  bitsPerPixel: number,
  interlace: number,
): Promise<boolean> {
  const passes = (interlace ? adam7 : [[0, 0, 1, 1]]).flatMap(([x, y, dx, dy]) => {
    const columns = Math.ceil((width - x) / dx);
    const rows = Math.ceil((height - y) / dy);
    return columns > 0 && rows > 0 ? [{ stride: 1 + Math.ceil(columns * bitsPerPixel / 8), rows }] : [];
  });
  if (passes.reduce((sum, pass) => sum + pass.rows * pass.stride, 0) > 64 * 1024 * 1024) return false;

  const reader = new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  try {
    let pass = 0;
    let row = 0;
    let untilFilter = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return pass === passes.length && untilFilter === 0;
      for (let i = 0; i < value.length;) {
        if (untilFilter === 0) {
          const layout = passes[pass];
          if (!layout || value[i] > 4) return false;
          untilFilter = layout.stride;
          if (++row === layout.rows) {
            pass++;
            row = 0;
          }
        }
        const count = Math.min(untilFilter, value.length - i);
        untilFilter -= count;
        i += count;
      }
    }
  } catch {
    return false;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function isPng(bytes: Uint8Array<ArrayBuffer>): Promise<boolean> {
  const data = view(bytes);
  if (bytes.length < 45 || data.getUint32(0) !== 0x89504e47 || data.getUint32(4) !== 0x0d0a1a0a ||
      data.getUint32(8) !== 13 || fourCC(bytes, 12) !== 'IHDR') return false;

  const width = data.getUint32(16);
  const height = data.getUint32(20);
  const depth = bytes[24];
  const color = bytes[25];
  const interlace = bytes[28];
  const channels = [1, 0, 3, 1, 2, 0, 4][color] ?? 0;
  const depths = color === 0 ? [1, 2, 4, 8, 16] : color === 3 ? [1, 2, 4, 8] : [8, 16];
  if (!width || !height || width > 0x7fffffff || height > 0x7fffffff || !channels ||
      !depths.includes(depth) || bytes[26] !== 0 || bytes[27] !== 0 || interlace > 1 ||
      crc32(bytes, 12, 29) !== data.getUint32(29)) return false;

  const parts: Uint8Array<ArrayBuffer>[] = [];
  let palette = false;
  let seenData = false;
  let closedData = false;
  for (let offset = 33; offset + 12 <= bytes.length;) {
    const size = data.getUint32(offset);
    const type = fourCC(bytes, offset + 4);
    const start = offset + 8;
    const end = start + size;
    if (end + 4 > bytes.length || !/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type) ||
        crc32(bytes, offset + 4, end) !== data.getUint32(end)) return false;

    if (seenData && type !== 'IDAT') closedData = true;
    switch (type) {
      case 'PLTE':
        if (palette || seenData || color === 0 || color === 4 || size === 0 || size % 3 ||
            size / 3 > (color === 3 ? 2 ** depth : 256)) return false;
        palette = true;
        break;
      case 'IDAT':
        if (closedData || parts.length >= 32768 || (color === 3 && !palette)) return false;
        seenData = true;
        if (size) parts.push(bytes.subarray(start, end));
        break;
      case 'IEND':
        return size === 0 && end + 4 === bytes.length && parts.length > 0 &&
          checkScanlines(parts, width, height, depth * channels, interlace);
      default:
        if (type[0] === type[0].toUpperCase()) return false;
    }
    offset = end + 4;
  }
  return false;
}
