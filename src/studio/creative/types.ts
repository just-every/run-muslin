export type CardFormat = 'square' | 'portrait' | 'landscape';

/** A normalized rectangle in the upright source. The selected area is fitted in full. */
export interface Crop {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Card {
  image: Uint8Array;
  mime: string;
  format: CardFormat;
  hook: string;
  cta: string;
  brand: string;
  /** Brand colour in #RGB or #RRGGBB form. */
  colour: string;
  /** Text required for this use, or an empty string when no disclosure applies. */
  disclosure: string;
  crop?: Crop;
}

export type CardErrorCode =
  | 'invalid_brief'
  | 'invalid_format'
  | 'invalid_crop'
  | 'invalid_colour'
  | 'invalid_text'
  | 'text_overflow'
  | 'unsupported_mime'
  | 'mime_mismatch'
  | 'invalid_source'
  | 'source_limit'
  | 'source_mismatch'
  | 'empty_crop';

export class CardError extends Error {
  readonly code: CardErrorCode;
  readonly field: string;

  constructor(code: CardErrorCode, field: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'CardError';
    this.code = code;
    this.field = field;
  }
}

export function checkedCrop(crop?: Crop): Crop {
  if (crop === undefined) return { x: 0, y: 0, width: 1, height: 1 };

  if (!crop || ![crop.x, crop.y, crop.width, crop.height].every(Number.isFinite)
    || crop.x < 0 || crop.y < 0 || crop.width <= 0 || crop.height <= 0
    || crop.x + crop.width > 1 || crop.y + crop.height > 1) {
    throw new CardError('invalid_crop', 'crop', 'Select a positive crop wholly within the normalized source rectangle.');
  }

  return { x: crop.x, y: crop.y, width: crop.width, height: crop.height };
}

export function checkedColour(colour: string): string {
  if (typeof colour !== 'string' || !/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(colour)) {
    throw new CardError('invalid_colour', 'colour', 'Use a hexadecimal brand colour such as #345 or #334455.');
  }
  const hex = colour.slice(1).toLowerCase();
  return hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex;
}
