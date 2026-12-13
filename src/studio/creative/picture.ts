import type { Box } from './layout.ts';
import type { Raster } from './raster.ts';
import type { SourceImage } from './source-format.ts';
import { CardError, type Crop } from './types.ts';

function upright(image: SourceImage) {
  const { width, height, orientation } = image;
  const end = width * height - 1;
  const strides = [
    [0, 1, width],
    [width - 1, -1, width],
    [end, -1, -width],
    [end - width + 1, 1, -width],
    [0, width, 1],
    [end - width + 1, -width, 1],
    [end, -width, -1],
    [width - 1, width, -1],
  ];
  const [first, xStep, yStep] = strides[orientation - 1];
  return { first, xStep, yStep, width: orientation > 4 ? height : width, height: orientation > 4 ? width : height };
}

function snap(value: number): number {
  const integer = Math.round(value);
  return Math.abs(value - integer) < 1e-8 ? integer : value;
}

function selection(start: number, length: number, size: number): [start: number, length: number] {
  const first = Math.min(size - 1, Math.floor(snap(start * size)));
  const end = Math.max(first + 1, Math.min(size, Math.ceil(snap((start + length) * size))));
  return [first, end - first];
}

interface Sample {
  offset: number;
  weight: number;
}

function sampleAxis(start: number, length: number, output: number, step: number): Sample[][] {
  const scale = length / output;
  return Array.from({ length: output }, (_, i) => {
    if (scale <= 1) {
      const center = Math.min(length - 1, Math.max(0, (i + 0.5) * scale - 0.5));
      const left = Math.floor(center);
      const weight = center - left;
      const first = { offset: (start + left) * step, weight: 1 - weight };
      return weight ? [first, { offset: (start + left + 1) * step, weight }] : [first];
    }

    // Integrate the source pixel area when reducing a screenshot.
    const first = i * scale;
    const end = Math.min(length, (i + 1) * scale);
    const result: Sample[] = [];
    for (let pixel = Math.floor(first); pixel < end; pixel++) {
      const overlap = Math.min(pixel + 1, end) - Math.max(pixel, first);
      result.push({ offset: (start + pixel) * step, weight: overlap / (end - first) });
    }
    return result;
  });
}

export function drawPicture(raster: Raster, image: SourceImage, frame: Box, crop: Crop): void {
  const view = upright(image);
  const [left, width] = selection(crop.x, crop.width, view.width);
  const [top, height] = selection(crop.y, crop.height, view.height);
  const scale = Math.min(frame.width / width, frame.height / height);
  const outWidth = Math.max(1, Math.round(width * scale));
  const outHeight = Math.max(1, Math.round(height * scale));
  const x = frame.x + Math.floor((frame.width - outWidth) / 2);
  const y = frame.y + Math.floor((frame.height - outHeight) / 2);
  const columns = sampleAxis(left, width, outWidth, view.xStep);
  const rows = sampleAxis(top, height, outHeight, view.yStep);
  const { data } = image;
  const { rgb } = raster;
  let visible = false;

  for (let dy = 0; dy < outHeight; dy++) {
    let dest = ((y + dy) * raster.width + x) * 3;
    for (let dx = 0; dx < outWidth; dx++, dest += 3) {
      let alpha = 0;
      let red = 0;
      let green = 0;
      let blue = 0;
      for (const row of rows[dy]) {
        for (const column of columns[dx]) {
          const offset = (view.first + row.offset + column.offset) * 4;
          const weight = row.weight * column.weight * data[offset + 3] / 255;
          alpha += weight;
          red += data[offset] * weight;
          green += data[offset + 1] * weight;
          blue += data[offset + 2] * weight;
        }
      }
      const matte = 1 - alpha;
      rgb[dest] = Math.round(red + rgb[dest] * matte);
      rgb[dest + 1] = Math.round(green + rgb[dest + 1] * matte);
      rgb[dest + 2] = Math.round(blue + rgb[dest + 2] * matte);
      visible ||= alpha > 0;
    }
  }

  if (!visible) throw new CardError('empty_crop', 'crop', 'The selected part of the source is fully transparent.');
}
