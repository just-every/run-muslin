import type { Box } from './layout.ts';

export type RGB = readonly [number, number, number];

export class Raster {
  readonly width: number;
  readonly height: number;
  readonly rgb: Uint8Array;

  constructor(width: number, height: number, background: RGB) {
    this.width = width;
    this.height = height;
    this.rgb = new Uint8Array(width * height * 3);
    this.fill({ x: 0, y: 0, width, height }, background);
  }

  fill(box: Box, [red, green, blue]: RGB): void {
    const stride = this.width * 3;
    const start = box.y * stride + box.x * 3;
    const end = start + box.width * 3;
    for (let at = start; at < end; at += 3) {
      this.rgb[at] = red;
      this.rgb[at + 1] = green;
      this.rgb[at + 2] = blue;
    }
    for (let y = 1; y < box.height; y++) this.rgb.copyWithin(start + y * stride, start, end);
  }

  blend(x: number, y: number, [red, green, blue]: RGB, opacity: number): void {
    const at = (y * this.width + x) * 3;
    const rest = 1 - opacity;
    this.rgb[at] = Math.round(red * opacity + this.rgb[at] * rest);
    this.rgb[at + 1] = Math.round(green * opacity + this.rgb[at + 1] * rest);
    this.rgb[at + 2] = Math.round(blue * opacity + this.rgb[at + 2] * rest);
  }

  rounded(box: Box, radius: number, colour: RGB): void {
    this.fill({ ...box, x: box.x + radius, width: box.width - 2 * radius }, colour);
    this.fill({ ...box, y: box.y + radius, height: box.height - 2 * radius }, colour);
    for (let y = 0; y < radius; y++) {
      for (let x = 0; x < radius; x++) {
        const distance = Math.hypot(radius - x - 0.5, radius - y - 0.5);
        const opacity = Math.max(0, Math.min(1, radius + 0.5 - distance));
        this.blend(box.x + x, box.y + y, colour, opacity);
        this.blend(box.x + box.width - 1 - x, box.y + y, colour, opacity);
        this.blend(box.x + x, box.y + box.height - 1 - y, colour, opacity);
        this.blend(box.x + box.width - 1 - x, box.y + box.height - 1 - y, colour, opacity);
      }
    }
  }
}
