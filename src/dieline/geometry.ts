import ClipperLib from 'clipper-lib'
import type { Dieline, Guide, Pt, Seg } from './types'

const EPS = 1e-6
const SCALE = 1000 // Clipper works in integers: 1 unit = 1 micron

export interface Bounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** Everything needed to draw or export a dieline. All values in mm. */
export interface DielineGeometry {
  dieline: Dieline
  /** Cut lines joined into polylines. */
  cuts: Pt[][]
  /** The outer edge of the flat shape, without any holes. */
  outline: Pt[][]
  /** Fold / crease lines. */
  folds: Pt[][]
  bleed: Pt[][]
  safe: Pt[][]
  glue: Pt[][]
  guides: Guide[]
  labels: { text: string; sub: string; at: Pt; size: number; rotate: number }[]
  /** Full artboard: dieline + bleed + margin. Artwork must use exactly this artboard. */
  doc: Bounds
  /** Overall size of the flat cut shape. */
  flat: { width: number; height: number }
}

export const DOC_MARGIN = 10

const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]]
const cross = (a: Pt, b: Pt) => a[0] * b[1] - a[1] * b[0]
const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1]
const lerp = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]

/** Parts of segment `e` that are not covered by any of `covers` (collinear overlaps only). */
function subtractCovered(e: Seg, covers: Seg[]): Seg[] {
  const d = sub(e[1], e[0])
  const L2 = dot(d, d)
  if (L2 < EPS) return []
  const L = Math.sqrt(L2)
  const intervals: [number, number][] = []
  for (const c of covers) {
    // Both cover endpoints must lie on the line through e.
    if (Math.abs(cross(d, sub(c[0], e[0]))) / L > 1e-3) continue
    if (Math.abs(cross(d, sub(c[1], e[0]))) / L > 1e-3) continue
    let t0 = dot(sub(c[0], e[0]), d) / L2
    let t1 = dot(sub(c[1], e[0]), d) / L2
    if (t0 > t1) [t0, t1] = [t1, t0]
    t0 = Math.max(0, t0)
    t1 = Math.min(1, t1)
    if (t1 - t0 > EPS) intervals.push([t0, t1])
  }
  intervals.sort((a, b) => a[0] - b[0])
  const out: Seg[] = []
  let t = 0
  for (const [a, b] of intervals) {
    if (a > t && (a - t) * L > 0.01) out.push([lerp(e[0], e[1], t), lerp(e[0], e[1], a)])
    t = Math.max(t, b)
  }
  if ((1 - t) * L > 0.01) out.push([lerp(e[0], e[1], t), e[1]])
  return out
}

const key = (p: Pt) => `${Math.round(p[0] * 100)},${Math.round(p[1] * 100)}`

function dedupe(segs: Seg[]): Seg[] {
  const seen = new Set<string>()
  const out: Seg[] = []
  for (const s of segs) {
    const a = key(s[0])
    const b = key(s[1])
    const k = a < b ? `${a}|${b}` : `${b}|${a}`
    if (seen.has(k)) continue
    seen.add(k)
    out.push(s)
  }
  return out
}

/** Joins loose segments into as few polylines as possible. */
export function chain(segs: Seg[]): Pt[][] {
  const remaining = segs.slice()
  const out: Pt[][] = []
  while (remaining.length) {
    const first = remaining.pop()!
    const line: Pt[] = [first[0], first[1]]
    let grew = true
    while (grew) {
      grew = false
      for (let i = 0; i < remaining.length; i++) {
        const [a, b] = remaining[i]
        const head = key(line[0])
        const tail = key(line[line.length - 1])
        if (key(a) === tail) line.push(b)
        else if (key(b) === tail) line.push(a)
        else if (key(b) === head) line.unshift(a)
        else if (key(a) === head) line.unshift(b)
        else continue
        remaining.splice(i, 1)
        grew = true
        break
      }
    }
    out.push(line)
  }
  return out
}

const toClip = (poly: Pt[]) => poly.map(([x, y]) => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) }))
const fromClip = (path: { X: number; Y: number }[]): Pt[] => path.map((p) => [p.X / SCALE, p.Y / SCALE])

function without(a: Pt[][], b: Pt[][]): Pt[][] {
  const c = new ClipperLib.Clipper()
  c.AddPaths(a.map(toClip), ClipperLib.PolyType.ptSubject, true)
  if (b.length) c.AddPaths(b.map(toClip), ClipperLib.PolyType.ptClip, true)
  const solution = new ClipperLib.Paths()
  c.Execute(ClipperLib.ClipType.ctDifference, solution, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero)
  return solution.map(fromClip)
}

/** The seams of a pouch are welded from the inside, so only other packaging needs clean board for its glue. */
export const isGlued = (geom: Pick<DielineGeometry, 'glue' | 'dieline'>) => geom.glue.length > 0 && geom.dieline.soft?.style !== 'pouch'

/**
 * Areas that get glue on the printed side, and so must stay free of ink and varnish. The print runs on past the fold
 * by `past` mm, or a white line would show at the corner. Outside the cut line, neighbours keep their own bleed.
 */
export function inkFree(geom: Pick<DielineGeometry, 'glue' | 'dieline' | 'outline'>, bleed: number, past: number): Pt[][] {
  const { dieline, outline } = geom
  if (!isGlued(geom)) return []
  // Joining them first also makes sure that all outlines run the same way round.
  const glue = union(geom.glue)
  const rest = without(union(dieline.panels.map((p) => p.poly)), glue)
  const inside = without(glue, past > 0 ? offset(rest, past) : rest)
  const beyond = without(without(offset(glue, bleed + 1), outline), offset(rest, Math.max(bleed, past)))
  return union([...inside, ...beyond]).filter((p) => Math.abs(area(p)) > 0.5)
}
const area = (p: Pt[]) => p.reduce((s, q, i) => s + q[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * q[1], 0) / 2

function union(polys: Pt[][]): Pt[][] {
  const c = new ClipperLib.Clipper()
  c.AddPaths(polys.map(toClip), ClipperLib.PolyType.ptSubject, true)
  const solution = new ClipperLib.Paths()
  c.Execute(ClipperLib.ClipType.ctUnion, solution, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero)
  return solution.map(fromClip)
}

/** Area in mm² that two shapes share. */
export function overlapArea(a: Pt[], b: Pt[]): number {
  const c = new ClipperLib.Clipper()
  c.AddPath(toClip(a), ClipperLib.PolyType.ptSubject, true)
  c.AddPath(toClip(b), ClipperLib.PolyType.ptClip, true)
  const solution = new ClipperLib.Paths()
  c.Execute(ClipperLib.ClipType.ctIntersection, solution, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero)
  return solution.reduce((s: number, p: { X: number; Y: number }[]) => s + Math.abs(ClipperLib.Clipper.Area(p)), 0) / (SCALE * SCALE)
}

/** What is left of a shape after cutting another one away, with a little clearance. Returns the largest part. */
export function trimAway(a: Pt[], b: Pt[], clearance: number): Pt[] | null {
  const c = new ClipperLib.Clipper()
  c.AddPath(toClip(a), ClipperLib.PolyType.ptSubject, true)
  c.AddPaths(offset([b], clearance).map(toClip), ClipperLib.PolyType.ptClip, true)
  const solution = new ClipperLib.Paths()
  c.Execute(ClipperLib.ClipType.ctDifference, solution, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero)
  const area = (p: { X: number; Y: number }[]) => Math.abs(ClipperLib.Clipper.Area(p))
  const best = (solution as { X: number; Y: number }[][]).sort((p, q) => area(q) - area(p))[0]
  return best ? fromClip(best) : null
}

function offset(polys: Pt[][], delta: number): Pt[][] {
  const co = new ClipperLib.ClipperOffset(2, 0.05 * SCALE)
  co.AddPaths(polys.map(toClip), ClipperLib.JoinType.jtMiter, ClipperLib.EndType.etClosedPolygon)
  const out = new ClipperLib.Paths()
  co.Execute(out, delta * SCALE)
  return out.map(fromClip)
}

export function polyCentroid(poly: Pt[]): Pt {
  let a = 0
  let cx = 0
  let cy = 0
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]
    const q = poly[(i + 1) % poly.length]
    const f = p[0] * q[1] - q[0] * p[1]
    a += f
    cx += (p[0] + q[0]) * f
    cy += (p[1] + q[1]) * f
  }
  if (Math.abs(a) < EPS) {
    const n = poly.length
    return [poly.reduce((s, p) => s + p[0], 0) / n, poly.reduce((s, p) => s + p[1], 0) / n]
  }
  return [cx / (3 * a), cy / (3 * a)]
}

export function boundsOf(polys: Pt[][]): Bounds {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const poly of polys)
    for (const [x, y] of poly) {
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
    }
  return { minX, minY, maxX, maxY }
}

const fmt = (n: number) => (Math.round(n * 10) / 10).toString()

export function computeGeometry(dieline: Dieline, bleed: number, safe: number): DielineGeometry {
  const { panels } = dieline
  const creases: Seg[] = panels.filter((p) => p.hinge && p.fold !== 0).map((p) => p.hinge!)
  for (const c of dieline.creases ?? []) for (let i = 1; i < c.length; i++) creases.push([c[i - 1], c[i]])
  // A panel that isn't folded simply carries on from its neighbour: no crease, but no cut either.
  const hinges: Seg[] = [...creases, ...panels.filter((p) => p.hinge && p.fold === 0).map((p) => p.hinge!)]

  // Every panel edge that is not a hinge is a cut.
  const cutSegs: Seg[] = []
  for (const p of panels) {
    const rings = [p.poly, ...(p.holes ?? [])]
    for (const ring of rings)
      for (let i = 0; i < ring.length; i++) {
        const e: Seg = [ring[i], ring[(i + 1) % ring.length]]
        cutSegs.push(...subtractCovered(e, hinges))
      }
  }

  const outline = union(panels.map((p) => p.poly))
  const bleedPolys = bleed > 0 ? offset(outline, bleed) : outline
  const safePolys = panels
    .filter((p) => p.printable ?? (p.kind === 'wall' || p.kind === 'lid'))
    .flatMap((p) => offset([p.poly], -safe))

  const glue = [...panels.filter((p) => p.kind === 'glue').map((p) => p.poly), ...(dieline.glueZones ?? [])]

  const labels = panels.map((p) => {
    const b = boundsOf([p.poly])
    const w = b.maxX - b.minX
    const h = b.maxY - b.minY
    const small = Math.min(w, h)
    const rotate = p.labelRotate ?? (h > w * 1.8 && w < 25 ? -90 : 0)
    return {
      text: p.name,
      sub: `${fmt(w)} × ${fmt(h)}`,
      at: p.labelAt ?? polyCentroid(p.poly),
      size: Math.max(2, Math.min(7, small * 0.16)),
      rotate,
    }
  })

  const cutBounds = boundsOf(outline)
  const bb = boundsOf(bleedPolys)
  const doc: Bounds = {
    minX: bb.minX - DOC_MARGIN,
    minY: bb.minY - DOC_MARGIN,
    maxX: bb.maxX + DOC_MARGIN,
    maxY: bb.maxY + DOC_MARGIN,
  }

  return {
    dieline,
    cuts: chain(dedupe(cutSegs)),
    outline,
    folds: chain(dedupe(creases)),
    bleed: bleedPolys,
    safe: safePolys,
    glue,
    guides: dieline.guides ?? [],
    labels,
    doc,
    flat: { width: cutBounds.maxX - cutBounds.minX, height: cutBounds.maxY - cutBounds.minY },
  }
}
