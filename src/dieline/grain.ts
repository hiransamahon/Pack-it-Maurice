import type { Bounds } from './geometry'
import type { Dieline, Face, Pt } from './types'

/**
 * Which way the fibres (carton) or the waves (corrugated board) run.
 * 'auto' follows the one rule everybody agrees on: the flutes of corrugated board stand upright. For thin carton,
 * printers differ, so nothing is marked until she picks what hers asks for.
 */
export type GrainChoice = 'auto' | 'up' | 'around' | 'free'
/** A direction on the flat sheet: along the page or down it. */
export type Axis = 'x' | 'y'

/** What gets marked on the dieline, and what the sheet layout must keep to. */
export interface Grain {
  axis: Axis
  /** 'Flutes' for corrugated board, 'Grain' for carton. */
  word: 'Flutes' | 'Grain'
}

type V3 = [number, number, number]
type M3 = [V3, V3, V3]
const times = (a: M3, b: M3): M3 => a.map((row) => [0, 1, 2].map((j) => row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j])) as M3
/** Turns about an axis of length 1. */
function spin([x, y, z]: V3, degrees: number): M3 {
  const a = (degrees * Math.PI) / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  const t = 1 - c
  return [
    [t * x * x + c, t * x * y - s * z, t * x * z + s * y],
    [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
    [t * x * z - s * y, t * y * z + s * x, t * z * z + c],
  ]
}
const FACING: Record<Face, M3> = {
  front: spin([1, 0, 0], 0),
  back: spin([0, 1, 0], 180),
  left: spin([0, 1, 0], -90),
  right: spin([0, 1, 0], 90),
  up: spin([1, 0, 0], -90),
  down: spin([1, 0, 0], 90),
}

const area = (p: Pt[]) => Math.abs(p.reduce((s, q, i) => s + q[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * q[1], 0)) / 2
const middle = (p: Pt[]): Pt => [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length]

/** Corrugated board starts at about 1 mm; carton is thinner. */
export const isCorrugated = (dieline: Dieline, paper: string) => paper === 'flute' || dieline.thickness >= 1

/** Labels and pouches aren't made of board, so only boxes, bags and pillow boxes have a direction to choose. */
export const hasGrain = (dieline: Dieline) => dieline.mode === 'fold' || dieline.soft?.style === 'pillow'

/**
 * Finds the direction on the flat sheet that runs from top to bottom in the finished box, by folding it up.
 * Where walls hang off a base on all sides, one direction can't suit them all: `share` is the part of the standing
 * walls it does suit. Null when nothing stands up.
 */
export function upright(dieline: Dieline): { axis: Axis; share: number } | null {
  if (dieline.mode !== 'fold') return null
  const byId = new Map(dieline.panels.map((p) => [p.id, p]))
  const roots = dieline.panels.filter((p) => !p.parent)
  const faces = new Map((dieline.pieces ?? roots.slice(0, 1).map((r) => ({ root: r.id, face: 'front' as Face }))).map((p) => [p.root, p.face]))
  const turns = new Map<string, M3 | null>()
  const turnOf = (id: string): M3 | null => {
    const known = turns.get(id)
    if (known !== undefined) return known
    const p = byId.get(id)!
    let m: M3 | null = null
    if (!p.parent) m = faces.has(id) ? FACING[faces.get(id)!] : null
    else {
      const parent = turnOf(p.parent)
      if (parent && p.hinge) {
        // The same sums as the 3D model: y points up there, and a positive fold goes away from the printed side.
        const [a, b] = p.hinge
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
        const axis: V3 = [(b[0] - a[0]) / len, -(b[1] - a[1]) / len, 0]
        const c = middle(p.poly)
        const side = axis[0] * -(c[1] - a[1]) - axis[1] * (c[0] - a[0])
        m = times(parent, spin(axis, -Math.sign(side || 1) * (p.fold ?? 90)))
      }
    }
    turns.set(id, m)
    return m
  }

  const along = { x: 0, y: 0 }
  for (const p of dieline.panels) {
    if (p.kind === 'glue' || p.kind === 'dust' || p.kind === 'tuck') continue
    const m = turnOf(p.id)
    // The bottom rows of the turn say where "up" points as seen from the panel itself: x, y, and out of the board.
    if (!m || Math.abs(m[1][2]) > 0.5) continue
    along.x += area(p.poly) * m[1][0] ** 2
    along.y += area(p.poly) * m[1][1] ** 2
  }
  const total = along.x + along.y
  if (total < 1) return null
  const axis: Axis = along.x > along.y * 1.02 ? 'x' : 'y'
  return { axis, share: along[axis] / total }
}

/** Puts her choice and the shape together. Null means that no direction is marked. */
export function grainOf(dieline: Dieline, choice: GrainChoice, paper: string): Grain | null {
  if (!hasGrain(dieline) || choice === 'free') return null
  const corrugated = isCorrugated(dieline, paper)
  if (choice === 'auto' && !corrugated) return null
  const up = upright(dieline)?.axis ?? 'y'
  return { axis: choice === 'around' ? (up === 'x' ? 'y' : 'x') : up, word: corrugated ? 'Flutes' : 'Grain' }
}

/** A double arrow with a caption in a rectangle's margin: at the left for a direction down the page, else at the bottom or top. */
export function grainArrow(box: Bounds, axis: Axis, inset: number, top = false): { lines: Pt[][]; at: Pt; turn: number; size: number } {
  const down = axis === 'y'
  const from = down ? box.minY : box.minX
  const to = down ? box.maxY : box.maxX
  const mid = (from + to) / 2
  // Long enough to notice on a big sheet, but never crowding a small one.
  const half = Math.min(Math.max(42, (to - from) * 0.25), (to - from) * 0.5) / 2
  const h = Math.min(3.2, half * 0.12)
  const size = to - from > 180 ? 4 : 2.8
  const side = down ? box.minX + inset : top ? box.minY + inset : box.maxY - inset
  const p = (along: number, off: number): Pt => (down ? [side + off, mid + along] : [mid + along, side + off])
  return {
    lines: [
      [p(-half, 0), p(half, 0)],
      [p(-half + h, -h * 0.6), p(-half, 0), p(-half + h, h * 0.6)],
      [p(half - h, -h * 0.6), p(half, 0), p(half - h, h * 0.6)],
    ],
    at: down ? [side + 2.2 + size * 0.75, mid] : [mid, side - 2.4],
    turn: down ? -90 : 0,
    size,
  }
}

export const caption = (g: Grain) => (g.word === 'Flutes' ? 'Flute direction' : 'Grain direction')
