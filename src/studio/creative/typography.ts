import { parse, type Font, type Path } from 'opentype.js';
import { barlowCardWoff } from './barlow-data.ts';
import { drawGlyphs } from './glyph-raster.ts';
import type { Raster, RGB } from './raster.ts';
import { CardError, type Card } from './types.ts';

type TextField = 'brand' | 'hook' | 'cta' | 'disclosure';

interface TextStyle {
  width: number;
  height: number;
  lines: number;
  size: number;
  minSize: number;
}

interface Line {
  path: Path;
  left: number;
  width: number;
  top: number;
  bottom: number;
  baseline: number;
}

interface TextPlan {
  lines: Line[];
  width: number;
  height: number;
  top: number;
}

let face: Font | undefined;

function loadFont(): Font {
  face ??= parse(Uint8Array.from(atob(barlowCardWoff), (char) => char.charCodeAt(0)).buffer);
  return face;
}

function checkedText(field: TextField, value: Card[TextField], font: Font): string {
  if (typeof value !== 'string' || value.length > 512 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(value)) {
    throw new CardError('invalid_text', field, 'Use up to 512 characters of printable card text.');
  }
  const text = value.normalize('NFC').split(/\r\n?|\n/)
    .map((line) => line.trim().replace(/[^\S\n]+/g, ' ')).filter(Boolean).join('\n');
  if (!text && field !== 'disclosure') {
    throw new CardError('invalid_text', field, 'Provide text for this card field.');
  }
  for (const char of text) {
    if (char !== '\n' && font.charToGlyphIndex(char) === 0) {
      const codePoint = char.codePointAt(0)!.toString(16).toUpperCase();
      throw new CardError('invalid_text', field, `The card typeface does not cover U+${codePoint}.`);
    }
  }
  return text;
}

function lineAt(font: Font, text: string, size: number): Line {
  const path = font.getPath(text, 0, 0, size);
  const bounds = path.getBoundingBox();
  const left = Math.min(0, bounds.x1);
  const width = Math.ceil(Math.max(bounds.x2, font.getAdvanceWidth(text, size)) - left);
  return { path, left, width, top: bounds.y1, bottom: bounds.y2, baseline: 0 };
}

function fitText(font: Font, words: string[][], style: TextStyle, size: number): TextPlan | undefined {
  const lines: Line[] = [];
  for (const paragraph of words) {
    let joined = paragraph[0];
    let line = lineAt(font, joined, size);
    for (const word of paragraph.slice(1)) {
      const candidate = `${joined} ${word}`;
      const next = lineAt(font, candidate, size);
      if (next.width <= style.width) {
        line = next;
        joined = candidate;
      } else {
        lines.push(line);
        if (lines.length >= style.lines || line.width > style.width) return undefined;
        joined = word;
        line = lineAt(font, joined, size);
      }
    }
    lines.push(line);
    if (lines.length > style.lines || line.width > style.width) return undefined;
  }

  const leading = Math.ceil(size * 1.13);
  lines.forEach((line, index) => { line.baseline = index * leading; });
  const top = Math.floor(Math.min(...lines.map((line) => line.baseline + line.top)));
  const bottom = Math.ceil(Math.max(...lines.map((line) => line.baseline + line.bottom)));
  if (bottom - top > style.height) return undefined;
  return { lines, top, height: bottom - top, width: Math.max(...lines.map((line) => line.width)) };
}

export function planText(field: TextField, value: string, style: TextStyle): TextPlan {
  const font = loadFont();
  const text = checkedText(field, value, font);
  if (!text) return { lines: [], width: 0, height: 0, top: 0 };

  const words = text.split('\n').map((line) => line.split(' '));
  for (let size = style.size;; size = Math.max(style.minSize, size - 2)) {
    const plan = fitText(font, words, style, size);
    if (plan) {
      if (plan.height === 0) throw new CardError('invalid_text', field, 'Provide visible card text.');
      return plan;
    }
    if (size === style.minSize) break;
  }
  throw new CardError('text_overflow', field, 'Shorten the text to fit the selected format at a readable size.');
}

export function drawText(raster: Raster, plan: TextPlan, x: number, y: number, ink: RGB): void {
  for (const line of plan.lines) {
    drawGlyphs(raster, line.path.commands, x - line.left, y - plan.top + line.baseline, ink);
  }
}
