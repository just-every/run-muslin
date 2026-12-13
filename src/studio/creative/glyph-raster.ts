import type { PathCommand } from 'opentype.js';
import type { Raster, RGB } from './raster.ts';

type Point = { x: number; y: number };
type Edge = { a: Point; b: Point };

function flatten(commands: PathCommand[]): Edge[] {
  const edges: Edge[] = [];
  let current: Point = { x: 0, y: 0 };
  let start = current;

  function lineTo(point: Point) {
    if (current.y !== point.y) edges.push({ a: current, b: point });
    current = point;
  }

  for (const command of commands) {
    switch (command.type) {
      case 'M':
        current = start = command;
        break;
      case 'L':
        lineTo(command);
        break;
      case 'Z':
        lineTo(start);
        break;
      case 'Q':
      case 'C': {
        const from = current;
        const cubic = command.type === 'C';
        const controls = Math.hypot(command.x1 - from.x, command.y1 - from.y) + (cubic
          ? Math.hypot(command.x2 - command.x1, command.y2 - command.y1)
            + Math.hypot(command.x - command.x2, command.y - command.y2)
          : Math.hypot(command.x - command.x1, command.y - command.y1));
        const steps = Math.max(3, Math.ceil(Math.sqrt(controls * 2)));
        for (let i = 1; i < steps; i++) {
          const t = i / steps;
          const s = 1 - t;
          const fromWeight = cubic ? s ** 3 : s ** 2;
          const firstWeight = cubic ? 3 * s * s * t : 2 * s * t;
          const toWeight = cubic ? t ** 3 : t ** 2;
          const secondWeight = 3 * s * t * t;
          lineTo({
            x: fromWeight * from.x + firstWeight * command.x1 + toWeight * command.x
              + (cubic ? secondWeight * command.x2 : 0),
            y: fromWeight * from.y + firstWeight * command.y1 + toWeight * command.y
              + (cubic ? secondWeight * command.y2 : 0),
          });
        }
        lineTo(command);
        break;
      }
    }
  }
  return edges;
}

/** Fill outline paths with nonzero winding, including the counters inside letters. */
export function drawGlyphs(raster: Raster, commands: PathCommand[], x: number, y: number, ink: RGB): void {
  const edges = flatten(commands);
  if (!edges.length) return;

  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const { a, b } of edges) {
    left = Math.min(left, a.x + x, b.x + x);
    right = Math.max(right, a.x + x, b.x + x);
    top = Math.min(top, a.y + y, b.y + y);
    bottom = Math.max(bottom, a.y + y, b.y + y);
  }
  const first = Math.floor(left);
  const coverage = new Float32Array(Math.ceil(right) - first);
  const samples = 4;

  for (let row = Math.floor(top); row < Math.ceil(bottom); row++) {
    coverage.fill(0);
    for (let sub = 0; sub < samples; sub++) {
      const at = row - y + (sub + 0.5) / samples;
      const crossing: { x: number; winding: number }[] = [];
      for (const { a, b } of edges) {
        if (at < Math.min(a.y, b.y) || at >= Math.max(a.y, b.y)) continue;
        crossing.push({ x: x + a.x + (at - a.y) * (b.x - a.x) / (b.y - a.y), winding: a.y < b.y ? 1 : -1 });
      }
      crossing.sort((a, b) => a.x - b.x);
      let winding = 0;
      let previous = first;
      for (const edge of crossing) {
        if (winding !== 0) {
          for (let col = Math.floor(previous); col < edge.x; col++) {
            coverage[col - first] += (Math.min(col + 1, edge.x) - Math.max(col, previous)) / samples;
          }
        }
        winding += edge.winding;
        previous = edge.x;
      }
    }
    for (let col = 0; col < coverage.length; col++) {
      if (coverage[col] > 0) raster.blend(first + col, row, ink, Math.min(1, coverage[col]));
    }
  }
}
