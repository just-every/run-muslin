import { pngPasses, unpackPng } from './png-pixels.ts';
import { checkImageSize, exifOrientation, type SourceImage } from './source-format.ts';
import { CardError } from './types.ts';

const signature = [137, 80, 78, 71, 13, 10, 26, 10];
const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  for (let bit = 0; bit < 8; bit++) {
    index = (index >>> 1) ^ ((index & 1) ? 0xedb88320 : 0);
  }
  return index;
});

function crc32(bytes: Uint8Array, from: number, to: number): number {
  let crc = 0xffffffff;
  for (let i = from; i < to; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

export function isPng(bytes: Uint8Array): boolean {
  return signature.every((part, index) => bytes[index] === part);
}

function readPng(bytes: Uint8Array<ArrayBuffer>) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 45 || view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) {
    throw new Error('Missing or invalid PNG header.');
  }
  if (crc32(bytes, 12, 29) !== view.getUint32(29)) throw new Error('PNG header checksum failed.');

  const width = view.getUint32(16);
  const height = view.getUint32(20);
  checkImageSize(width, height);
  const depth = bytes[24];
  const colourType = bytes[25];
  const channels = [1, 0, 3, 1, 2, 0, 4][colourType];
  const depths = colourType === 0 ? [1, 2, 4, 8, 16] : colourType === 3 ? [1, 2, 4, 8] : [8, 16];
  if (!channels || !depths.includes(depth) || bytes[26] !== 0 || bytes[27] !== 0 || bytes[28] > 1) {
    throw new Error('Unsupported PNG colour type, bit depth, filter or interlace method.');
  }

  const compressed: Uint8Array<ArrayBuffer>[] = [];
  let palette: Uint8Array | undefined;
  let transparency: Uint8Array | undefined;
  let orientation = 1;
  let endedData = false;
  for (let offset = 33, count = 0; offset + 12 <= bytes.length; count++) {
    if (count === 8192) throw new CardError('source_limit', 'image', 'The PNG has too many chunks.');
    const length = view.getUint32(offset);
    const start = offset + 8;
    const end = start + length;
    if (end + 4 > bytes.length) throw new Error('Truncated PNG chunk.');
    const type = String.fromCharCode(...bytes.subarray(offset + 4, start));
    if (!/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type) || crc32(bytes, offset + 4, end) !== view.getUint32(end)) {
      throw new Error('Invalid PNG chunk name or checksum.');
    }
    if (compressed.length && type !== 'IDAT') endedData = true;
    offset = end + 4;

    switch (type) {
      case 'IDAT':
        if (endedData || (colourType === 3 && !palette)) throw new Error('Invalid PNG image data order.');
        compressed.push(bytes.subarray(start, end));
        break;
      case 'PLTE':
        if (palette || transparency || endedData || colourType === 0 || colourType === 4
          || !length || length % 3 || length / 3 > (colourType === 3 ? 1 << depth : 256)) {
          throw new Error('Invalid PNG palette.');
        }
        palette = bytes.subarray(start, end);
        break;
      case 'tRNS':
        if (transparency || endedData || !length
          || (colourType === 3 ? !palette || length > palette.length / 3
            : colourType === 0 ? length !== 2 : colourType !== 2 || length !== 6)) {
          throw new Error('Invalid PNG transparency.');
        }
        if (colourType !== 3) {
          for (let at = start; at < end; at += 2) {
            if (view.getUint16(at) >= 1 << depth) throw new Error('Invalid PNG transparency sample.');
          }
        }
        transparency = bytes.subarray(start, end);
        break;
      case 'eXIf':
        orientation = exifOrientation(bytes.subarray(start, end));
        break;
      case 'acTL':
      case 'fcTL':
      case 'fdAT':
        throw new Error('Choose a static PNG instead of an animated PNG.');
      case 'IEND':
        if (length || !compressed.length || offset !== bytes.length) throw new Error('Invalid PNG end chunk.');
        return { width, height, depth, colourType, channels, interlaced: bytes[28] === 1,
          compressed, palette, transparency, orientation };
      default:
        if (type[0] === type[0].toUpperCase()) throw new Error(`Unexpected critical PNG chunk ${type}.`);
    }
  }
  throw new Error('PNG is missing its end chunk.');
}

function compressedStream(chunks: Uint8Array<ArrayBuffer>[]): ReadableStream<Uint8Array<ArrayBuffer>> {
  const slices = function* () {
    for (const chunk of chunks) {
      for (let offset = 0; offset < chunk.length; offset += 16_384) {
        yield chunk.subarray(offset, offset + 16_384);
      }
    }
  }();
  return new ReadableStream({
    pull(controller) {
      const next = slices.next();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
  });
}

export async function decodePng(bytes: Uint8Array<ArrayBuffer>): Promise<SourceImage> {
  const png = readPng(bytes);
  const length = pngPasses(png).reduce((size, pass) => size + pass.rows * (1 + pass.rowBytes), 0);
  if (length > 40 * 1024 * 1024) {
    throw new CardError('source_limit', 'image', 'The decoded PNG exceeds 40 MiB of scanline data.');
  }
  const raw = new Uint8Array(length);
  const reader = compressedStream(png.compressed).pipeThrough(new DecompressionStream('deflate')).getReader();
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > length) throw new Error('Extra PNG scanline data.');
      raw.set(value, offset);
      offset += value.length;
    }
    if (offset !== length) throw new Error('Incomplete PNG scanline data.');
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  return { width: png.width, height: png.height, data: unpackPng(png, raw), orientation: png.orientation };
}

function writeChunk(png: Uint8Array, offset: number, type: string, data: Uint8Array): number {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  view.setUint32(offset, data.length);
  for (let i = 0; i < 4; i++) png[offset + 4 + i] = type.charCodeAt(i);
  png.set(data, offset + 8);
  const end = offset + 8 + data.length;
  view.setUint32(end, crc32(png, offset + 4, end));
  return end + 4;
}

export async function encodePng(width: number, height: number, rgb: Uint8Array): Promise<Uint8Array> {
  const stride = width * 3;
  const raw = new Uint8Array(height * (1 + stride));

  // The Sub filter compresses solid design elements and keeps output size predictable.
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    const start = y * (1 + stride);
    raw[start] = 1;
    for (let x = 0; x < stride; x++) raw[start + 1 + x] = rgb[row + x] - (x < 3 ? 0 : rgb[row + x - 3]);
  }

  const stream = compressedStream([raw]).pipeThrough(new CompressionStream('deflate'));
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 2, 0, 0, 0], 8);

  const output = new Uint8Array(57 + compressed.length);
  output.set(signature);
  const afterHeader = writeChunk(output, signature.length, 'IHDR', header);
  const afterData = writeChunk(output, afterHeader, 'IDAT', compressed);
  writeChunk(output, afterData, 'IEND', new Uint8Array(0));
  return output;
}
