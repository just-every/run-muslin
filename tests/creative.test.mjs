import assert from 'node:assert/strict';
import test from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { encode as encodeJpeg } from 'jpeg-js';
import { PNG } from 'pngjs';
import {
  CardError, createCardScene, getCardLayout, lockBrief, renderCard, renderCardScene, reviseCardScene,
} from '../src/studio/creative/index.ts';
import { renderQuote } from '../src/studio/creative/quote.ts';

const red = [185, 46, 62];
const blue = [32, 85, 197];
const ink = [20, 26, 36];
const secondaryInk = [62, 70, 81];
const paper = [249, 248, 244];
const white = [255, 255, 255];

const shot = new PNG({ width: 180, height: 120 });
for (let y = 0; y < shot.height; y++) {
  for (let x = 0; x < shot.width; x++) {
    const panel = x < shot.width / 2 ? red : blue;
    const marker = y >= 14 && y < 26 && (x % 90) >= 10 && (x % 90) < 55;
    shot.data.set([...(marker ? white : panel), 255], (y * shot.width + x) * 4);
  }
}
const original = { image: PNG.sync.write(shot), mime: 'image/png', source: { id: 'screen', revision: 2 } };
const card = {
  ...original,
  brand: 'Sample Studio',
  colour: '#284a92',
  format: 'square',
  hook: 'Find every revision',
  cta: 'See the demo',
  disclosure: 'Illustrative product data',
};

function decodeCard(bytes) {
  return PNG.sync.read(Buffer.from(bytes));
}

function pixel(png, x, y) {
  const at = (Math.floor(y) * png.width + Math.floor(x)) * 4;
  return [...png.data.subarray(at, at + 3)];
}

function inBox(png, box, colour) {
  let count = 0;
  for (let y = box.y; y < box.y + box.height; y++) {
    for (let x = box.x; x < box.x + box.width; x++) {
      const at = (y * png.width + x) * 4;
      if (colour.every((channel, index) => channel === png.data[at + index])) count++;
    }
  }
  return count;
}

function region(png, box) {
  const rows = Array.from({ length: box.height }, (_, y) => {
    const start = ((box.y + y) * png.width + box.x) * 4;
    return png.data.subarray(start, start + box.width * 4);
  });
  return Buffer.concat(rows);
}

function assertSafeArea(png, safe) {
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      if (x >= safe.x && x < safe.x + safe.width && y >= safe.y && y < safe.y + safe.height) continue;
      const at = (y * png.width + x) * 4;
      if (png.data[at] !== paper[0] || png.data[at + 1] !== paper[1] || png.data[at + 2] !== paper[2]) {
        assert.fail(`Paint at ${x},${y} outside the safe area`);
      }
    }
  }
}

function assertCard(png, format, accent = [40, 74, 146], buttonInk = white) {
  const layout = getCardLayout(format);
  const { image, brand, hook, cta, disclosure, safeArea } = layout;
  assert.deepEqual([png.width, png.height], [layout.width, layout.height]);
  assert.deepEqual(pixel(png, image.x + image.width * 0.30, image.y + image.height / 2), red);
  assert.deepEqual(pixel(png, image.x + image.width * 0.70, image.y + image.height / 2), blue);
  assert.ok(inBox(png, brand, secondaryInk) > 150, 'brand is painted');
  assert.ok(inBox(png, hook, ink) > 1000, 'hook is painted');
  assert.ok(inBox(png, cta, buttonInk) > 150, 'CTA has contrasting text');
  assert.ok(inBox(png, cta, accent) > 1000, 'CTA uses the brand colour');
  assert.ok(inBox(png, disclosure, secondaryInk) > 150, 'disclosure is painted');
  assertSafeArea(png, safeArea);
}

test('locked brief, crop revision and three real channel PNGs from the same original', async () => {
  const brand = { id: 'brand', revision: 1, name: card.brand, colour: card.colour };
  const brief = {
    id: 'brief', revision: 1, product: 'Example Records', audience: 'Product teams', use: 'Campaign',
    destination: 'Square ad', hook: card.hook, cta: card.cta, disclosure: card.disclosure,
    claims: [{ claim: 'Revision list is visible', source: { id: 'capture', revision: 1 } }],
  };
  const locked = lockBrief(brief, brand);
  const square = createCardScene(locked, original.source, { format: 'square' });
  const portrait = createCardScene(locked, original.source, { format: 'portrait', destination: 'Portrait ad' });
  const landscape = createCardScene(locked, original.source, { format: 'landscape', destination: 'Demo page', cta: 'Watch the tour' });
  const edited = reviseCardScene(portrait, {
    hook: 'The selected revision\nStays in view',
    crop: { x: 0.5, y: 0, width: 0.5, height: 1 },
  });

  brand.colour = '#fdc85a';
  brand.revision++;
  brief.claims[0].source.revision++;
  const second = createCardScene(lockBrief({
    ...brief, id: 'second', hook: 'Your work, in view', cta: 'Open the demo',
  }, brand), original.source, { format: 'square' });
  assert.equal(square.brief.brand.colour, '#284a92');
  assert.equal(square.brief.claims[0].source.revision, 1);
  assert.equal(second.brief.claims[0].source.revision, 2);
  assert.equal(portrait.crop, undefined);
  assert.equal(portrait.hook, brief.hook);
  assert.equal(edited.destination, 'Portrait ad');
  assert.equal(landscape.destination, 'Demo page');

  const squareBytes = await renderCardScene(square, original);
  assertCard(decodeCard(squareBytes), 'square');
  const renderedPortrait = decodeCard(await renderCardScene(portrait, original));
  assertCard(renderedPortrait, 'portrait');
  assertCard(decodeCard(await renderCardScene(landscape, original)), 'landscape');
  assertCard(decodeCard(await renderCardScene(second, original)), 'square', [253, 200, 90], [0, 0, 0]);

  const renderedEdit = decodeCard(await renderCardScene(edited, original));
  const frame = getCardLayout('portrait');
  assert.deepEqual(pixel(renderedEdit, frame.image.x + frame.image.width / 2, frame.image.y + frame.image.height / 2), blue);
  assert.equal(inBox(renderedEdit, frame.image, red), 0);
  assert.ok(inBox(renderedEdit, frame.hook, ink) > 1000);
  assert.notDeepEqual(region(renderedEdit, frame.hook), region(renderedPortrait, frame.hook));
  assert.deepEqual(region(renderedEdit, frame.cta), region(renderedPortrait, frame.cta));
  assert.deepEqual(region(renderedEdit, frame.disclosure), region(renderedPortrait, frame.disclosure));
  assertSafeArea(renderedEdit, frame.safeArea);
  assert.deepEqual(await renderCardScene(JSON.parse(JSON.stringify(square)), original), squareBytes);

  const replacement = reviseCardScene(edited, { crop: null }, { ...original.source, revision: 3 });
  assert.equal(replacement.crop, undefined);
  assert.equal(edited.source.revision, 2);
  await assert.rejects(renderCardScene(replacement, original), { code: 'source_mismatch', field: 'source' });
});

function assertSquareHeadlineOverflow(error) {
  assert.ok(error instanceof CardError);
  assert.equal(error.name, 'CardError');
  assert.equal(error.code, 'text_overflow');
  assert.equal(error.field, 'hook');
  assert.match(error.message, /\bsquare\b/i);
  assert.match(error.message, /\bheadline\b/i);
}

test('keeps three headline lines on portrait and explains how to keep every word on square', async () => {
  const hook = 'One\nsmall\nstep';
  const portrait = decodeCard(await renderCard({ ...card, format: 'portrait', hook }));
  assertCard(portrait, 'portrait');
  const box = getCardLayout('portrait').hook;
  const inkRows = Array.from({ length: box.height }, (_, y) =>
    inBox(portrait, { ...box, y: box.y + y, height: 1 }, ink) > 0);
  assert.equal(inkRows.filter((painted, y) => painted && !inkRows[y - 1]).length, 3);

  const square = { ...card, hook };
  await assert.rejects(renderCard(square), (error) => {
    assertSquareHeadlineOverflow(error);
    assert.match(error.message, /\b(?:line[ -]?breaks?|newlines?)\b/i);
    assert.match(error.message, /\b(?:replace|swap|change|remove|use)\b/i);
    assert.match(error.message, /\b(?:with|for|to|use|insert|add)\s+(?:a\s+)?spaces?\b/i);
    assert.doesNotMatch(error.message, /shorten|characters/i);
    return true;
  });
  assert.equal(square.hook, hook);
  const reflowed = square.hook.replaceAll('\n', ' ');
  assert.equal(reflowed, 'One small step');
  assertCard(decodeCard(await renderCard({ ...card, hook: reflowed })), 'square');
});

test('still advises shortening a square headline that overflows even without line breaks', async () => {
  const headline = 'Extraordinarily comprehensive colour documentation\nfor professional photographers and printers';
  for (const hook of [headline, headline.replace('\n', ' ')]) {
    await assert.rejects(renderCard({ ...card, hook }), (error) => {
      assertSquareHeadlineOverflow(error);
      assert.match(error.message, /\bshorten\b/i);
      const limit = Number(error.message.match(/(\d+)\s+characters?\b/i)?.[1]);
      assert.ok(limit > 0 && limit < hook.length, 'suggest a shorter headline length');
      return true;
    });
  }
});

test('a quote that would fit with spaces still needs an exact excerpt', async () => {
  const lines = Array.from({ length: 17 }, (_, index) => String(index + 1));
  const quote = (words) => renderQuote('square', words, 'Example', '', card);
  // The same words fit on fewer lines. The renderer must not suggest rewriting a quote.
  assert.equal(decodeCard(await quote(lines.join(' '))).width, getCardLayout('square').width);
  await assert.rejects(async () => quote(lines.join('\n')), (error) => {
    assert.ok(error instanceof CardError);
    assert.equal(error.code, 'text_overflow');
    assert.equal(error.field, 'hook');
    assert.match(error.message, /\b(?:exact|verbatim)\b/i);
    assert.doesNotMatch(error.message, /\b(?:line[ -]?breaks?|newlines?|spaces?)\b/i);
    return true;
  });
});

test('honours JPEG orientation before cropping and preserves the original panels', async () => {
  const jpg = encodeJpeg(shot, 95).data;
  // APP1 with a little-endian EXIF IFD0 orientation of 6 (90 degrees clockwise).
  const exif = Buffer.from('ffe1002245786966000049492a0008000000010012010300010000000600000000000000', 'hex');
  const image = Buffer.concat([jpg.subarray(0, 2), exif, jpg.subarray(2)]);
  const format = 'portrait';
  const { image: frame } = getCardLayout(format);
  const png = decodeCard(await renderCard({ ...card, format, image, mime: 'image/jpeg' }));
  const center = frame.x + frame.width / 2;
  for (const [position, expected] of [[0.25, red], [0.75, blue]]) {
    const observed = pixel(png, center, frame.y + frame.height * position);
    assert.ok(observed.every((channel, index) => Math.abs(channel - expected[index]) <= 4));
  }
  const cropped = decodeCard(await renderCard({
    ...card, format, image, mime: 'image/jpeg', crop: { x: 0, y: 0.5, width: 1, height: 0.5 },
  }));
  assert.ok(pixel(cropped, center, frame.y + frame.height / 2)
    .every((channel, index) => Math.abs(channel - blue[index]) <= 4));
});

function chunk(kind, data) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(data.length);
  header.write(kind, 4);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(data, crc32(header.subarray(4))));
  return Buffer.concat([header, data, checksum]);
}

function tinyPng({ width, height, depth, type, interlace = 0, samples, extra = [] }) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([depth, type, 0, 0, interlace], 8);
  return Buffer.concat([
    original.image.subarray(0, 8), chunk('IHDR', header), ...extra, chunk('IDAT', deflateSync(Uint8Array.from(samples))), chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('decodes packed, interlaced PNG transparency and 16-bit grayscale into the card', async () => {
  const frames = getCardLayout('square');
  const midY = frames.image.y + frames.image.height * 0.4;
  const midX = frames.image.x + frames.image.width / 2;
  const indexed = tinyPng({
    width: 2, height: 2, depth: 1, type: 3, interlace: 1,
    // Adam7 passes 1 and 6 are one pixel each. Pass 7 is the two-pixel row.
    samples: [0, 0, 0, 128, 0, 64],
    extra: [chunk('PLTE', Buffer.from([...red, ...blue])), chunk('tRNS', Buffer.from([0, 255]))],
  });
  const palette = decodeCard(await renderCard({ ...card, image: indexed }));
  assert.deepEqual(pixel(palette, midX - 150, midY), [233, 235, 236]);
  assert.deepEqual(pixel(palette, midX + 150, midY), blue);

  const grayscale = tinyPng({ width: 1, height: 1, depth: 16, type: 0, samples: [0, 0x80, 0] });
  const renderedGrey = decodeCard(await renderCard({ ...card, image: grayscale }));
  assert.deepEqual(pixel(renderedGrey, midX, midY), [128, 128, 128]);
});

test('reports actionable source, crop and safe-area errors instead of exporting a partial card', async () => {
  const corrupt = Buffer.from(original.image);
  corrupt[37] ^= 1;
  const excess = tinyPng({ width: 1, height: 1, depth: 8, type: 0, samples: [0, 0, 0] });
  const oversize = tinyPng({ width: 8193, height: 1, depth: 8, type: 0, samples: [0, 0] });
  const transparent = tinyPng({ width: 1, height: 1, depth: 8, type: 6, samples: [0, 255, 0, 0, 0] });
  for (const [edit, code, field] of [
    [{ mime: 'image/svg+xml' }, 'unsupported_mime', 'mime'],
    [{ mime: 'image/jpeg' }, 'mime_mismatch', 'mime'],
    [{ image: original.image.subarray(0, -1) }, 'invalid_source', 'image'],
    [{ image: corrupt }, 'invalid_source', 'image'],
    [{ image: excess }, 'invalid_source', 'image'],
    [{ image: oversize }, 'source_limit', 'image'],
    [{ image: transparent }, 'empty_crop', 'crop'],
    [{ crop: { x: 0.5, y: 0, width: 1, height: 1 } }, 'invalid_crop', 'crop'],
    [{ format: 'banner' }, 'invalid_format', 'format'],
    [{ colour: 'url(example)' }, 'invalid_colour', 'colour'],
    [{ hook: 'Hello 🚀' }, 'invalid_text', 'hook'],
    [{ disclosure: 'Disclosure and conditions apply. '.repeat(14) }, 'text_overflow', 'disclosure'],
  ]) {
    await assert.rejects(renderCard({ ...card, ...edit }), (error) =>
      error instanceof CardError && error.code === code && error.field === field && error.message.length > 10);
  }
});
