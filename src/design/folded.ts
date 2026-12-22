import * as THREE from 'three'
import { boundsOf, overlapArea, polyCentroid, trimAway } from '../dieline/geometry'
import type { Dieline, Panel, Piece, Pt, Seg } from '../dieline/types'
import { DesignError, type Calc } from './build'
import { cutoutShape, flapProfile, roundCorners, type Corner } from './outline'
import type { EdgeRef, FoldedShape, PanelSpec, Side } from './spec'

const OPPOSITE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' }
const SIDES: Side[] = ['top', 'right', 'bottom', 'left']
const ROLE_STEP = { wall: 1, glue: 1, dust: 2, flap: 2, tuck: 3, lid: 3 }
/** When two panels overlap a little on the flat sheet, the less important one is trimmed. */
const KEEP_FIRST = { wall: 5, lid: 4, flap: 3, tuck: 2, dust: 1, glue: 0 }
/** Space between separate sheets on the dieline. */
const SHEET_GAP = 16

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])
const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]

/** A panel placed on the flat sheet. */
interface Placed {
  spec: PanelSpec
  /** Corners before any shaping: top-left, top-right, bottom-right, bottom-left. Used for attaching neighbours. */
  quad: Pt[]
  poly: Pt[]
  holes: Pt[][]
  open: boolean[]
  hinge?: Seg
}

/** Edges run clockwise, so neighbours share an edge in opposite directions. */
const edge = (q: Pt[], s: Side): Seg => {
  const i = SIDES.indexOf(s)
  return [q[i], q[(i + 1) % 4]]
}

/** The stretch of line a→b (in mm from a) that the outline's own edges run along. */
function along(poly: Pt[], [a, b]: Seg): [number, number] | null {
  const l = dist(a, b)
  const u: Pt = [(b[0] - a[0]) / l, (b[1] - a[1]) / l]
  const off = (p: Pt) => Math.abs((p[0] - a[0]) * u[1] - (p[1] - a[1]) * u[0])
  const at = (p: Pt) => (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1]
  let lo = Infinity
  let hi = -Infinity
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length]
    if (off(p) > 0.02 || off(q) > 0.02 || dist(p, q) < 1e-6) return
    lo = Math.min(lo, at(p), at(q))
    hi = Math.max(hi, at(p), at(q))
  })
  return hi - lo > 0.5 ? [lo, hi] : null
}

function inside(p: Pt, poly: Pt[]) {
  let hit = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}

export function buildFolded(shape: FoldedShape, calc: Calc): Dieline {
  const problems: string[] = []
  const thickness = Math.min(5, Math.max(0.1, calc(shape.thickness, 'The board thickness')))
  const byId = new Map(shape.panels.map((p) => [p.id, p]))
  const placed = new Map<string, Placed>()
  const usedSides = new Map<string, Set<Side>>()
  for (const p of shape.panels) {
    const mark = (id: string, s: Side) => usedSides.set(id, (usedSides.get(id) ?? new Set()).add(s))
    if (p.on) {
      mark(p.on.panel, p.on.side)
      mark(p.id, OPPOSITE[p.on.side])
    }
  }

  const place = (p: PanelSpec, trail: string[]): Placed => {
    const done = placed.get(p.id)
    if (done) return done
    if (trail.includes(p.id)) throw new DesignError(`${p.name} ends up attached to itself.`)
    const parent = p.on ? place(byId.get(p.on.panel)!, [...trail, p.id]) : undefined
    const result = draw(p, parent)
    placed.set(p.id, result)
    return result
  }

  function draw(p: PanelSpec, parent?: Placed): Placed {
    const get = (key: 'w' | 'h' | 'wTop' | 'wBottom' | 'hLeft' | 'hRight') => (p[key] === undefined ? undefined : calc(p[key]!, `${p.name}, ${key}`))
    const parentEdge = parent && p.on ? edge(parent.quad, p.on.side) : undefined
    const fit = parentEdge ? dist(...parentEdge) : undefined
    const base = p.on ? OPPOSITE[p.on.side] : undefined
    const upright = base === 'top' || base === 'bottom'

    const wTop = get('wTop')
    const wBottom = get('wBottom')
    const hLeft = get('hLeft')
    const hRight = get('hRight')
    // The side along the fold is as long as the fold unless the design says otherwise.
    // On a slanted side that length runs along the slant, so the upright height is a little less.
    const lean = (one?: number, two?: number) => (fit === undefined ? undefined : Math.sqrt(Math.max(0, fit ** 2 - (((one ?? two ?? 0) - (two ?? one ?? 0)) / 2) ** 2)))
    const w0 = get('w') ?? (wTop !== undefined || wBottom !== undefined ? undefined : base && upright ? lean(hLeft, hRight) : undefined)
    const h0 = get('h') ?? (hLeft !== undefined || hRight !== undefined ? undefined : base && !upright ? lean(wTop, wBottom) : undefined)
    const top = wTop ?? (upright && base === 'top' ? fit : undefined) ?? w0 ?? wBottom
    const bottom = wBottom ?? (upright && base === 'bottom' && wTop !== undefined ? fit : undefined) ?? w0 ?? wTop
    const left = hLeft ?? h0 ?? hRight
    const right = hRight ?? h0 ?? hLeft
    if (top === undefined || bottom === undefined) throw new DesignError(`${p.name} needs a width ("w").`)
    if (left === undefined || right === undefined) throw new DesignError(`${p.name} needs a height ("h").`)
    const W = Math.max(top, bottom)
    const H = Math.max(left, right)
    if (W < 0.5 || H < 0.5 || Math.min(top, bottom, left, right) < 0) throw new DesignError(`${p.name} comes out at ${W.toFixed(1)} × ${H.toFixed(1)} mm, which is too small to draw.`)
    const quad: Pt[] = [
      [(W - top) / 2, (H - left) / 2],
      [(W + top) / 2, (H - right) / 2],
      [(W + bottom) / 2, (H + right) / 2],
      [(W - bottom) / 2, (H + left) / 2],
    ]

    const inset = Math.max(0.5, thickness * 1.5)
    const radius = Math.max(0, calc(p.radius, `${p.name}, radius`))
    const used = usedSides.get(p.id) ?? new Set<Side>()
    let poly: Pt[]
    if (p.outline) {
      poly = roundCorners(p.outline.map((pt) => pt.slice(0, 3).map((n) => calc(n, `${p.name}, outline`)) as unknown as Corner))
    } else if (p.shape !== 'rect' && base) {
      const [len, depth] = upright ? [W, H] : [H, W]
      const toLocal = ([s, d]: Pt): Pt => (base === 'bottom' ? [s, H - d] : base === 'top' ? [s, d] : base === 'left' ? [d, s] : [W - d, s])
      const flush = p.shape === 'tuck' || p.shape === 'dust' ? inset : 0
      poly = flapProfile(p.shape, len, depth, flush, radius).map(toLocal)
    } else {
      // Only corners with nothing attached on either side can be rounded.
      const free = (a: Side, b: Side) => (used.has(a) || used.has(b) ? 0 : radius)
      const r = [free('left', 'top'), free('top', 'right'), free('right', 'bottom'), free('bottom', 'left')]
      const corners = quad.map((c, i): Corner => [c[0], c[1], r[i]])
      poly = roundCorners(corners.filter((c, i) => dist([c[0], c[1]], [corners[(i + 1) % 4][0], corners[(i + 1) % 4][1]]) > 1e-3))
    }

    const holes: Pt[][] = []
    const open: boolean[] = []
    for (const c of p.cutouts) {
      const what = `A cut-out in ${p.name}`
      const x = c.x === undefined ? W / 2 : calc(c.x, what)
      const y = c.y === undefined ? H / 2 : calc(c.y, what)
      const hole: Pt[] =
        c.shape === 'custom' && c.points
          ? roundCorners(c.points.map((pt) => pt.slice(0, 3).map((n) => calc(n, what)) as unknown as Corner))
          : cutoutShape(c.shape, calc(c.w, what), calc(c.h, what), Math.max(0, calc(c.radius, what))).map(([dx, dy]): Pt => [x + dx, y + dy])
      if (!hole.every((q) => inside(q, poly))) {
        problems.push(`${what} runs over the edge of the panel, so it was left out. It has to sit inside the panel.`)
        continue
      }
      holes.push(hole)
      open.push(c.open)
    }

    if (!parentEdge || !parent || !base || !p.on) return { spec: p, quad, poly, holes, open }

    // Slide and turn the panel so its edge lies exactly on its neighbour's.
    const [a, b] = parentEdge
    const [c0, c1] = edge(quad, base)
    if (dist(a, b) < 0.5 || dist(c0, c1) < 0.5) throw new DesignError(`${p.name} has no edge to attach by: one of the two edges has no length.`)
    const turn = Math.atan2(a[1] - b[1], a[0] - b[0]) - Math.atan2(c1[1] - c0[1], c1[0] - c0[0])
    const near = Math.round(turn / (Math.PI / 2)) * (Math.PI / 2)
    const t = Math.abs(turn - near) < 1e-9 ? near : turn
    const cos = Math.abs(t - near) < 1e-12 ? Math.round(Math.cos(t)) : Math.cos(t)
    const sin = Math.abs(t - near) < 1e-12 ? Math.round(Math.sin(t)) : Math.sin(t)
    const from = mid(c0, c1)
    const shift = calc(p.offset, `${p.name}, offset`) * (p.on.side === 'top' || p.on.side === 'right' ? 1 : -1)
    const l = dist(a, b)
    const m = mid(a, b)
    const to: Pt = [m[0] + ((b[0] - a[0]) / l) * shift, m[1] + ((b[1] - a[1]) / l) * shift]
    const move = ([x, y]: Pt): Pt => [to[0] + (x - from[0]) * cos - (y - from[1]) * sin, to[1] + (x - from[0]) * sin + (y - from[1]) * cos]
    const out: Placed = { spec: p, quad: quad.map(move), poly: poly.map(move), holes: holes.map((h) => h.map(move)), open }

    const mine = along(out.poly, parentEdge)
    const theirs = along(parent.poly, parentEdge)
    const lo = mine && theirs ? Math.max(mine[0], theirs[0]) : 0
    const hi = mine && theirs ? Math.min(mine[1], theirs[1]) : 0
    if (hi - lo < 0.5) throw new DesignError(`${p.name} doesn't touch ${parent.spec.name} along its ${p.on.side} edge, so there is nothing to fold.`)
    if (mine && theirs && mine[1] - mine[0] > hi - lo + 1)
      problems.push(`${p.name} is ${(mine[1] - mine[0]).toFixed(0)} mm long where it joins ${parent.spec.name}, but that edge only has ${(hi - lo).toFixed(0)} mm for it.`)
    const at = (d: number): Pt => [a[0] + ((b[0] - a[0]) / l) * d, a[1] + ((b[1] - a[1]) / l) * d]
    out.hinge = [at(lo), at(hi)]
    return out
  }

  for (const p of shape.panels) place(p, [])

  // Lay separate sheets side by side, bottoms in line.
  const rootOf = (p: PanelSpec): PanelSpec => (p.on ? rootOf(byId.get(p.on.panel)!) : p)
  const roots = shape.panels.filter((p) => !p.on)
  // The first entry in "pieces" is the main one; the others are placed relative to it.
  const order = [...shape.pieces.map((p) => byId.get(p.root)!), ...roots.filter((r) => !shape.pieces.some((p) => p.root === r.id))]
  let x = 0
  for (const root of order) {
    const mine = [...placed.values()].filter((q) => rootOf(q.spec) === root)
    const b = boundsOf(mine.map((q) => q.poly))
    const move = ([px, py]: Pt): Pt => [px - b.minX + x, py - b.maxY]
    for (const q of mine) {
      q.quad = q.quad.map(move)
      q.poly = q.poly.map(move)
      q.holes = q.holes.map((h) => h.map(move))
      if (q.hinge) q.hinge = [move(q.hinge[0]), move(q.hinge[1])]
    }
    x += b.maxX - b.minX + SHEET_GAP

    for (let i = 0; i < mine.length; i++)
      for (let j = i + 1; j < mine.length; j++) {
        let area = overlapArea(mine[i].poly, mine[j].poly)
        if (area > 0.5) {
          const [small, big] = KEEP_FIRST[mine[i].spec.role] < KEEP_FIRST[mine[j].spec.role] ? [mine[i], mine[j]] : [mine[j], mine[i]]
          if (trimmed(small, big, area)) area = overlapArea(small.poly, big.poly)
        }
        if (area > 3) problems.push(`${mine[i].spec.name} and ${mine[j].spec.name} overlap on the flat sheet (about ${Math.round(area)} mm²), so they can't both be cut from one piece of board.`)
      }
  }

  const folds = new Map(shape.panels.map((p) => [p.id, Math.max(-180, Math.min(180, calc(p.fold, `${p.name}, fold`)))]))
  closeUp(shape.joins, placed, folds, thickness, problems)

  const timing = timings(shape.panels)
  const panels = shape.panels.map((p): Panel => {
    const q = placed.get(p.id)!
    return {
      id: p.id,
      name: p.name,
      kind: p.role,
      poly: q.poly,
      parent: p.on?.panel,
      hinge: q.hinge,
      fold: folds.get(p.id),
      layer: p.layer ?? (p.role === 'tuck' || p.role === 'dust' || p.role === 'glue' ? 1 : 0),
      timing: timing.get(p.id),
      holes: q.holes.length ? q.holes : undefined,
      openHoles: q.holes.length ? q.open : undefined,
    }
  })

  const pieces = order.map((root): Piece => {
    const s = shape.pieces.find((p) => p.root === root.id)
    return {
      root: root.id,
      face: s?.face ?? 'front',
      lift: s ? calc(s.lift, `${root.name}, lift`) : 0,
      shift: s ? [calc(s.shift[0], `${root.name}, shift`), calc(s.shift[1], `${root.name}, shift`)] : [0, 0],
      enters: s?.enters ?? 'above',
    }
  })
  return { mode: 'fold', panels, pieces, thickness, problems }
}

/** Cuts the corner off a flap that runs into its neighbour, as a die-maker would. Walls and lids are never trimmed. */
function trimmed(small: Placed, big: Placed, area: number): boolean {
  if (KEEP_FIRST[small.spec.role] > 3 || !small.hinge || area > overlapArea(small.poly, small.poly) * 0.3) return false
  const poly = trimAway(small.poly, big.poly, 0.5)
  const fold = poly && along(poly, small.hinge)
  if (!poly || !fold || fold[1] - fold[0] < dist(...small.hinge) * 0.6) return false
  const [a, b] = small.hinge
  const l = dist(a, b)
  const at = (d: number): Pt => [a[0] + ((b[0] - a[0]) / l) * d, a[1] + ((b[1] - a[1]) / l) * d]
  small.poly = poly
  small.hinge = [at(Math.max(0, fold[0])), at(Math.min(l, fold[1]))]
  return true
}

/** Spreads the folding steps over the animation, each starting before the last one ends. */
function timings(panels: PanelSpec[]): Map<string, [number, number]> {
  const byId = new Map(panels.map((p) => [p.id, p]))
  const stepOf = (p: PanelSpec): number => {
    if (p.step !== undefined) return p.step
    const parent = p.on ? byId.get(p.on.panel) : undefined
    if (p.role === 'glue' && parent) return stepOf(parent)
    // A tuck flap moves together with its lid.
    if (p.role === 'tuck' && parent) return stepOf(parent)
    return ROLE_STEP[p.role]
  }
  const steps = [...new Set(panels.filter((p) => p.on).map(stepOf))].sort((a, b) => a - b)
  const d = 1 / (1 + 0.72 * Math.max(0, steps.length - 1))
  const out = new Map<string, [number, number]>()
  for (const p of panels) {
    const start = Math.max(0, steps.indexOf(stepOf(p))) * 0.72 * d
    // The tuck bends first, then slides in as the lid closes. Glue flaps bend early, ahead of the walls they meet.
    if (p.role === 'tuck') out.set(p.id, [Math.max(0, start - d * 0.3), start + d * 0.35])
    else out.set(p.id, [start, Math.min(1, start + (p.role === 'glue' ? d * 0.45 : d))])
  }
  return out
}

/**
 * Checks that edges which should meet really do once everything is folded, and fine-tunes the fold
 * angles so they meet exactly. That way slanted boxes close even if their angles were only estimated.
 */
function closeUp(joins: [EdgeRef, EdgeRef][], placed: Map<string, Placed>, folds: Map<string, number>, thickness: number, problems: string[]) {
  if (!joins.length) return
  const v3 = (p: Pt) => new THREE.Vector3(p[0], -p[1], 0)
  const hinges = new Map<string, { a: THREE.Vector3; axis: THREE.Vector3; sign: number }>()
  for (const [id, q] of placed) {
    if (!q.hinge) continue
    const a = v3(q.hinge[0])
    const axis = v3(q.hinge[1]).sub(a).normalize()
    const c = v3(polyCentroid(q.poly)).sub(a)
    hinges.set(id, { a, axis, sign: -Math.sign(new THREE.Vector3().crossVectors(axis, c).z || 1) })
  }
  const parentOf = (id: string) => placed.get(id)!.spec.on?.panel
  const chain = (id: string): string[] => {
    const up = parentOf(id)
    return up ? [...chain(up), id] : []
  }

  const at = (id: string, angles: Map<string, number>) => {
    const m = new THREE.Matrix4()
    for (const step of chain(id)) {
      const h = hinges.get(step)!
      m.multiply(new THREE.Matrix4().makeTranslation(h.a))
        .multiply(new THREE.Matrix4().makeRotationAxis(h.axis, h.sign * THREE.MathUtils.degToRad(angles.get(step)!)))
        .multiply(new THREE.Matrix4().makeTranslation(h.a.clone().negate()))
    }
    return m
  }
  /** Both ends of an edge, trimmed about its middle so edges of different lengths can be compared. */
  const ends = (ref: EdgeRef, half: number): [THREE.Vector3, THREE.Vector3] => {
    const [a, b] = edge(placed.get(ref.panel)!.quad, ref.side).map(v3)
    const m = a.clone().add(b).multiplyScalar(0.5)
    const u = b.clone().sub(a).normalize()
    return [m.clone().addScaledVector(u, -half), m.clone().addScaledVector(u, half)]
  }
  const rootOf = (id: string): string => (parentOf(id) ? rootOf(parentOf(id)!) : id)
  const pairs = joins
    .filter(([a, b]) => rootOf(a.panel) === rootOf(b.panel))
    .map(([a, b]) => {
      const len = (r: EdgeRef) => dist(...edge(placed.get(r.panel)!.quad, r.side))
      const half = Math.min(len(a), len(b)) / 2
      const ea = ends(a, half)
      const eb = ends(b, half)
      const ma = at(a.panel, folds)
      const mb = at(b.panel, folds)
      const gap = (i: number, j: number) => ea[i].clone().applyMatrix4(ma).distanceTo(eb[j].clone().applyMatrix4(mb))
      if (gap(0, 1) + gap(1, 0) < gap(0, 0) + gap(1, 1)) eb.reverse()
      return { a, b, ea, eb }
    })

  const angles = new Map(folds)
  const miss = (angs: Map<string, number>) => {
    const out: number[] = []
    for (const p of pairs) {
      const ma = at(p.a.panel, angs)
      const mb = at(p.b.panel, angs)
      for (const k of [0, 1]) out.push(...p.ea[k].clone().applyMatrix4(ma).sub(p.eb[k].clone().applyMatrix4(mb)).toArray())
    }
    return out
  }

  // Only folds between the two edges can bring them together.
  const free = [...new Set(pairs.flatMap((p) => {
    const ca = chain(p.a.panel)
    const cb = chain(p.b.panel)
    return [...ca.filter((i) => !cb.includes(i)), ...cb.filter((i) => !ca.includes(i))]
  }))]
  const worst = (r: number[]) => Math.max(0, ...r.map(Math.abs))
  let r = miss(angles)
  const KEEP = 0.02 // pull towards the angles in the design, so nothing drifts without need
  for (let round = 0; round < 40 && free.length && worst(r) > 0.01; round++) {
    const n = free.length
    const J = free.map((id) => {
      const nudged = new Map(angles).set(id, angles.get(id)! + 0.01)
      return miss(nudged).map((v, i) => (v - r[i]) / 0.01)
    })
    const A = free.map((_, i) => free.map((__, j) => J[i].reduce((s, v, k) => s + v * J[j][k], 0) + (i === j ? KEEP + 1e-3 : 0)))
    const g = free.map((id, i) => -J[i].reduce((s, v, k) => s + v * r[k], 0) - (KEEP / (1 + round)) * (angles.get(id)! - folds.get(id)!))
    const step = solve(A, g, n)
    if (!step) break
    const biggest = Math.max(...step.map(Math.abs))
    const scale = biggest > 20 ? 20 / biggest : 1
    const next = new Map(angles)
    free.forEach((id, i) => next.set(id, Math.max(-180, Math.min(180, angles.get(id)! + step[i] * scale))))
    const rn = miss(next)
    free.forEach((id) => angles.set(id, next.get(id)!))
    r = rn
    if (biggest < 1e-4) break
  }

  const limit = 1.5 + thickness * 2
  const before = worst(miss(folds))
  const after = worst(r)
  if (after < before) for (const id of free) folds.set(id, Math.round(angles.get(id)! * 1000) / 1000)
  const final = after < before ? r : miss(folds)
  const say = (e: EdgeRef) => `the ${e.side} edge of ${placed.get(e.panel)!.spec.name}`
  pairs.forEach((p, i) => {
    const [la, lb] = [p.a, p.b].map((r) => dist(...edge(placed.get(r.panel)!.quad, r.side)))
    if (Math.abs(la - lb) > Math.max(3, Math.max(la, lb) * 0.05)) {
      problems.push(`${say(p.a)} is ${la.toFixed(0)} mm long, but ${say(p.b)}, which it should meet, is ${lb.toFixed(0)} mm.`.replace(/^t/, 'T'))
      return
    }
    const gap = Math.max(...[0, 1].map((k) => Math.hypot(...(final.slice(i * 6 + k * 3, i * 6 + k * 3 + 3) as [number, number, number]))))
    if (gap > limit) {
      problems.push(`When folded, ${say(p.a)} and ${say(p.b)} should meet, but they miss each other by ${gap.toFixed(gap < 10 ? 1 : 0)} mm.`)
    }
  })
}

/** Solves a small set of linear equations. */
function solve(A: number[][], b: number[], n: number): number[] | null {
  const m = A.map((row, i) => [...row, b[i]])
  for (let c = 0; c < n; c++) {
    let p = c
    for (let i = c + 1; i < n; i++) if (Math.abs(m[i][c]) > Math.abs(m[p][c])) p = i
    if (Math.abs(m[p][c]) < 1e-12) return null
    ;[m[c], m[p]] = [m[p], m[c]]
    for (let i = 0; i < n; i++) {
      if (i === c) continue
      const f = m[i][c] / m[c][c]
      for (let k = c; k <= n; k++) m[i][k] -= f * m[c][k]
    }
  }
  return m.map((row, i) => row[n] / row[i])
}
