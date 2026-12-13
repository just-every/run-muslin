import type { Fit, Rect, Size, Framing } from '../../src/studio/media/types.ts'
import { requireValue } from '../../src/studio/media/validate.ts'

export const whole = ({ width, height }: Size): Rect => ({ x: 0, y: 0, width, height })

export function contains(outer: Rect, inner: Rect): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width
    && inner.y + inner.height <= outer.y + outer.height
}

export function pixels(box: Rect, canvas: Size): Rect {
  const x = Math.round(box.x * canvas.width)
  const y = Math.round(box.y * canvas.height)
  return { x, y, width: Math.round((box.x + box.width) * canvas.width) - x,
    height: Math.round((box.y + box.height) * canvas.height) - y }
}

function centered(outer: Rect, width: number, height: number): Rect {
  return { x: outer.x + Math.floor((outer.width - width) / 2), y: outer.y + Math.floor((outer.height - height) / 2),
    width: Math.max(1, width), height: Math.max(1, height) }
}

export type Geometry = { crop: Rect; target: Rect }

export function geometry(size: Size, target: Rect, framing: Framing, label: string, fallback: Fit): Geometry {
  const requested = framing.crop ?? whole(size)
  requireValue(contains(whole(size), requested), `${label} crop exceeds the original frame`)
  requireValue(target.width > 0 && target.height > 0, `${label} is too small for the output size`)
  const zoom = framing.zoom ?? 1
  const view = centered(requested, Math.max(1, Math.floor(requested.width / zoom)),
    Math.max(1, Math.floor(requested.height / zoom)))
  if ((framing.fit ?? fallback) === 'contain') {
    const scale = Math.min(target.width / view.width, target.height / view.height)
    return { crop: view, target: centered(target, Math.round(view.width * scale), Math.round(view.height * scale)) }
  }
  const aspect = target.width / target.height
  return { crop: centered(view, Math.min(view.width, Math.round(view.height * aspect)),
    Math.min(view.height, Math.round(view.width / aspect))), target }
}

export function project(box: Rect, { crop, target }: Geometry): Rect {
  const sx = target.width / crop.width
  const sy = target.height / crop.height
  const left = target.x + (box.x - crop.x) * sx
  const top = target.y + (box.y - crop.y) * sy
  return {
    x: Math.floor(left), y: Math.floor(top),
    width: Math.ceil(left + box.width * sx) - Math.floor(left),
    height: Math.ceil(top + box.height * sy) - Math.floor(top),
  }
}
