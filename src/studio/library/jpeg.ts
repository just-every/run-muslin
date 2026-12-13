import { view } from './binary.ts';

function quantization(bytes: Uint8Array, start: number, end: number, tables: Set<number>): boolean {
  while (start < end) {
    const header = bytes[start++];
    if ((header & 15) > 3 || header >>> 4 > 1) return false;
    start += header >>> 4 ? 128 : 64;
    if (start > end) return false;
    tables.add(header & 15);
  }
  return true;
}

function huffman(bytes: Uint8Array, start: number, end: number, tables: Set<number>): boolean {
  while (start + 17 <= end) {
    const header = bytes[start++];
    if ((header & 15) > 3 || header >>> 4 > 1) return false;
    let available = 1;
    let symbols = 0;
    for (let i = 0; i < 16; i++) {
      const count = bytes[start++];
      available = available * 2 - count;
      symbols += count;
      if (available <= 0) return false;
    }
    if (!symbols || symbols > 256 || start + symbols > end) return false;
    start += symbols;
    tables.add(header);
  }
  return start === end;
}

export function isJpeg(bytes: Uint8Array): boolean {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  const data = view(bytes);
  const components = new Map<number, number>();
  const scanned = new Set<number>();
  const quant = new Set<number>();
  const codes = new Set<number>();
  let frame = 0;
  let restartInterval = 0;

  for (let offset = 2; offset < bytes.length;) {
    if (bytes[offset++] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xd9) return scanned.size > 0 && scanned.size === components.size && offset === bytes.length;
    if (offset + 2 > bytes.length) return false;
    const length = data.getUint16(offset);
    const start = offset + 2;
    const end = offset + length;
    if (length < 2 || end > bytes.length) return false;
    offset = end;

    if (marker === 0xdb) {
      if (start === end || !quantization(bytes, start, end, quant)) return false;
    } else if (marker === 0xc4) {
      if (start === end || !huffman(bytes, start, end, codes)) return false;
    } else if (marker === 0xdd) {
      if (length !== 4) return false;
      restartInterval = data.getUint16(start);
    } else if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (frame || length < 11) return false;
      const precision = bytes[start];
      const count = bytes[start + 5];
      if ((precision !== 8 && (marker === 0xc0 || precision !== 12)) ||
          !data.getUint16(start + 1) || !data.getUint16(start + 3) ||
          !count || length !== 8 + count * 3) return false;
      for (let i = start + 6; i < end; i += 3) {
        const id = bytes[i];
        const x = bytes[i + 1] >>> 4;
        const y = bytes[i + 1] & 15;
        if (components.has(id) || x < 1 || x > 4 || y < 1 || y > 4 || bytes[i + 2] > 3) return false;
        components.set(id, bytes[i + 2]);
      }
      frame = marker;
    } else if (marker === 0xda) {
      const count = bytes[start];
      if (!frame || !count || count > 4 || length !== 6 + count * 2) return false;
      const ss = bytes[end - 3];
      const se = bytes[end - 2];
      const high = bytes[end - 1] >>> 4;
      const low = bytes[end - 1] & 15;
      if (frame === 0xc2
        ? ss > se || se > 63 || (ss === 0 ? se !== 0 : count !== 1) || low > 13 || (high !== 0 && high !== low + 1)
        : ss !== 0 || se !== 63 || high !== 0 || low !== 0) return false;

      const scan = new Set<number>();
      for (let i = start + 1; i < end - 3; i += 2) {
        const id = bytes[i];
        const table = components.get(id);
        const dc = bytes[i + 1] >>> 4;
        const ac = (bytes[i + 1] & 15) | 16;
        if (table === undefined || !quant.has(table) || scan.has(id) ||
            (ss === 0 && high === 0 && !codes.has(dc)) || (se > 0 && !codes.has(ac))) return false;
        scan.add(id);
        if (ss === 0 && high === 0) scanned.add(id);
      }

      let entropy = false;
      let restart = 0;
      while (offset < bytes.length) {
        if (bytes[offset] !== 0xff) {
          entropy = true;
          offset++;
          continue;
        }
        let next = offset + 1;
        while (bytes[next] === 0xff) next++;
        const code = bytes[next];
        if (code === 0) entropy = true;
        else if (code < 0xd0 || code > 0xd7 || code === undefined) break;
        else if (!entropy || !restartInterval || code !== 0xd0 + (restart++ % 8)) return false;
        offset = next + 1;
      }
      if (!entropy) return false;
    } else if ((marker < 0xe0 || marker > 0xef) && marker !== 0xfe) {
      return false;
    }
  }
  return false;
}
