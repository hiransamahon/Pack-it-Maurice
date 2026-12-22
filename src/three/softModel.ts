import * as THREE from 'three'
import type { Bounds } from '../dieline/geometry'
import type { Pt, SoftInfo } from '../dieline/types'
import { pillowCurve } from '../design/soft'
import { extentOf, type BuiltModel } from './foldModel'

/** A point of a curved sheet: where it is in 3D (mm), and which spot of the flat sheet it is. */
type Spot = { at: [number, number, number]; flat: Pt }

/** Pouches and pillow boxes: curved sheets that carry the flat artwork. */
export function buildSoftModel(info: SoftInfo, doc: Bounds, outside: THREE.Material, inside: THREE.Material): BuiltModel {
  const object = new THREE.Group()
  const body = new THREE.Group()
  object.add(body)
  const geometries: THREE.BufferGeometry[] = []
  const docW = doc.maxX - doc.minX
  const docH = doc.maxY - doc.minY
  const uvOf = ([x, y]: Pt): [number, number] => [(x - doc.minX) / docW, 1 - (y - doc.minY) / docH]

  const show = (geo: THREE.BufferGeometry) => {
    geometries.push(geo)
    const front = new THREE.Mesh(geo, outside)
    const back = new THREE.Mesh(geo, inside)
    front.castShadow = back.castShadow = true
    front.receiveShadow = true
    body.add(front, back)
  }

  /** Builds a curved sheet from a grid. `turned` flips which side is printed. */
  const sheet = (cols: number, rows: number, spot: (u: number, v: number) => Spot, turned = false) => {
    const position: number[] = []
    const uv: number[] = []
    const index: number[] = []
    for (let i = 0; i <= cols; i++)
      for (let j = 0; j <= rows; j++) {
        const s = spot(i / cols, j / rows)
        position.push(...s.at)
        uv.push(...uvOf(s.flat))
      }
    for (let i = 0; i < cols; i++)
      for (let j = 0; j < rows; j++) {
        const a = i * (rows + 1) + j
        const b = a + rows + 1
        if (turned) index.push(a, b, a + 1, b, b + 1, a + 1)
        else index.push(a, a + 1, b, b, a + 1, b + 1)
      }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    geo.setIndex(index)
    geo.computeVertexNormals()
    show(geo)
  }

  if (info.style === 'pouch') pouch()
  else pillow()

  function pouch() {
    const { width: W, height: H, gusset, seal, topSeal, depth } = info
    const total = 2 * H + gusset
    const filled = H - topSeal
    const SKIN = 0.15 // keeps the two layers apart where they are sealed together
    /** Half the depth at a height (0 at the bottom, 1 at the top seal). */
    const half = (v: number) => (gusset ? (depth / 2) * (1 - v ** 1.8) * (1 + 0.25 * v) : (depth / 2) * Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, (v * H - seal) / (H - seal))))) ** 0.7)
    /** Bulge across the width: nothing at the side seals, most in the middle. */
    const lens = (x: number) => {
      const u = Math.min(1, Math.abs(x) / (W / 2 - seal))
      return (1 - u * u) ** 0.85
    }
    /** A full pouch pulls its sides in a little. */
    const pull = (v: number) => Math.max(0.78, 1 - (8 / 3) * (half(v) / W) ** 2)

    const wall = (dir: 1 | -1) => {
      sheet(
        64,
        40,
        (u, t) => {
          const v = 1 - t
          const x = (u - 0.5) * W
          const h = v * filled
          const flatY = H - h
          return { at: [x * pull(v), h, dir * (SKIN + half(v) * lens(x))], flat: [u * W, dir > 0 ? flatY : total - flatY] }
        },
        dir < 0,
      )
      // The top seal is flat, so it can carry the hanging hole and rounded corners.
      const r = info.radius
      const s = new THREE.Shape()
      s.moveTo(-W / 2, filled)
      s.lineTo(W / 2, filled)
      s.lineTo(W / 2, H - r)
      if (r) s.absarc(W / 2 - r, H - r, r, 0, Math.PI / 2, false)
      s.lineTo(-W / 2 + r, H)
      if (r) s.absarc(-W / 2 + r, H - r, r, Math.PI / 2, Math.PI, false)
      s.lineTo(-W / 2, filled)
      if (info.hole) s.holes.push(new THREE.Path(info.hole.map(([x, y]) => new THREE.Vector2(x - W / 2, H - y))))
      const geo = new THREE.ShapeGeometry(s, 10)
      const pos = geo.attributes.position
      const uv = geo.attributes.uv
      for (let i = 0; i < pos.count; i++) {
        const flatY = H - pos.getY(i)
        uv.setXY(i, ...uvOf([pos.getX(i) + W / 2, dir > 0 ? flatY : total - flatY]))
        pos.setZ(i, dir * SKIN)
      }
      if (dir < 0) {
        const idx = geo.index!
        for (let i = 0; i < idx.count; i += 3) {
          const keep = idx.getX(i)
          idx.setX(i, idx.getX(i + 1))
          idx.setX(i + 1, keep)
        }
        geo.computeVertexNormals()
      }
      show(geo)
    }
    wall(1)
    wall(-1)
    if (gusset)
      sheet(48, 12, (u, t) => {
        const x = (u - 0.5) * W
        const side = 1 - 2 * t
        const deep = half(0) * lens(x)
        return { at: [x * pull(0), deep * 0.35 * (1 - side * side), side * (deep + SKIN)], flat: [u * W, H + t * gusset] }
      })
  }

  function pillow() {
    const { width: W, height: L, depth: D, origin, sideways } = info
    const a = D / 2
    const pull = Math.max(0.75, 1 - (8 / 3) * (a / W) ** 2)
    // The builder may have turned the sheet a quarter; follow it.
    const flatAt = ([x, y]: Pt): Pt => (sideways ? [y, origin[1] - x] : [x, y])
    const SKIN = 0.2
    for (const dir of [1, -1] as const) {
      const x0 = dir > 0 ? 0 : W
      // Seen from behind, the back panel's left is the front's right.
      const flatX = (u: number) => x0 + (dir > 0 ? u : 1 - u) * W
      const bulge = (u: number) => pillowCurve(2 * u - 1)
      sheet(
        56,
        24,
        (u, t) => {
          const dip = a * bulge(u)
          const y = dip + t * (L - 2 * dip)
          return { at: [(u - 0.5) * W * pull, L - y, dir * (SKIN + a * bulge(u))], flat: flatAt([flatX(u), y]) }
        },
        dir < 0,
      )
      // End flaps: the front's lie outside, the back's tuck in behind them.
      for (const top of [true, false]) {
        const inset = dir > 0 ? 0 : 0.5
        sheet(
          56,
          6,
          (u, t) => {
            const dip = a * bulge(u)
            const y = dip * (1 - 2 * t) // from the crease out to the edge of the flap
            const h = L - dip - inset
            return { at: [(u - 0.5) * W * pull, top ? h : L - h, dir * a * bulge(u) * (1 - 2 * t)], flat: flatAt([flatX(u), top ? y : L - y]) }
          },
          top === dir > 0,
        )
      }
    }
    if (sideways) body.rotation.z = Math.PI / 2
  }

  body.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(object, true)
  const c = box.getCenter(new THREE.Vector3())
  body.position.set(-c.x, -box.min.y, -c.z)
  const size = box.getSize(new THREE.Vector3())
  return {
    object,
    size,
    folded: extentOf(size),
    flat: extentOf(size),
    setFold: () => {},
    dispose: () => geometries.forEach((g) => g.dispose()),
  }
}
