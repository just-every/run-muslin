import { CardError, type CardFormat } from './types.ts';

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface TextBox extends Box {
  readonly size: number;
  readonly minSize: number;
  readonly lines: number;
}

export interface CardLayout {
  readonly width: number;
  readonly height: number;
  readonly safeArea: Box;
  readonly brand: TextBox;
  readonly hook: TextBox;
  readonly image: Box;
  readonly cta: TextBox;
  readonly disclosure: TextBox;
}

const box = (x: number, y: number, width: number, height: number): Box => ({ x, y, width, height });
const text = (bounds: Box, size: number, minSize: number, lines: number): TextBox =>
  ({ ...bounds, size, minSize, lines });

const layouts: Record<CardFormat, CardLayout> = {
  square: {
    width: 1080,
    height: 1080,
    safeArea: box(72, 64, 936, 952),
    brand: text(box(100, 64, 908, 48), 30, 26, 1),
    hook: text(box(72, 122, 936, 170), 76, 42, 2),
    image: box(72, 314, 936, 496),
    cta: text(box(72, 836, 936, 72), 34, 28, 1),
    disclosure: text(box(72, 932, 936, 84), 27, 24, 2),
  },
  portrait: {
    width: 1080,
    height: 1920,
    safeArea: box(96, 224, 888, 1344),
    brand: text(box(124, 224, 860, 56), 34, 28, 1),
    hook: text(box(96, 294, 888, 224), 84, 48, 3),
    image: box(96, 542, 888, 744),
    cta: text(box(96, 1320, 888, 80), 37, 30, 1),
    disclosure: text(box(96, 1426, 888, 142), 30, 26, 3),
  },
  landscape: {
    width: 1920,
    height: 1080,
    safeArea: box(96, 84, 1728, 912),
    brand: text(box(124, 148, 612, 56), 32, 26, 1),
    hook: text(box(96, 230, 640, 336), 84, 46, 4),
    image: box(796, 120, 1028, 840),
    cta: text(box(96, 602, 640, 76), 36, 28, 1),
    disclosure: text(box(96, 704, 640, 152), 28, 24, 4),
  },
};

/** Fixed static PNG templates. Bounds are in output pixels and can be shown in a placement preview. */
export function getCardLayout(format: CardFormat): CardLayout {
  if (!Object.hasOwn(layouts, format)) {
    throw new CardError('invalid_format', 'format', 'Choose square, portrait, or landscape.');
  }
  return structuredClone(layouts[format]);
}
