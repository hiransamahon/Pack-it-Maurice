import * as THREE from 'three'
import type { Bounds } from '../dieline/geometry'
import type { Pt, RoundInfo, RoundLabel } from '../dieline/types'
import { extentOf, type BuiltModel } from './foldModel'

function partMaterial(material: string, color: string): THREE.Material {
  switch (material) {
    case 'glass':
      return new THREE.MeshPhysicalMaterial({ color, transmission: 0.95, roughness: 0.04, thickness: 3, ior: 1.5 })
    case 'frosted':
      return new THREE.MeshPhysicalMaterial({ color, transmission: 0.9, roughness: 0.45, thickness: 3, ior: 1.5 })
    case 'metal':
      return new THREE.MeshStandardMaterial({ color, metalness: 1, roughness: 0.28 })
    case 'matte':
      return new THREE.MeshStandardMaterial({ color, roughness: 0.8 })
    case 'wood':
      return new THREE.MeshStandardMaterial({ color, roughness: 0.65 })
    case 'cork':
    case 'paper':
      return new THREE.MeshStandardMaterial({ color, roughness: 0.95 })
    default:
      return new THREE.MeshPhysicalMaterial({ color, roughness: 0.35, clearcoat: 0.4 })
  }
}

/** Wraps a flat label onto its container. The label is never stretched, so artwork keeps its true size. */
function labelGeometry(l: RoundLabel, doc: Bounds): THREE.BufferGeometry {
  const slant = Math.hypot(l.rise, l.r1 - l.r0)
  const sin = Math.abs(l.r1 - l.r0) / slant
  const straight = sin < 1e-3
  const up = l.r1 > l.r0
  const near = straight ? 0 : Math.min(l.r0, l.r1) / sin
  const middle = near + slant / 2
  const LIFT = 0.25

  /** Flat position relative to the label's centre → angle round the container and share of the way up it. */
  const wrap = ([x, y]: Pt): [number, number] => {
    if (straight) return [x / l.r0, 0.5 - y / slant]
    const dy = up ? middle - y : middle + y
    const share = (Math.hypot(x, dy) - near) / slant
    return [Math.atan2(x, dy) / sin, up ? share : 1 - share]
  }
  /** The reverse, for labels that go all the way round. */
  const unwrap = (angle: number, share: number): Pt => {
    if (straight) return [angle * l.r0, (0.5 - share) * slant]
    const radius = near + (up ? share : 1 - share) * slant
    const a = angle * sin
    return [radius * Math.sin(a), up ? middle - radius * Math.cos(a) : radius * Math.cos(a) - middle]
  }

  const position: number[] = []
  const uv: number[] = []
  const index: number[] = []
  const add = (flat: Pt) => {
    const [angle, share] = wrap(flat)
    const r = l.r0 + (l.r1 - l.r0) * share + LIFT
    const a = angle + l.facing
    position.push(r * Math.sin(a), l.bottom + l.rise * share, r * Math.cos(a))
    uv.push((flat[0] + l.centre[0] - doc.minX) / (doc.maxX - doc.minX), 1 - (flat[1] + l.centre[1] - doc.minY) / (doc.maxY - doc.minY))
  }

  const COLS = l.full ? 160 : 72
  const ROWS = straight ? 1 : 12
  const outline = l.poly.map(([x, y]): Pt => [x - l.centre[0], y - l.centre[1]])
  const xs = outline.map((p) => p[0])
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)]
  /** Top and bottom of the (convex) label shape at x. */
  const span = (x: number): [number, number] => {
    let lo = Infinity
    let hi = -Infinity
    outline.forEach((p, i) => {
      const q = outline[(i + 1) % outline.length]
      if ((p[0] - x) * (q[0] - x) > 1e-9) return
      const t = Math.abs(q[0] - p[0]) < 1e-9 ? 0 : (x - p[0]) / (q[0] - p[0])
      for (const y of Math.abs(q[0] - p[0]) < 1e-9 ? [p[1], q[1]] : [p[1] + (q[1] - p[1]) * t]) {
        lo = Math.min(lo, y)
        hi = Math.max(hi, y)
      }
    })
    return [lo, hi]
  }
  for (let i = 0; i <= COLS; i++) {
    if (l.full) {
      for (let j = 0; j <= ROWS; j++) add(unwrap(((i / COLS) * 2 - 1) * Math.PI, 1 - j / ROWS))
    } else {
      // Columns bunch up at the ends, where rounded corners need them.
      const x = (x0 + x1) / 2 - ((x1 - x0) / 2) * Math.cos((i / COLS) * Math.PI) * 0.99999
      const [lo, hi] = span(x)
      for (let j = 0; j <= ROWS; j++) add([x, lo + ((hi - lo) * j) / ROWS])
    }
  }
  for (let i = 0; i < COLS; i++)
    for (let j = 0; j < ROWS; j++) {
      const a = i * (ROWS + 1) + j
      const b = a + ROWS + 1
      index.push(a, a + 1, b, b, a + 1, b + 1)
    }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geo.setIndex(index)
  geo.computeVertexNormals()
  return geo
}

/** Bottles, jars, cups and other turned shapes, with their labels. */
export function buildRoundModel(info: RoundInfo, doc: Bounds, outside: THREE.Material, inside: THREE.Material): BuiltModel {
  const object = new THREE.Group()
  const geometries: THREE.BufferGeometry[] = []
  const materials: THREE.Material[] = []
  const lathe = (profile: Pt[], material: THREE.Material) => {
    const geo = new THREE.LatheGeometry(profile.map(([r, h]) => new THREE.Vector2(r, h)), 96)
    geometries.push(geo)
    materials.push(material)
    const mesh = new THREE.Mesh(geo, material)
    mesh.castShadow = true
    object.add(mesh)
  }
  for (const p of info.parts) lathe(p.profile, partMaterial(p.material, p.color))
  if (info.fill) lathe(info.fill.profile, new THREE.MeshPhysicalMaterial({ color: info.fill.color, roughness: 0.25, clearcoat: 0.3 }))

  for (const l of info.labels) {
    const geo = labelGeometry(l, doc)
    geometries.push(geo)
    const front = new THREE.Mesh(geo, outside)
    front.castShadow = true
    front.userData.lit = true
    object.add(front, new THREE.Mesh(geo, inside))
  }

  // Stand it on the floor, even if the recipe starts above or below zero.
  const box = new THREE.Box3().setFromObject(object, true)
  object.children.forEach((c) => (c.position.y = -box.min.y))
  const size = box.getSize(new THREE.Vector3())
  return {
    object,
    size,
    folded: extentOf(size),
    flat: extentOf(size),
    setFold: () => {},
    dispose: () => {
      geometries.forEach((g) => g.dispose())
      materials.forEach((m) => m.dispose())
    },
  }
}
