import ClipperLib from 'clipper-lib'
import { boundsOf } from '../dieline/geometry'
import type { Pt } from '../dieline/types'

/** Where one copy goes: the middle of its box ends up at x, y, turned by `angle` degrees clockwise. */
export interface Copy {
  x: number
  y: number
  angle: 0 | 90 | 180 | 270
}

type Path = { X: number; Y: number }[]
const SCALE = 100
const toClip = (p: Pt[]): Path => p.map(([x, y]) => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) }))
const fromClip = (p: Path): Pt[] => p.map((q) => [q.X / SCALE, q.Y / SCALE])

export const turn = ([x, y]: Pt, angle: number): Pt => (angle === 90 ? [-y, x] : angle === 180 ? [-x, -y] : angle === 270 ? [y, -x] : [x, y])

const offset = (paths: Path[], by: number): Path[] => {
  const co = new ClipperLib.ClipperOffset(2, 0.25 * SCALE)
  co.AddPaths(paths, ClipperLib.JoinType.jtMiter, ClipperLib.EndType.etClosedPolygon)
  const out = new ClipperLib.Paths()
  co.Execute(out, by * SCALE)
  return out as Path[]
}

/**
 * Outline of one copy with half the gap round it, centred on 0,0. Notches too small for another copy to use are
 * filled in, and fine detail is left out: that hardly changes how copies fit but makes the sums many times faster.
 */
function prepare(shape: Pt[][], gap: number): Pt[][] {
  const b = boundsOf(shape)
  const c: Pt = [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2]
  const exact = shape.map((p) => toClip(p.map(([x, y]): Pt => [x - c[0], y - c[1]])))
  const filled = offset(offset(exact, 3), -3)
  for (const slack of [0.15, 0.3, 0.6, 1, 1.6]) {
    // Growing by the slack makes up for what simplifying shaves off, so copies never touch.
    const out = offset(filled, gap / 2 + slack).map((p) => simplify(fromClip(p), slack)).filter((p) => p.length > 2)
    if (slack === 1.6 || out.reduce((n, p) => n + p.length, 0) <= 34) return out
  }
  return []
}

/** Drops points that lie within `slack` mm of a straight line between their neighbours. */
function simplify(p: Pt[], slack: number): Pt[] {
  const keep = (a: number, b: number): number[] => {
    let far = -1
    let most = slack
    const [ax, ay] = p[a]
    const [bx, by] = p[b % p.length]
    const l = Math.hypot(bx - ax, by - ay)
    for (let i = a + 1; i < b; i++) {
      const d = l < 1e-9 ? Math.hypot(p[i][0] - ax, p[i][1] - ay) : Math.abs((p[i][0] - ax) * (by - ay) - (p[i][1] - ay) * (bx - ax)) / l
      if (d > most) {
        most = d
        far = i
      }
    }
    return far < 0 ? [a] : [...keep(a, far), ...keep(far, b)]
  }
  if (p.length < 4) return p
  const half = Math.floor(p.length / 2)
  return [...keep(0, half), ...keep(half, p.length)].map((i) => p[i])
}

/** All the ways b can be moved so that it overlaps a, as outlines. Outside of them the two are clear of each other. */
function forbidden(a: Pt[][], b: Pt[][]): Pt[][] {
  const c = new ClipperLib.Clipper()
  for (const pa of a)
    for (const pb of b) {
      const sum = ClipperLib.Clipper.MinkowskiSum(toClip(pb.map(([x, y]): Pt => [-x, -y])), toClip(pa), true) as Path[]
      c.AddPaths(sum.filter((p) => ClipperLib.Clipper.Orientation(p)), ClipperLib.PolyType.ptSubject, true)
    }
  const out = new ClipperLib.Paths()
  c.Execute(ClipperLib.ClipType.ctUnion, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero)
  return (out as Path[]).filter((p) => ClipperLib.Clipper.Orientation(p)).map(fromClip)
}

/** The furthest point of the outlines along one axis, on a line across it. `axis` 0 looks to the right, 1 looks down. */
function furthest(rings: Pt[][], axis: 0 | 1, line: number): number {
  const other = axis === 0 ? 1 : 0
  let best = -Infinity
  for (const ring of rings)
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      const lo = Math.min(a[other], b[other])
      const hi = Math.max(a[other], b[other])
      if (line < lo || line > hi) continue
      best = Math.max(best, hi - lo < 1e-9 ? Math.max(a[axis], b[axis]) : a[axis] + ((b[axis] - a[axis]) * (line - a[other])) / (b[other] - a[other]))
    }
  return best
}

/** A repeating pattern: rows of units (one copy, or two that interlock), each row shifted against the last. */
interface Pattern {
  unit: { at: Pt; flipped: boolean }[]
  dx: number
  dy: number
  shift: number
}

function patterns(shape: Pt[][]): Pattern[] {
  const flippedShape = shape.map((p) => p.map((q) => turn(q, 180)))
  const same = forbidden(shape, shape)
  const mixed = forbidden(shape, flippedShape)
  const mixedBack = forbidden(flippedShape, shape)
  const between = (a: boolean, b: boolean) => (a === b ? same : a ? mixedBack : mixed)
  const own = furthest(same, 0, 0)
  const b = boundsOf(shape)
  const H = b.maxY - b.minY

  const units: { unit: Pattern['unit']; dx: number }[] = [{ unit: [{ at: [0, 0], flipped: false }], dx: own }]
  const pairs: typeof units = []
  for (let i = 0; i <= 28; i++) {
    const oy = ((i / 28) * 2 - 1) * H * 0.98
    const ox = furthest(mixed, 0, oy)
    if (!Number.isFinite(ox)) continue
    const next = furthest(mixedBack, 0, -oy)
    pairs.push({ unit: [{ at: [0, 0], flipped: false }, { at: [ox, oy], flipped: true }], dx: Math.max(own, Number.isFinite(next) ? ox + next : 0) })
  }
  // Only the tightest pairs are worth following up.
  units.push(...pairs.sort((p, q) => p.dx - q.dx).slice(0, 7), { unit: pairs.find((p) => Math.abs(p.unit[1].at[1]) < H * 0.04)?.unit ?? units[0].unit, dx: pairs.find((p) => Math.abs(p.unit[1].at[1]) < H * 0.04)?.dx ?? own })

  const out: Pattern[] = []
  for (const { unit, dx } of units)
    for (let k = 0; k < 16; k++) {
      const shift = (k / 16) * dx
      let dy = 0
      for (const p of unit)
        for (const q of unit) {
          const rings = between(p.flipped, q.flipped)
          const reach = Math.ceil((2 * Math.max(b.maxX - b.minX, dx)) / dx) + 1
          for (let n = -reach; n <= reach; n++) {
            const top = furthest(rings, 1, shift + n * dx + q.at[0] - p.at[0])
            if (Number.isFinite(top)) dy = Math.max(dy, top - q.at[1] + p.at[1])
          }
        }
      if (dy > 0) out.push({ unit, dx, dy, shift })
    }
  out.sort((p, q) => q.unit.length / (q.dx * q.dy) - p.unit.length / (p.dx * p.dy))
  // A plain grid wastes more board, but now and then it suits a small sheet best.
  return [{ unit: units[0].unit, dx: b.maxX - b.minX, dy: H, shift: 0 }, ...out]
}

/** Lays a pattern over an area and keeps the copies that fit completely. */
function lay(p: Pattern, box: { w: number; h: number }, W: number, H: number): Copy[] {
  let best: Copy[] = []
  const tops = p.unit.map((u) => u.at[1] - box.h / 2)
  const bottoms = p.unit.map((u) => u.at[1] + box.h / 2)
  const tall = Math.max(...bottoms) - Math.min(...tops)
  // The first row starts at the top edge. A row can also be useful if only half of its pairs fit.
  const starts = [...new Set(tops.map((t) => -t))]
  for (const oy of starts)
    for (let k = 0; k < 14; k++) {
      const ox = box.w / 2 + (k / 14) * p.dx
      const now: Copy[] = []
      for (let row = -1; row * p.dy + oy < H + tall; row++) {
        const x0 = ((((ox + row * p.shift) % p.dx) + p.dx) % p.dx) - 2 * p.dx
        for (let n = 0; x0 + n * p.dx < W + box.w; n++)
          for (const u of p.unit) {
            const x = x0 + n * p.dx + u.at[0]
            const y = oy + row * p.dy + u.at[1]
            if (x - box.w / 2 < -1e-6 || y - box.h / 2 < -1e-6 || x + box.w / 2 > W + 1e-6 || y + box.h / 2 > H + 1e-6) continue
            now.push({ x, y, angle: u.flipped ? 180 : 0 })
          }
      }
      if (now.length > best.length) best = now
    }
  return best
}

const turned = (c: Copy, by: 90 | 270): Copy['angle'] => ((c.angle + by) % 360) as Copy['angle']

/** Prepared once per shape, then used for any number of sheet sizes. */
export interface Nester {
  /** `lie` keeps every copy upright (0) or on its side (90), for board with a grain. Left out, they may be mixed. */
  fit: (W: number, H: number, lie?: 0 | 90) => Copy[]
}

export function nester(shape: Pt[][], gap: number): Nester {
  const upright = prepare(shape, gap)
  const lying = upright.map((p) => p.map((q) => turn(q, 90)))
  const size = (s: Pt[][]) => {
    const b = boundsOf(s)
    return { w: b.maxX - b.minX, h: b.maxY - b.minY }
  }
  // Copies need the gap between them, but not towards the edge of the sheet.
  const real = size(shape)
  const kinds = [
    { box: real, list: patterns(upright), base: 0 as const },
    { box: { w: real.h, h: real.w }, list: patterns(lying), base: 90 as const },
  ]

  /** Tries the best patterns on an area, with rows running across and along it. */
  const plain = (W: number, H: number, tries: number, lie?: 0 | 90): Copy[] => {
    let best: Copy[] = []
    for (const { box, list, base } of kinds)
      for (const along of [false, true]) {
        if (lie !== undefined && (base === 90) !== along !== (lie === 90)) continue
        const [w, h] = along ? [H, W] : [W, H]
        if (Math.min(box.w, box.h) > Math.min(w, h) || Math.max(box.w, box.h) > Math.max(w, h)) continue
        for (const p of list.slice(0, tries)) {
          // Can't beat what is already found, not even without any waste.
          if ((w * h * p.unit.length) / (p.dx * p.dy) + 2 * (w / p.dx + h / p.dy) + 2 < best.length) continue
          const got = lay(p, box, w, h).map((c): Copy => ({ ...c, angle: base ? turned(c, 90) : c.angle }))
          if (got.length > best.length) best = along ? got.map((c) => ({ x: W - c.y, y: c.x, angle: turned(c, 90) })) : got
        }
      }
    return best
  }

  const half = (c: Copy) => (c.angle % 180 ? { x: kinds[1].box.w / 2, y: kinds[1].box.h / 2 } : { x: kinds[0].box.w / 2, y: kinds[0].box.h / 2 })
  return {
    fit(W, H, lie) {
      let best = plain(W, H, 60, lie)
      // Two blocks in different directions can use a strip that one pattern leaves empty.
      const small = Math.min(kinds[0].box.w, kinds[0].box.h)
      for (const vertical of [true, false]) {
        const long = vertical ? W : H
        for (let k = 1; k < 12; k++) {
          const cut = (long * k) / 12
          if (cut < small || long - cut < small) continue
          const a = vertical ? plain(cut, H, 10, lie) : plain(W, cut, 10, lie)
          if (!a.length) continue
          const end = Math.max(...a.map((c) => (vertical ? c.x + half(c).x : c.y + half(c).y)))
          const rest = vertical ? plain(W - end, H, 10, lie) : plain(W, H - end, 10, lie)
          if (a.length + rest.length > best.length) best = [...a, ...rest.map((c) => (vertical ? { ...c, x: c.x + end } : { ...c, y: c.y + end }))]
        }
      }
      if (!best.length) return best
      // Put the whole block in the middle of the sheet.
      const x0 = Math.min(...best.map((c) => c.x - half(c).x))
      const x1 = Math.max(...best.map((c) => c.x + half(c).x))
      const y0 = Math.min(...best.map((c) => c.y - half(c).y))
      const y1 = Math.max(...best.map((c) => c.y + half(c).y))
      return best.map((c) => ({ ...c, x: c.x + (W - x0 - x1) / 2, y: c.y + (H - y0 - y1) / 2 })).sort((p, q) => p.y - q.y || p.x - q.x)
    },
  }
}
