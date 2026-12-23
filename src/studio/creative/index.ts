import { getCardLayout } from './layout.ts';
import { drawPicture } from './picture.ts';
import { encodePng } from './png.ts';
import { Raster, type RGB } from './raster.ts';
import { decodeSource } from './source.ts';
import { CardError, checkedColour, checkedCrop, type Card } from './types.ts';
import { planFor } from './fit.ts';
import { drawText } from './typography.ts';
import type { CardOriginal, CardScene } from './scene.ts';

export { getCardLayout, type Box, type CardLayout } from './layout.ts';
export { createCardScene, lockBrief, reviseCardScene } from './scene.ts';
export type { BrandRevision, BriefRevision, CardOriginal, CardScene, CardSceneEdit, ClaimEvidence, LockedBrief, RevisionRef } from './scene.ts';
export { CardError, type Card, type CardErrorCode, type CardFormat, type Crop } from './types.ts';

const paper: RGB = [249, 248, 244];
const ink: RGB = [20, 26, 36];
const secondaryInk: RGB = [62, 70, 81];
const white: RGB = [255, 255, 255];
const black: RGB = [0, 0, 0];

function contrastInk(colour: RGB): RGB {
  const [r, g, b] = colour.map((value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? black : white;
}

/** Render a local original and placement copy into an opaque, static RGB PNG. */
export async function renderCard(input: Card): Promise<Uint8Array> {
  const layout = getCardLayout(input.format);
  const crop = checkedCrop(input.crop);
  const hex = checkedColour(input.colour);
  const colour: RGB = [0, 2, 4].map((offset) => parseInt(hex.slice(offset, offset + 2), 16)) as [number, number, number];
  const brand = planFor(input.format, 'the brand name', 'brand', input.brand, layout.brand);
  const hook = planFor(input.format, 'the headline', 'hook', input.hook, layout.hook);
  const cta = planFor(input.format, 'the call to action', 'cta', input.cta, { ...layout.cta, width: layout.cta.width - 56, height: layout.cta.height - 20 });
  const disclosure = planFor(input.format, 'the disclosure and credit in the permission', 'disclosure', input.disclosure, layout.disclosure);
  const image = await decodeSource(input.image, input.mime);

  const raster = new Raster(layout.width, layout.height, paper);
  const brandY = layout.brand.y + Math.floor((layout.brand.height - brand.height) / 2);
  raster.rounded({ x: layout.brand.x - 28, y: layout.brand.y + Math.floor((layout.brand.height - 16) / 2),
    width: 16, height: 16 }, 4, colour);
  drawText(raster, brand, layout.brand.x, brandY, secondaryInk);
  drawText(raster, hook, layout.hook.x, layout.hook.y + Math.floor((layout.hook.height - hook.height) / 2), ink);

  const frame = layout.image;
  raster.rounded(frame, 16, [218, 221, 225]);
  raster.rounded({ x: frame.x + 2, y: frame.y + 2, width: frame.width - 4, height: frame.height - 4 }, 14, [233, 235, 236]);
  drawPicture(raster, image, { x: frame.x + 12, y: frame.y + 12, width: frame.width - 24, height: frame.height - 24 }, crop);

  const button = { ...layout.cta, width: cta.width + 56 };
  raster.rounded(button, 14, colour);
  drawText(raster, cta, button.x + 28, button.y + Math.floor((button.height - cta.height) / 2), contrastInk(colour));
  drawText(raster, disclosure, layout.disclosure.x, layout.disclosure.y, secondaryInk);
  return encodePng(layout.width, layout.height, raster.rgb);
}

/** Render a saved scene using the exact source revision resolved by the caller. */
export async function renderCardScene(scene: CardScene, original: CardOriginal): Promise<Uint8Array> {
  if (scene.source.id !== original.source?.id || scene.source.revision !== original.source?.revision) {
    throw new CardError('source_mismatch', 'source', 'Load the original matching the scene source ID and revision.');
  }
  const { brief, format, hook, cta, crop } = scene;
  return renderCard({
    image: original.image,
    mime: original.mime,
    format,
    hook,
    cta,
    brand: brief.brand.name,
    colour: brief.brand.colour,
    disclosure: brief.disclosure,
    ...(crop ? { crop } : {}),
  });
}
