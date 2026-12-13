const vttTime = '(?:(\\d{2,}):)?([0-5]\\d):([0-5]\\d)\\.(\\d{3})';
const srtTime = '(\\d{2,}):([0-5]\\d):([0-5]\\d),(\\d{3})';
const vttTiming = new RegExp(`^${vttTime}[ \\t]+-->[ \\t]+${vttTime}(?:[ \\t]+[a-z]+:[^ \\t]+)*[ \\t]*$`);
const srtTiming = new RegExp(`^${srtTime}[ \\t]+-->[ \\t]+${srtTime}[ \\t]*$`);

function millis(match: RegExpMatchArray, offset: number): number {
  return (Number(match[offset] ?? 0) * 3600 + Number(match[offset + 1]) * 60 + Number(match[offset + 2])) *
    1000 + Number(match[offset + 3]);
}

export function isCaption(bytes: Uint8Array, kind: 'vtt' | 'srt'): boolean {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r\n?/g, '\n');
  } catch {
    return false;
  }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) return false;

  const blocks = text.split(/\n(?:[ \t]*\n)+/);
  let start = 0;
  if (kind === 'vtt') {
    if (!/^WEBVTT(?:[ \t][^\n]*)?(?:\n|$)/.test(blocks[0]) || blocks[0].includes('-->')) return false;
    start = 1;
  }

  let cues = 0;
  for (let i = start; i < blocks.length; i++) {
    if (!blocks[i].trim()) continue;
    const lines = blocks[i].split('\n');
    if (kind === 'vtt' && /^NOTE(?:[ \t]|$)/.test(lines[0])) continue;
    if (kind === 'vtt' && /^(STYLE|REGION)[ \t]*$/.test(lines[0])) {
      if (cues || lines.length < 2 || blocks[i].includes('-->')) return false;
      continue;
    }

    const timing = kind === 'srt' || !lines[0].includes('-->') ? 1 : 0;
    if (kind === 'srt' && !/^\d+$/.test(lines[0].trim())) return false;
    const match = lines[timing]?.match(kind === 'vtt' ? vttTiming : srtTiming);
    if (!match || !lines.slice(timing + 1).some((line) => line.trim())) return false;
    const from = millis(match, 1);
    const to = millis(match, 5);
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from >= to) return false;
    cues++;
  }
  return cues > 0;
}
