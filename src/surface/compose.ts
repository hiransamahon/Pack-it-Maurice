import type { LoadedArtwork } from '../artwork/load'
import { composeArtwork, onBoard, sharpSide, type Placement } from '../artwork/placement'
import type { Bounds, DielineGeometry } from '../dieline/geometry'
import type { Pt } from '../dieline/types'
import type { Look } from '../store'
import { BOARD, placeholderCanvas } from '../three/textures'

const canvas = (w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] => {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  return [c, c.getContext('2d', { willReadFrequently: true })!]
}
const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16)
  return [n >> 16, (n >> 8) & 255, n & 255]
}
/** How different two colours look, roughly 0–100. */
const distance = (r: number, g: number, b: number, [R, G, B]: [number, number, number]) => {
  const m = (r + R) / 2
  return Math.sqrt((2 + m / 256) * (r - R) ** 2 + 4 * (g - G) ** 2 + (2 + (255 - m) / 256) * (b - B) ** 2) / 7.65
}
/** True for two colours that are hard to tell apart. */
export const alike = (a: string, b: string) => distance(...rgb(a), rgb(b)) < 5

/** The bare print, before foil and stickers. It may be the artwork's own canvas, so it must not be drawn on. */
export function printed({ geom, look, artwork, placement, side }: { geom: DielineGeometry; look: Look; artwork: LoadedArtwork | null; placement: Placement | null; /** Longest side in pixels. */ side: number }): HTMLCanvasElement {
  if (!artwork) return placeholderCanvas(geom, look)
  if (!placement && artwork.opaque && Math.max(artwork.width, artwork.height) <= side) return artwork.canvas
  // Wherever the artwork doesn't reach or is see-through, the board shows.
  const board = (look === 'kraft' ? BOARD.kraft : BOARD.white).outside
  return composeArtwork(artwork.canvas, placement, geom.doc, board, sharpSide(artwork, placement, geom.doc, side))
}

/** The colour of the artwork at a spot of the sheet (mm from the middle of the artboard), or null beside it. */
export function colourAt(artwork: LoadedArtwork, placement: Placement | null, doc: Bounds, at: Pt): string | null {
  const p = onBoard(placement, doc)
  const a = (-p.angle * Math.PI) / 180
  const [dx, dy] = [at[0] - p.x, at[1] - p.y]
  const u = (dx * Math.cos(a) - dy * Math.sin(a)) / p.w + 0.5
  const v = (dx * Math.sin(a) + dy * Math.cos(a)) / p.h + 0.5
  if (u < 0 || v < 0 || u > 1 || v > 1) return null
  const [, x] = canvas(3, 3)
  x.drawImage(artwork.canvas, Math.floor(u * artwork.width) - 1, Math.floor(v * artwork.height) - 1, 3, 3, 0, 0, 3, 3)
  const d = x.getImageData(1, 1, 1, 1).data
  return d[3] < 128 ? null : `#${[d[0], d[1], d[2]].map((q) => q.toString(16).padStart(2, '0')).join('')}`
}

/** The colours that stand out in the artwork, most used first. */
export function palette(artwork: LoadedArtwork, count = 8): string[] {
  const s = Math.min(1, 220 / Math.max(artwork.width, artwork.height))
  // Without smoothing, so that no in-between colours appear.
  const [c, x] = canvas(artwork.width * s, artwork.height * s)
  x.imageSmoothingEnabled = false
  x.drawImage(artwork.canvas, 0, 0, c.width, c.height)
  const d = x.getImageData(0, 0, c.width, c.height).data
  const bins = new Map<number, [number, number, number, number]>()
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 200) continue
    const key = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4)
    const b = bins.get(key) ?? [0, 0, 0, 0]
    b[0] += d[i]
    b[1] += d[i + 1]
    b[2] += d[i + 2]
    b[3]++
    bins.set(key, b)
  }
  const list = [...bins.values()].sort((a, b) => b[3] - a[3]).map(([r, g, b, n]): [number, number, number] => [r / n, g / n, b / n])
  const out: [number, number, number][] = []
  for (const q of list.slice(0, 400)) if (out.length < count && out.every((o) => distance(...q, o) > 13)) out.push(q)
  return out.map((q) => `#${q.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`)
}
