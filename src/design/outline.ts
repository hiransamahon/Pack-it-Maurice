import type { Pt } from '../dieline/types'

/** A corner point with an optional rounding radius. */
export type Corner = [number, number, number?]

/** Turns corner points into a smooth outline, rounding each corner by its radius. */
export function roundCorners(corners: Corner[], closed = true, steps = 8): Pt[] {
  const n = corners.length
  const out: Pt[] = []
  for (let i = 0; i < n; i++) {
    const [x, y, r = 0] = corners[i]
    if (r <= 0 || (!closed && (i === 0 || i === n - 1))) {
      out.push([x, y])
      continue
    }
    const a = corners[(i - 1 + n) % n]
    const b = corners[(i + 1) % n]
    const la = Math.hypot(a[0] - x, a[1] - y)
    const lb = Math.hypot(b[0] - x, b[1] - y)
    if (la < 1e-6 || lb < 1e-6) {
      out.push([x, y])
      continue
    }
    const ua: Pt = [(a[0] - x) / la, (a[1] - y) / la]
    const ub: Pt = [(b[0] - x) / lb, (b[1] - y) / lb]
    const angle = Math.acos(Math.max(-1, Math.min(1, ua[0] * ub[0] + ua[1] * ub[1])))
    if (angle > Math.PI - 0.01 || angle < 0.01) {
      out.push([x, y])
      continue
    }
    // Neighbouring corners share an edge, so each may use up to half of it.
    const share = (l: number, other: Corner) => ((other[2] ?? 0) > 0 ? l / 2 : l)
    const cut = Math.min(r / Math.tan(angle / 2), share(la, a) * 0.999, share(lb, b) * 0.999)
    const radius = cut * Math.tan(angle / 2)
    const mid: Pt = [ua[0] + ub[0], ua[1] + ub[1]]
    const lm = Math.hypot(mid[0], mid[1])
    const reach = radius / Math.sin(angle / 2)
    const c: Pt = [x + (mid[0] / lm) * reach, y + (mid[1] / lm) * reach]
    const from = Math.atan2(y + ua[1] * cut - c[1], x + ua[0] * cut - c[0])
    const to = Math.atan2(y + ub[1] * cut - c[1], x + ub[0] * cut - c[0])
    let sweep = to - from
    while (sweep > Math.PI) sweep -= Math.PI * 2
    while (sweep < -Math.PI) sweep += Math.PI * 2
    for (let k = 0; k <= steps; k++) {
      const t = from + (sweep * k) / steps
      out.push([c[0] + radius * Math.cos(t), c[1] + radius * Math.sin(t)])
    }
  }
  return out
}

export const CUTOUTS = ['rect', 'oval', 'arch', 'heart', 'diamond', 'euro', 'custom'] as const
export type CutoutShape = (typeof CUTOUTS)[number]

/** A cut-out centred on 0,0. */
export function cutoutShape(shape: CutoutShape, w: number, h: number, radius: number): Pt[] {
  const x = w / 2
  const y = h / 2
  const curve = (n: number, f: (t: number) => Pt) => Array.from({ length: n }, (_, i) => f(i / n))
  if (shape === 'oval') return curve(56, (t) => [x * Math.cos(t * 2 * Math.PI), y * Math.sin(t * 2 * Math.PI)])
  if (shape === 'diamond') return roundCorners([[0, -y, radius], [x, 0, radius], [0, y, radius], [-x, 0, radius]])
  if (shape === 'arch') {
    const top = Math.min(x, h * 0.7)
    const dome = Array.from({ length: 25 }, (_, i): Corner => {
      const t = Math.PI * (1 + i / 24)
      return [x * Math.cos(t), -y + top + top * Math.sin(t)]
    })
    return roundCorners([...dome, [x, y, radius], [-x, y, radius]])
  }
  if (shape === 'heart') {
    const raw = curve(64, (t): Pt => {
      const a = t * 2 * Math.PI
      return [16 * Math.sin(a) ** 3, -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a))]
    })
    const xs = raw.map((p) => p[0])
    const ys = raw.map((p) => p[1])
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    return raw.map((p) => [((p[0] - x0) / (x1 - x0) - 0.5) * w, ((p[1] - y0) / (y1 - y0) - 0.5) * h])
  }
  if (shape === 'euro') {
    // The hanging slot shops use: a wide slot with a round bump on top.
    const slot = h * 0.5
    const bump = Math.min(w * 0.18, h * 0.5)
    const top = y - slot
    const dome = Array.from({ length: 13 }, (_, i): Corner => {
      const t = Math.PI * (1 + i / 12)
      return [bump * Math.cos(t), top + (h - slot) * Math.sin(t)]
    })
    return roundCorners([[-x, top, slot / 2], ...dome, [x, top, slot / 2], [x, y, slot / 2], [-x, y, slot / 2]])
  }
  return roundCorners([[-x, -y, radius], [x, -y, radius], [x, y, radius], [-x, y, radius]])
}

export const FLAP_SHAPES = ['rect', 'tuck', 'dust', 'glue', 'arch', 'point', 'scallop'] as const
export type FlapShape = (typeof FLAP_SHAPES)[number]

/** Flap outline as [distance along the fold, distance out from it]. */
export function flapProfile(shape: FlapShape, len: number, depth: number, inset: number, radius: number): Pt[] {
  const l = inset
  const r = len - inset
  const mid = len / 2
  switch (shape) {
    case 'tuck': {
      const round = Math.max(1, Math.min(depth * 0.6, (r - l) * 0.25))
      return roundCorners([[l, 0], [l, depth, round], [r, depth, round], [r, 0]])
    }
    case 'dust':
      return [[l, 0], [l, depth * 0.35], [l + Math.min(depth * 0.3, len * 0.3), depth], [r - Math.min(depth * 0.12, len * 0.15), depth], [r, depth * 0.55], [r, 0]]
    case 'glue': {
      const taper = Math.min(depth * 0.35, len / 4)
      return [[0, 0], [taper, depth], [len - taper, depth], [len, 0]]
    }
    case 'arch': {
      const dome = Math.min(depth, mid)
      const pts: Pt[] = [[0, 0]]
      for (let i = 0; i <= 28; i++) {
        const t = Math.PI * (1 - i / 28)
        pts.push([mid + mid * Math.cos(t), depth - dome + dome * Math.sin(t)])
      }
      pts.push([len, 0])
      // When the arch starts right at the fold its first point is the corner itself.
      return pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 1e-6)
    }
    case 'point':
      return roundCorners([[0, 0], [mid, depth, Math.max(radius, Math.min(len, depth) * 0.08)], [len, 0]])
    case 'scallop': {
      const n = Math.max(2, Math.round(len / 12))
      const step = len / n
      const bump = Math.min(step / 2, depth * 0.5)
      const pts: Pt[] = [[0, 0], [0, depth - bump]]
      for (let k = 0; k < n; k++)
        for (let i = 1; i <= 8; i++) {
          const t = Math.PI * (1 - i / 8)
          pts.push([step * k + step / 2 + (step / 2) * Math.cos(t), depth - bump + bump * Math.sin(t)])
        }
      pts.push([len, 0])
      return pts
    }
    default:
      return roundCorners([[0, 0], [0, depth, radius], [len, depth, radius], [len, 0]])
  }
}
