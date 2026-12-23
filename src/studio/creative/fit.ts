import { CardError, type CardFormat } from './types.ts';
import { planText } from './typography.ts';

type Plan = typeof planText;

/** Plan text for one shape. A refusal names the shape, the text and about how much of it has room there. */
export function planFor(format: CardFormat, name: string, field: Parameters<Plan>[0], value: string, style: Parameters<Plan>[2],
  remedy = 'Shorten it') {
  try {
    return planText(field, value, style);
  } catch (error) {
    if (!(error instanceof CardError) || error.code !== 'text_overflow') throw error;
    const words = value.trim().split(/\s+/);
    const fits = () => {
      try { return !!planText(field, words.join(' '), { ...style, size: style.minSize }); }
      catch { return false; }
    };
    do words.pop(); while (words.length && !fits());
    const room = words.join(' ').length;
    throw new CardError('text_overflow', field, `The ${format} shape has no room for all of ${name}. ${remedy}${room ? ` to about ${room} characters` : ''}.`);
  }
}
