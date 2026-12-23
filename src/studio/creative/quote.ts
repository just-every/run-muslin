import { planFor } from './fit.ts';
import { getCardLayout } from './layout.ts';
import { encodePng } from './png.ts';
import { Raster, type RGB } from './raster.ts';
import { CardError, checkedColour, type CardFormat } from './types.ts';
import { drawText, planText } from './typography.ts';

const ink: RGB = [20, 26, 36];
const quiet: RGB = [62, 70, 81];
const choosePart = 'Choose an exact part of them that is short enough: cut it down';

/** Sizes that suit each shape. Long words shrink towards `least`. */
const sizes: Record<CardFormat, { quote: number; name: number; note: number; mark: number }> = {
  square: { quote: 128, name: 40, note: 27, mark: 260 },
  portrait: { quote: 136, name: 46, note: 31, mark: 330 },
  landscape: { quote: 150, name: 44, note: 28, mark: 290 },
};
const least = 28;

/** The brand's name only introduces the words. One the card cannot set is left out and never costs the customer's quote. */
function brandLine(brand: string, width: number) {
  try { return planText('brand', brand, { width, height: 48, size: 34, minSize: 26, lines: 1 }); }
  catch (error) { if (error instanceof CardError) return null; throw error; }
}

/** Lines of about the same length: the narrowest setting with as many lines, or slightly smaller words where one would stand alone. */
function balanced(wording: string, plan: ReturnType<typeof planText>, style: { width: number; height: number; lines: number }) {
  const settle = (size: number) => {
    let best = planText('hook', wording, { ...style, size, minSize: size });
    for (let width = style.width * 0.96; width > style.width * 0.5; width *= 0.96) {
      try { best = planText('hook', wording, { ...style, width, lines: best.lines.length, size, minSize: size }); }
      catch { break; }
    }
    return best;
  };
  for (let size = plan.size; size >= Math.max(least, plan.size * 0.78); size -= 4) {
    const set = settle(size);
    if (set.lines.length === 1 || set.lines.at(-1)!.width >= set.width * 0.4) return set;
  }
  return settle(plan.size);
}

/** A customer's exact words as a card: a quotation mark in the brand's colour, the words, who said them and what has to stand beside them. */
export function renderQuote(format: CardFormat, words: string, name: string, note: string, brand: { brand: string; colour: string }) {
  const layout = getCardLayout(format), frame = layout.safeArea, size = sizes[format];
  if (words.length > 512) throw new CardError('invalid_text', 'hook', `A card holds up to 512 characters of the customer's words, and these are ${words.length}. ${choosePart}.`);
  const hex = checkedColour(brand.colour);
  const colour = [0, 2, 4].map(at => parseInt(hex.slice(at, at + 2), 16)) as unknown as RGB;
  // Paper with a breath of the brand's colour.
  const paper = colour.map(value => Math.round(249 + (value - 249) * 0.05)) as unknown as RGB;

  const title = brandLine(brand.brand, frame.width - 36);
  const mark = planText('hook', '“', { width: frame.width, height: size.mark, size: size.mark, minSize: size.mark, lines: 1 });
  const credit = planFor(format, 'the name they allowed', 'disclosure', name, { width: frame.width, height: 220, size: size.name, minSize: 26, lines: 4 });
  const beside = planFor(format, 'the disclosure that has to stand beside the words', 'disclosure', note, { width: frame.width, height: 180, size: size.note, minSize: 22, lines: 7 });
  const gap = { mark: 40, rule: 48, name: 30, note: beside.height ? 18 : 0 };
  const below = gap.rule + 6 + (credit.height ? gap.name + credit.height : 0) + gap.note + beside.height;
  const top = frame.y + (title ? 48 + 36 : 0), room = frame.y + frame.height - top;
  const style = { width: frame.width, height: room - mark.height - gap.mark - below, lines: 16 };
  const fitted = planFor(format, 'their words', 'hook', words, { ...style, size: size.quote, minSize: least }, choosePart);
  const quote = balanced(words, fitted, style);

  const raster = new Raster(layout.width, layout.height, paper);
  raster.fill({ x: 0, y: 0, width: format === 'landscape' ? 32 : 24, height: layout.height }, colour);
  if (title) {
    raster.rounded({ x: frame.x, y: frame.y + 14, width: 20, height: 20 }, 5, colour);
    drawText(raster, title, frame.x + 36, frame.y + 24 - Math.round(title.height / 2), quiet);
  }
  let y = top + Math.floor((room - mark.height - gap.mark - quote.height - below) / 2);
  drawText(raster, mark, frame.x, y, colour);
  y += mark.height + gap.mark;
  drawText(raster, quote, frame.x, y, ink);
  y += quote.height + gap.rule;
  raster.fill({ x: frame.x, y, width: 84, height: 6 }, colour);
  y += 6 + gap.name;
  drawText(raster, credit, frame.x, y, ink);
  y += credit.height + gap.note;
  drawText(raster, beside, frame.x, y, quiet);
  return encodePng(layout.width, layout.height, raster.rgb);
}
