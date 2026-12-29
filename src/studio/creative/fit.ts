import { CardError, type CardFormat } from './types.ts';
import { planText } from './typography.ts';

type Plan = typeof planText;

/** Plan text for one shape. A refusal names the shape, the text and how to make it fit. */
export function planFor(format: CardFormat, name: string, field: Parameters<Plan>[0], value: string, style: Parameters<Plan>[2],
  remedy?: string) {
  try {
    return planText(field, value, style);
  } catch (error) {
    if (!(error instanceof CardError) || error.code !== 'text_overflow') throw error;
    const words = value.trim().split(/\s+/);
    const fits = () => {
      try { return !!planText(field, words.join(' '), { ...style, size: style.minSize }); }
      catch { return false; }
    };
    // Quotes also use 'hook' and supply their own remedy for the customer's exact words.
    if (field === 'hook' && remedy === undefined && /[\r\n]/.test(value) && fits()) {
      throw new CardError('text_overflow', field,
        `The ${format} shape allows up to ${style.lines} lines for ${name}. Replace the line breaks with spaces to keep every word.`);
    }
    do words.pop(); while (words.length && !fits());
    const room = words.join(' ').length;
    throw new CardError('text_overflow', field,
      `The ${format} shape has no room for all of ${name}. ${remedy ?? 'Shorten it'}${room ? ` to about ${room} characters` : ''}.`);
  }
}
