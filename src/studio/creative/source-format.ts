import { CardError } from './types.ts';

export interface SourceImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
  readonly orientation: number;
}

export const maxSourcePixels = 8_500_000;

export function checkImageSize(width: number, height: number): void {
  if (!width || !height) {
    throw new CardError('invalid_source', 'image', 'The image has an empty dimension.');
  }
  if (width > 8192 || height > 8192 || width * height > maxSourcePixels) {
    throw new CardError('source_limit', 'image', 'Use an image at most 8.5 megapixels and 8192 pixels per side.');
  }
}

/** Read orientation from TIFF IFD0 in optional EXIF metadata. */
export function exifOrientation(bytes: Uint8Array): number {
  if (bytes.length < 8) return 1;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const order = view.getUint16(0);
  const littleEndian = order === 0x4949;
  if ((!littleEndian && order !== 0x4d4d) || view.getUint16(2, littleEndian) !== 42) return 1;

  const ifd = view.getUint32(4, littleEndian);
  if (ifd < 8 || ifd > bytes.length - 2) return 1;
  const count = view.getUint16(ifd, littleEndian);
  if (ifd + 2 + count * 12 > bytes.length) return 1;

  for (let offset = ifd + 2; offset < ifd + 2 + count * 12; offset += 12) {
    if (view.getUint16(offset, littleEndian) !== 0x0112) continue;
    if (view.getUint16(offset + 2, littleEndian) !== 3 || view.getUint32(offset + 4, littleEndian) !== 1) return 1;
    const orientation = view.getUint16(offset + 8, littleEndian);
    return orientation >= 1 && orientation <= 8 ? orientation : 1;
  }
  return 1;
}
