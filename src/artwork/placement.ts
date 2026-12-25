import type { Bounds } from '../dieline/geometry'
import type { Pt } from '../dieline/types'

/**
 * Where the artwork lies on the dieline, in mm. `x` and `y` are how far its middle is from the middle of the
 * artboard. `angle` is in degrees, clockwise. No placement at all means it covers the artboard exactly.
 */
export interface Placement {
  x: number
  y: number
  w: number
  h: number
  angle: number
}

export const boardSize = (doc: Bounds) => ({ w: doc.maxX - doc.minX, h: doc.maxY - doc.minY })

export const onBoard = (p: Placement | null, doc: Bounds): Placement => p ?? { x: 0, y: 0, ...boardSize(doc), angle: 0 }

/** True when a file has the artboard's proportions, so it was most likely exported from the template. */
export const matchesBoard = (art: { width: number; height: number }, doc: Bounds) => {
  const { w, h } = boardSize(doc)
  return Math.abs(art.width / art.height / (w / h) - 1) <= 0.02
}

/** As large as needed to cover the whole flat shape, keeping its proportions. */
export function fillShape(art: { width: number; height: number }, area: { width: number; height: number }, angle = 0): Placement {
  const [need, cross] = turnedSize(area.width, area.height, angle)
  const s = Math.max(need / art.width, cross / art.height)
  return { x: 0, y: 0, w: art.width * s, h: art.height * s, angle }
}

/** As large as possible while staying inside the flat shape. */
export function fitShape(art: { width: number; height: number }, area: { width: number; height: number }, angle = 0): Placement {
  const [bw, bh] = turnedSize(art.width, art.height, angle)
  const s = Math.min(area.width / bw, area.height / bh)
  return { x: 0, y: 0, w: art.width * s, h: art.height * s, angle }
}

/** Width and height of the box around a rectangle that has been turned. */
function turnedSize(w: number, h: number, angle: number): [number, number] {
  const a = (angle * Math.PI) / 180
  const c = Math.abs(Math.cos(a))
  const s = Math.abs(Math.sin(a))
  return [w * c + h * s, w * s + h * c]
}

export const rotate = ([x, y]: Pt, degrees: number): Pt => {
  const a = (degrees * Math.PI) / 180
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]
}

/** Brings an angle into -180…180. */
export const tidyAngle = (a: number) => {
  const t = ((((a + 180) % 360) + 360) % 360) - 180
  return Math.round((t === -180 ? 180 : t) * 10) / 10
}

/** Turns a spot on the artwork (0 to 1 across and down) into dieline coordinates. */
export function spotOnSheet(p: Placement, doc: Bounds, u: number, v: number): Pt {
  const [dx, dy] = rotate([(u - 0.5) * p.w, (v - 0.5) * p.h], p.angle)
  return [(doc.minX + doc.maxX) / 2 + p.x + dx, (doc.minY + doc.maxY) / 2 + p.y + dy]
}

/** The artboard as it will be printed: the artwork in its place, on bare board (or see-through). */
export function composeArtwork(art: CanvasImageSource, placement: Placement | null, doc: Bounds, background: string | null, longSide: number): HTMLCanvasElement {
  const { w: W, h: H } = boardSize(doc)
  const p = onBoard(placement, doc)
  const s = longSide / Math.max(W, H)
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(W * s))
  c.height = Math.max(1, Math.round(H * s))
  const ctx = c.getContext('2d')!
  if (background) {
    ctx.fillStyle = background
    ctx.fillRect(0, 0, c.width, c.height)
  }
  ctx.imageSmoothingQuality = 'high'
  ctx.scale(c.width / W, c.height / H)
  ctx.translate(W / 2 + p.x, H / 2 + p.y)
  ctx.rotate((p.angle * Math.PI) / 180)
  ctx.drawImage(art, -p.w / 2, -p.h / 2, p.w, p.h)
  return c
}

/** How large to draw a placed artwork so that no detail is lost, within what the device can handle. */
export function sharpSide(art: { width: number }, placement: Placement | null, doc: Bounds, limit = 4096) {
  const { w, h } = boardSize(doc)
  const perMm = art.width / onBoard(placement, doc).w
  return Math.min(limit, Math.max(1024, Math.ceil(perMm * Math.max(w, h))))
}
