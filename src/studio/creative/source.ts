import { decode as decodeJpegPixels } from 'jpeg-js';
import { decodePng, isPng } from './png.ts';
import { checkImageSize, exifOrientation, maxSourcePixels, type SourceImage } from './source-format.ts';
import { CardError } from './types.ts';

function isJpeg(bytes: Uint8Array): boolean {
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function jpegOrientation(bytes: Uint8Array): number {
  if (bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) throw new Error('JPEG is missing its end marker.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let orientation = 1;
  let hasFrame = false;

  for (let offset = 2; offset < bytes.length - 1;) {
    if (bytes[offset++] !== 0xff) throw new Error('Invalid JPEG marker.');
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xd9 || offset + 2 > bytes.length) break;

    const length = view.getUint16(offset);
    const end = offset + length;
    if (length < 2 || end > bytes.length) throw new Error('Truncated JPEG segment.');

    const start = offset + 2;
    if (marker === 0xe1 && length >= 8 && view.getUint32(start) === 0x45786966 && view.getUint16(start + 4) === 0) {
      orientation = exifOrientation(bytes.subarray(start + 6, end));
    }
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (length < 8 || hasFrame || bytes[start] !== 8) throw new Error('Invalid JPEG frame.');
      checkImageSize(view.getUint16(start + 3), view.getUint16(start + 1));
      hasFrame = true;
    }
    if (marker === 0xda && hasFrame) return orientation;
    offset = end;
  }
  throw new Error('JPEG has no supported image frame and scan.');
}

function decodeJpeg(bytes: Uint8Array): SourceImage {
  const orientation = jpegOrientation(bytes);
  const decoded = decodeJpegPixels(bytes, {
    useTArray: true,
    formatAsRGBA: true,
    tolerantDecoding: false,
    maxResolutionInMP: maxSourcePixels / 1_000_000,
    maxMemoryUsageInMB: 80,
  });
  if (decoded.data.length !== decoded.width * decoded.height * 4) throw new Error('Incomplete JPEG pixels.');
  return { width: decoded.width, height: decoded.height, data: decoded.data, orientation };
}

export async function decodeSource(bytes: Uint8Array, mime: string): Promise<SourceImage> {
  if (!(bytes instanceof Uint8Array) || !bytes.length) {
    throw new CardError('invalid_source', 'image', 'Supply the original image as non-empty bytes.');
  }
  if (bytes.length > 12 * 1024 * 1024) {
    throw new CardError('source_limit', 'image', 'Use an original image at most 12 MiB.');
  }

  const mediaType = typeof mime === 'string' ? mime.trim().toLowerCase() : '';
  const png = mediaType === 'image/png';
  if (!png && mediaType !== 'image/jpeg' && mediaType !== 'image/jpg') {
    throw new CardError('unsupported_mime', 'mime', 'Supply a PNG or JPEG original.');
  }
  if (png ? !isPng(bytes) : !isJpeg(bytes)) {
    throw new CardError('mime_mismatch', 'mime', 'The original bytes do not match the declared image type.');
  }

  try {
    return png ? await decodePng(new Uint8Array(bytes)) : decodeJpeg(bytes);
  } catch (error) {
    if (error instanceof CardError) throw error;
    const detail = error instanceof Error ? error.message : 'Decode failed.';
    if (detail.startsWith('maxMemoryUsageInMB limit exceeded')) {
      throw new CardError('source_limit', 'image', 'The JPEG exceeds the 80 MiB decoder budget.', { cause: error });
    }
    throw new CardError('invalid_source', 'image', `Could not decode the ${png ? 'PNG' : 'JPEG'} original. ${detail}`, { cause: error });
  }
}
