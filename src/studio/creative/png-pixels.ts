interface PngPixels {
  width: number;
  height: number;
  depth: number;
  colourType: number;
  channels: number;
  interlaced: boolean;
  palette: Uint8Array | undefined;
  transparency: Uint8Array | undefined;
}

type Pass = { x: number; y: number; dx: number; dy: number };
const singlePass: Pass[] = [{ x: 0, y: 0, dx: 1, dy: 1 }];
const adam7: Pass[] = [
  { x: 0, y: 0, dx: 8, dy: 8 },
  { x: 4, y: 0, dx: 8, dy: 8 },
  { x: 0, y: 4, dx: 4, dy: 8 },
  { x: 2, y: 0, dx: 4, dy: 4 },
  { x: 0, y: 2, dx: 2, dy: 4 },
  { x: 1, y: 0, dx: 2, dy: 2 },
  { x: 0, y: 1, dx: 1, dy: 2 },
];

export function pngPasses(png: PngPixels) {
  return (png.interlaced ? adam7 : singlePass).map((pass) => {
    const columns = Math.ceil((png.width - pass.x) / pass.dx);
    const rows = Math.ceil((png.height - pass.y) / pass.dy);
    return { ...pass, columns, rows, rowBytes: Math.ceil(columns * png.channels * png.depth / 8) };
  }).filter((pass) => pass.columns > 0 && pass.rows > 0);
}

function paeth(left: number, up: number, diagonal: number): number {
  const a = Math.abs(up - diagonal);
  const b = Math.abs(left - diagonal);
  const c = Math.abs(left + up - 2 * diagonal);
  return a <= b && a <= c ? left : b <= c ? up : diagonal;
}

function unfilter(row: Uint8Array, previous: Uint8Array, step: number, filter: number): void {
  if (filter === 0) return;
  if (filter > 4) throw new Error('Invalid PNG scanline filter.');
  for (let i = 0; i < row.length; i++) {
    const left = i < step ? 0 : row[i - step];
    const up = previous[i];
    const diagonal = i < step ? 0 : previous[i - step];
    switch (filter) {
      case 1: row[i] += left; break;
      case 2: row[i] += up; break;
      case 3: row[i] += (left + up) >> 1; break;
      case 4: row[i] += paeth(left, up, diagonal); break;
    }
  }
}

function sample(row: Uint8Array, position: number, depth: number): number {
  if (depth === 8) return row[position];
  if (depth === 16) return row[position * 2] * 256 + row[position * 2 + 1];
  const bit = position * depth;
  return (row[bit >> 3] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
}

/** Unfilter in place and expand packed samples and transparency into RGBA bytes in source order. */
export function unpackPng(png: PngPixels, raw: Uint8Array): Uint8Array {
  const { width, height, depth, channels, colourType, palette, transparency } = png;
  const rgba = new Uint8Array(width * height * 4);
  const step = Math.ceil(channels * depth / 8);
  const maxSample = (1 << depth) - 1;
  const scale = 255 / maxSample;
  const key = (offset: number) => transparency ? transparency[offset] * 256 + transparency[offset + 1] : -1;
  const redKey = key(0);
  const greenKey = colourType === 2 ? key(2) : -1;
  const blueKey = colourType === 2 ? key(4) : -1;
  let offset = 0;

  for (const pass of pngPasses(png)) {
    let previous: Uint8Array = new Uint8Array(pass.rowBytes);
    for (let y = 0; y < pass.rows; y++) {
      const filter = raw[offset++];
      const row = raw.subarray(offset, offset + pass.rowBytes);
      unfilter(row, previous, step, filter);
      offset += pass.rowBytes;
      previous = row;
      let dest = ((pass.y + y * pass.dy) * width + pass.x) * 4;

      if (colourType === 6 && depth === 8 && pass.dx === 1) {
        rgba.set(row, dest);
        continue;
      }
      for (let x = 0; x < pass.columns; x++, dest += pass.dx * 4) {
        const index = x * channels;
        const first = sample(row, index, depth);
        if (colourType === 3) {
          if (!palette || first * 3 >= palette.length) throw new Error('PNG palette index is missing.');
          rgba[dest] = palette[first * 3];
          rgba[dest + 1] = palette[first * 3 + 1];
          rgba[dest + 2] = palette[first * 3 + 2];
          rgba[dest + 3] = transparency?.[first] ?? 255;
          continue;
        }
        const grey = colourType === 0 || colourType === 4;
        const green = grey ? first : sample(row, index + 1, depth);
        const blue = grey ? first : sample(row, index + 2, depth);
        const transparent = first === redKey && (grey || green === greenKey && blue === blueKey);
        const alpha = colourType === 4 || colourType === 6
          ? sample(row, index + channels - 1, depth)
          : transparent ? 0 : maxSample;
        rgba[dest] = Math.round(first * scale);
        rgba[dest + 1] = Math.round(green * scale);
        rgba[dest + 2] = Math.round(blue * scale);
        rgba[dest + 3] = Math.round(alpha * scale);
      }
    }
  }
  return rgba;
}
