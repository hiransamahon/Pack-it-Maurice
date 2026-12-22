import { boundsOf } from '../dieline/geometry'
import type { Dieline, Guide, Panel, Pt, RoundLabel } from '../dieline/types'
import { DesignError, type Calc } from './build'
import type { Num } from './expr'
import { cutoutShape, roundCorners, type Corner } from './outline'
import type { RoundShape } from './spec'

const GAP = 16
/** Thickness of the wall of open containers such as cups. */
const WALL = 1

/** Outline of a turned part as [radius, height] points, closed at the axis so it looks solid. */
function profileOf(points: Num[][], open: boolean, name: string, calc: Calc): Pt[] {
  const corners = points.map((p): Corner => {
    const [r, h, round] = p.map((n) => calc(n, `${name}, profile`))
    return [Math.max(0, r), h, Math.max(0, round ?? 0.6)]
  })
  if (Math.max(...corners.map((c) => c[0])) < 0.5) throw new DesignError(`${name} has no width: the first number of each profile point is the radius.`)
  const first = corners[0]
  const last = corners[corners.length - 1]
  if (open) {
    // Down the inside again, one wall thickness in.
    const floor = first[1] + WALL
    const inner = corners.filter((c) => c[0] > WALL && c[1] > floor).map((c): Corner => [c[0] - WALL, c[1], c[2]])
    corners.push(...inner.reverse())
    const foot = corners.find((c) => c[0] > 0)!
    corners.push([Math.max(0, foot[0] - WALL), floor, 0.6], [0, floor])
  } else if (last[0] > 0.01) corners.push([0, last[1]])
  if (first[0] > 0.01) corners.unshift([0, first[1]])
  const line = roundCorners(corners, false, 7)
  // Extra points next to each corner keep long flat sides evenly lit.
  const out: Pt[] = []
  line.forEach((p, i) => {
    const q = line[i - 1]
    if (q) {
      const l = Math.hypot(p[0] - q[0], p[1] - q[1])
      if (l < 1e-6) return
      if (l > 4) for (const t of [0.5 / l, 1 - 0.5 / l]) out.push([q[0] + (p[0] - q[0]) * t, q[1] + (p[1] - q[1]) * t])
    }
    out.push(p)
  })
  return out
}

/** Outside radius of a part at some height. */
function radiusAt(profile: Pt[], h: number): number {
  let best = 0
  for (let i = 1; i < profile.length; i++) {
    const [r0, h0] = profile[i - 1]
    const [r1, h1] = profile[i]
    if ((h0 - h) * (h1 - h) > 0) continue
    const t = Math.abs(h1 - h0) < 1e-9 ? 0 : (h - h0) / (h1 - h0)
    best = Math.max(best, r0 + (r1 - r0) * t, Math.abs(h1 - h0) < 1e-9 ? Math.max(r0, r1) : 0)
  }
  return best
}

export function buildRound(shape: RoundShape, calc: Calc): Dieline {
  const problems: string[] = []
  const parts = shape.parts.map((p) => ({ name: p.name, material: p.material, color: p.color, profile: profileOf(p.profile, p.open, p.name, calc) }))

  const labels: RoundLabel[] = []
  const panels: Panel[] = []
  const guides: Guide[] = []
  const glueZones: Pt[][] = []
  let x = 0
  shape.labels.forEach((l, i) => {
    const part = parts.find((p) => p.name === l.part)!
    const bottom = calc(l.bottom, `${l.name}, bottom`)
    const rise = calc(l.height, `${l.name}, height`)
    if (rise < 2) throw new DesignError(`${l.name} is only ${rise.toFixed(1)} mm high.`)
    // Measured just inside the ends, so a rounded corner exactly at the edge doesn't count.
    const trim = Math.min(1.5, rise * 0.05)
    let r0 = radiusAt(part.profile, bottom + trim)
    let r1 = radiusAt(part.profile, bottom + rise - trim)
    if (r0 < 2 || r1 < 2) throw new DesignError(`${l.name} doesn't fit on ${part.name}: it runs from ${bottom.toFixed(0)} to ${(bottom + rise).toFixed(0)} mm high, but there is nothing to stick to there.`)
    const slope = (r1 - r0) / (rise - 2 * trim)
    r0 -= slope * trim
    r1 += slope * trim
    let bulge = 0
    let dip = 0
    for (let k = 1; k < 20; k++) {
      const t = k / 20
      const off = radiusAt(part.profile, bottom + trim + (rise - 2 * trim) * t) - (r0 + slope * (trim + (rise - 2 * trim) * t))
      bulge = Math.max(bulge, off)
      dip = Math.max(dip, -off)
    }
    if (bulge > 1.2 || dip > 1.2)
      problems.push(`${l.name} covers a curved part of ${part.name}. Paper labels only lie flat where the side is straight, so make the label shorter or move it.`)
    r0 += bulge
    r1 += bulge

    const straight = Math.abs(r1 - r0) < 0.25
    if (straight) r0 = r1 = (r0 + r1) / 2
    const slant = Math.hypot(rise, r1 - r0)
    const full = l.width === 'wrap'
    const overlap = full ? Math.max(0, calc(l.overlap, `${l.name}, overlap`)) : 0
    let poly: Pt[]
    let glue: Pt[] | undefined
    const round = Math.max(0, calc(l.radius, `${l.name}, radius`))
    if (!full) {
      const w = calc(l.width as Num, `${l.name}, width`)
      const around = 2 * Math.PI * Math.min(r0, r1)
      if (w > around) problems.push(`${l.name} is ${w.toFixed(0)} mm wide, but it is only ${around.toFixed(0)} mm all the way round.`)
      poly = cutoutShape(l.shape === 'rect' ? 'rect' : l.shape, w, slant, round)
    } else if (straight) {
      const half = Math.PI * r0
      poly = [[-half, -slant / 2], [half + overlap, -slant / 2], [half + overlap, slant / 2], [-half, slant / 2]]
      if (overlap) glue = [[half, -slant / 2], [half + overlap, -slant / 2], [half + overlap, slant / 2], [half, slant / 2]]
    } else {
      // Tapered containers need a curved label: a slice of a ring.
      const sin = Math.abs(r1 - r0) / slant
      const up = r1 > r0 // wider at the top, so the centre of the ring is below
      const far = Math.max(r0, r1) / sin
      const near = Math.min(r0, r1) / sin
      const middle = (far + near) / 2
      const pt = (radius: number, a: number): Pt => [radius * Math.sin(a), up ? middle - radius * Math.cos(a) : radius * Math.cos(a) - middle]
      const half = Math.PI * sin
      const extra = overlap / middle
      const arc = (radius: number, from: number, to: number) => {
        const n = Math.max(6, Math.ceil((Math.abs(to - from) * radius) / 3))
        return Array.from({ length: n + 1 }, (_, k) => pt(radius, from + ((to - from) * k) / n))
      }
      poly = [...arc(far, -half, half + extra), ...arc(near, half + extra, -half)]
      if (overlap) glue = [...arc(far, half, half + extra), ...arc(near, half + extra, half)]
    }

    const b = boundsOf([poly])
    const centre: Pt = [x - b.minX, -b.maxY]
    const move = ([px, py]: Pt): Pt => [px + centre[0], py + centre[1]]
    x += b.maxX - b.minX + GAP
    const id = `label${i + 1}`
    const placed = poly.map(move)
    labels.push({ id, r0, r1, bottom, rise, facing: (l.facing * Math.PI) / 180, poly: placed, centre, full })
    panels.push({ id, name: l.name, kind: 'wall', poly: placed, labelAt: centre })
    if (glue) glueZones.push(glue.map(move))
    if (full) guides.push({ name: 'Front centre', seg: [move([0, -slant / 2]), move([0, slant / 2])] })
  })

  const main = parts.reduce((a, b) => (Math.max(...a.profile.map((p) => p[0])) >= Math.max(...b.profile.map((p) => p[0])) ? a : b))
  let fill
  if (shape.fill) {
    const level = calc(shape.fill.level, 'The fill level')
    const base = Math.min(...main.profile.map((p) => p[1])) + 3
    const steps = 40
    const inner: Pt[] = [[0, base]]
    for (let k = 0; k <= steps; k++) {
      const h = base + ((level - base) * k) / steps
      inner.push([Math.max(0.5, radiusAt(main.profile, h) - 2.2), h])
    }
    inner.push([0, level])
    if (level > base + 2) fill = { color: shape.fill.color, profile: inner }
  }

  return { mode: 'wrap', panels, glueZones, guides, round: { parts, labels, fill }, thickness: 0.1, problems }
}
