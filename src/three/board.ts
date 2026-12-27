import * as THREE from 'three'
import type { Bounds } from '../dieline/geometry'
import type { Panel, Pt } from '../dieline/types'

/** One fold line as seen from one of the two panels it joins, in that panel's own frame (y up). */
export interface Bend {
  from: Pt
  /** Unit vector along the fold line, and one pointing into the panel. */
  along: Pt
  into: Pt
  length: number
  /** How far from the fold line the board starts to curve, in mm. */
  width: number
  /** Current fold in radians; positive folds away from the printed side. */
  angle: () => number
  /** How far the neighbour is drawn from its true plane. */
  neighbour: () => number
}

/** A panel as the board surface sees it. */
export interface Plate {
  panel: Panel
  origin: Pt
  bends: Bend[]
  /** How far the panel is drawn from its true plane, towards the printed side. */
  z: () => number
  /** Where the panel is now. */
  matrix: THREE.Matrix4
}

type Tri = [Pt, Pt, Pt]
/** Rows across half a fold. More would not be visible at this size. */
const ROWS = [1, 0.72, 0.46, 0.22]

const across = (b: Bend, p: Pt) => (p[0] - b.from[0]) * b.into[0] + (p[1] - b.from[1]) * b.into[1]
const down = (b: Bend, p: Pt) => (p[0] - b.from[0]) * b.along[0] + (p[1] - b.from[1]) * b.along[1]
const mix = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
const smooth = (t: number) => t * t * (3 - 2 * t)

/** Cuts triangles along the line where `side` is zero, so that corners exist wherever the board starts to curve. */
function split(tris: Tri[], side: (p: Pt) => number, near: (t: Tri) => boolean): Tri[] {
  const out: Tri[] = []
  for (const t of tris) {
    const d = t.map(side)
    if (!near(t) || Math.min(...d) > -1e-6 || Math.max(...d) < 1e-6) {
      out.push(t)
      continue
    }
    const plus: Pt[] = []
    const minus: Pt[] = []
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3
      if (d[i] >= -1e-6) plus.push(t[i])
      if (d[i] <= 1e-6) minus.push(t[i])
      if ((d[i] > 1e-6 && d[j] < -1e-6) || (d[i] < -1e-6 && d[j] > 1e-6)) {
        const p = mix(t[i], t[j], d[i] / (d[i] - d[j]))
        plus.push(p)
        minus.push(p)
      }
    }
    for (const poly of [plus, minus]) for (let i = 2; i < poly.length; i++) out.push([poly[0], poly[i - 1], poly[i]])
  }
  return out
}

/** Where the rounding of a fold fades out towards its ends, so that three panels still meet in one neat corner. */
const fade = (b: Bend) => Math.min(b.width * 1.1, b.length / 3)

interface Pull {
  bend: number
  /** Distance from the fold line, as a share of the bend's width. */
  s: number
  /** Width of the curve at this spot. */
  width: number
}

interface Mesh2 {
  points: Pt[]
  pulls: Pull[][]
  index: number[]
  /** Cut edges: pairs of points with the direction that points out of the board. */
  rims: { a: number; b: number; out: Pt }[]
}

/** The flat panel, divided finely enough near its folds to curve there. */
function mesh(plate: Plate): Mesh2 {
  const { panel, origin, bends } = plate
  const local = (p: Pt): Pt => [p[0] - origin[0], -p[1] - origin[1]]
  const outline = panel.poly.map(local)
  const holes = (panel.holes ?? []).map((h) => h.map(local))
  const shape = new THREE.Shape(outline.map((p) => new THREE.Vector2(...p)))
  for (const h of holes) shape.holes.push(new THREE.Path(h.map((p) => new THREE.Vector2(...p))))
  const flat = new THREE.ShapeGeometry(shape, 8)
  const pos = flat.attributes.position
  const idx = flat.index!
  const at = (i: number): Pt => [pos.getX(idx.getX(i)), pos.getY(idx.getX(i))]
  let tris: Tri[] = []
  for (let i = 0; i < idx.count; i += 3) tris.push([at(i), at(i + 1), at(i + 2)])
  flat.dispose()

  // Lines to divide along, with the area each of them matters in.
  const lines: { side: (p: Pt) => number; near: (t: Pt[]) => boolean }[] = []
  for (const b of bends) {
    const beside = (t: Pt[]) => Math.max(...t.map((p) => down(b, p))) > -1e-6 && Math.min(...t.map((p) => down(b, p))) < b.length + 1e-6
    const close = (t: Pt[]) => beside(t) && Math.min(...t.map((p) => across(b, p))) < b.width - 1e-6
    for (const r of ROWS) lines.push({ side: (p) => across(b, p) - b.width * r, near: beside })
    const f = fade(b)
    for (const d of [f * 0.3, f * 0.65, f]) for (const e of [d, b.length - d]) lines.push({ side: (p) => down(b, p) - e, near: close })
  }
  for (const l of lines) tris = split(tris, l.side, l.near)

  const points: Pt[] = []
  const index: number[] = []
  const known = new Map<string, number>()
  const id = (p: Pt) => {
    const key = `${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)}`
    let i = known.get(key)
    if (i === undefined) {
      i = points.push(p) - 1
      known.set(key, i)
    }
    return i
  }
  for (const t of tris) {
    const [a, b, c] = t.map(id)
    if (a !== b && b !== c && a !== c) index.push(a, b, c)
  }

  const onFold = (p: Pt) => bends.some((b) => Math.abs(across(b, p)) < 1e-3 && down(b, p) > -1e-3 && down(b, p) < b.length + 1e-3)
  const rims: Mesh2['rims'] = []
  for (const [k, ring] of [outline, ...holes].entries()) {
    const area = ring.reduce((sum, p, i) => sum + p[0] * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * p[1], 0)
    const turn = area > 0 === (k === 0) ? 1 : -1
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length]
      const len = Math.hypot(q[0] - p[0], q[1] - p[1])
      if (len < 1e-4) return
      const cuts = [0, 1]
      for (const l of lines) {
        const [d0, d1] = [l.side(p), l.side(q)]
        if (d0 * d1 < 0 && l.near([p, q])) cuts.push(d0 / (d0 - d1))
      }
      cuts.sort((a, b) => a - b)
      const out: Pt = [((q[1] - p[1]) / len) * turn, (-(q[0] - p[0]) / len) * turn]
      for (let j = 1; j < cuts.length; j++) {
        if (cuts[j] - cuts[j - 1] < 1e-5) continue
        const [a, b] = [mix(p, q, cuts[j - 1]), mix(p, q, cuts[j])]
        if (!onFold(mix(a, b, 0.5))) rims.push(turn > 0 ? { a: id(a), b: id(b), out } : { a: id(b), b: id(a), out })
      }
    })
  }

  const pulls = points.map((p) =>
    bends.flatMap((b, bend): Pull[] => {
      const s = Math.max(0, across(b, p)) / b.width
      const d = down(b, p)
      if (s >= 1 - 1e-6 || d < -1e-3 || d > b.length + 1e-3) return []
      return [{ bend, s, width: b.width * smooth(Math.min(1, Math.max(0, Math.min(d, b.length - d)) / fade(b))) }]
    }),
  )
  return { points, pulls, index, rims }
}

export interface BoardMaterials {
  outside: THREE.Material
  /** The printed side of glue flaps, which may have to stay free of ink. */
  glue: THREE.Material
  inside: THREE.Material
  /** The cut edge, where the core of the board shows. */
  edge: THREE.Material
}

export interface Board {
  meshes: THREE.Mesh[]
  /** Bends the surface to match the panels. Call it after they have moved. */
  update: () => void
  dispose: () => void
}

/**
 * The board of a folded product: printed side, plain side and cut edges, with rounded folds.
 * Everything is one surface per side, whatever the number of panels, which keeps drawing cheap.
 */
export function buildBoard(plates: Plate[], doc: Bounds, thickness: number, materials: BoardMaterials): Board {
  const parts = plates.map(mesh)
  const count = parts.reduce((n, p) => n + p.points.length, 0)
  const rims = parts.reduce((n, p) => n + p.rims.length, 0)
  const make = (n: number) => new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage) as THREE.BufferAttribute
  const uv = new Float32Array(count * 2)
  const index: number[] = []
  const flaps: number[] = []
  const first: number[] = []
  let base = 0
  for (const [k, part] of parts.entries()) {
    first.push(base)
    const { origin } = plates[k]
    part.points.forEach(([x, y], i) => {
      uv[(base + i) * 2] = (x + origin[0] - doc.minX) / (doc.maxX - doc.minX)
      uv[(base + i) * 2 + 1] = 1 - (-(y + origin[1]) - doc.minY) / (doc.maxY - doc.minY)
    })
    for (let i = 0; i < part.index.length; i += 3) {
      const t = part.index.slice(i, i + 3)
      // Ink runs on round the fold, so only the flat part of a glue flap is bare.
      const bare = plates[k].panel.kind === 'glue' && t.every((q) => part.pulls[q].length === 0)
      ;(bare ? flaps : index).push(...t.map((q) => base + q))
    }
    base += part.points.length
  }

  const surface = (index: number[]) => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', make(count))
    g.setAttribute('normal', make(count))
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    g.setIndex(index)
    return g
  }
  const outer = surface(index)
  const inner = surface([...index, ...flaps])
  const glue = surface(flaps)
  glue.setAttribute('position', outer.attributes.position)
  glue.setAttribute('normal', outer.attributes.normal)
  const edge = new THREE.BufferGeometry()
  edge.setAttribute('position', make(rims * 4))
  edge.setAttribute('normal', make(rims * 4))
  const edgeIndex: number[] = []
  for (let i = 0; i < rims; i++) edgeIndex.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3)
  edge.setIndex(edgeIndex)

  const out = outer.attributes.position.array as Float32Array
  const outN = outer.attributes.normal.array as Float32Array
  const inn = inner.attributes.position.array as Float32Array
  const rim = edge.attributes.position.array as Float32Array
  const rimN = edge.attributes.normal.array as Float32Array

  const update = () => {
    let r = 0
    for (const [k, part] of parts.entries()) {
      const plate = plates[k]
      const e = plate.matrix.elements
      const z = plate.z()
      const now = plate.bends.map((b) => {
        const angle = b.angle()
        return { half: Math.min(Math.abs(angle), Math.PI - 1e-3) / 2, sign: Math.sign(angle), meet: (z + b.neighbour()) / 2 }
      })
      for (let i = 0; i < part.points.length; i++) {
        let [x, y] = part.points[i]
        let h = 0
        let lift = z
        let nx = 0
        let ny = 0
        for (const pull of part.pulls[i]) {
          const b = plate.bends[pull.bend]
          const { half, sign, meet } = now[pull.bend]
          lift += (meet - z) * (1 - smooth(pull.s))
          const s = pull.s * b.width
          if (half < 1e-3 || s >= pull.width) continue
          const radius = pull.width / Math.tan(half)
          const phi = (1 - s / pull.width) * half
          const slide = pull.width - radius * Math.sin(phi) - s
          x += b.into[0] * slide
          y += b.into[1] * slide
          h -= sign * radius * (1 - Math.cos(phi))
          const lean = -sign * Math.tan(Math.min(phi, 1.5))
          nx += b.into[0] * lean
          ny += b.into[1] * lean
        }
        const l = 1 / Math.hypot(nx, ny, 1)
        nx *= l
        ny *= l
        const nz = l
        const wx = e[0] * nx + e[4] * ny + e[8] * nz
        const wy = e[1] * nx + e[5] * ny + e[9] * nz
        const wz = e[2] * nx + e[6] * ny + e[10] * nz
        const j = (first[k] + i) * 3
        out[j] = e[0] * x + e[4] * y + e[8] * h + e[12] + wx * lift
        out[j + 1] = e[1] * x + e[5] * y + e[9] * h + e[13] + wy * lift
        out[j + 2] = e[2] * x + e[6] * y + e[10] * h + e[14] + wz * lift
        outN[j] = wx
        outN[j + 1] = wy
        outN[j + 2] = wz
        inn[j] = out[j] - wx * thickness
        inn[j + 1] = out[j + 1] - wy * thickness
        inn[j + 2] = out[j + 2] - wz * thickness
      }
      for (const { a, b, out: o } of part.rims) {
        const n = [e[0] * o[0] + e[4] * o[1], e[1] * o[0] + e[5] * o[1], e[2] * o[0] + e[6] * o[1]]
        const [ja, jb] = [(first[k] + a) * 3, (first[k] + b) * 3]
        for (let c = 0; c < 3; c++) {
          rim[r + c] = out[ja + c]
          rim[r + 3 + c] = inn[ja + c]
          rim[r + 6 + c] = out[jb + c]
          rim[r + 9 + c] = inn[jb + c]
          for (let q = 0; q < 4; q++) rimN[r + q * 3 + c] = n[c]
        }
        r += 12
      }
    }
    for (const g of [outer, inner, edge, glue]) {
      g.attributes.position.needsUpdate = true
      g.attributes.normal.needsUpdate = true
      g.boundingBox = null
      g.boundingSphere = null
    }
  }
  // Both sides share their normals; the plain side is simply seen from behind.
  inner.setAttribute('normal', outer.attributes.normal)

  const meshes = [new THREE.Mesh(outer, materials.outside), new THREE.Mesh(inner, materials.inside), new THREE.Mesh(edge, materials.edge), new THREE.Mesh(glue, materials.glue)]
  for (const m of meshes) {
    m.castShadow = true
    m.frustumCulled = false
  }
  meshes[0].userData.lit = meshes[1].userData.lit = meshes[3].userData.lit = true
  return { meshes, update, dispose: () => [outer, inner, edge, glue].forEach((g) => g.dispose()) }
}
