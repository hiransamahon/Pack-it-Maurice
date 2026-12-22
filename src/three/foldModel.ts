import * as THREE from 'three'
import type { Bounds } from '../dieline/geometry'
import { polyCentroid } from '../dieline/geometry'
import type { Dieline, Panel, Pt } from '../dieline/types'

/** Dieline is in mm with y down; 3D uses y up. */
const to3 = (p: Pt) => new THREE.Vector3(p[0], -p[1], 0)

interface Node {
  panel: Panel
  group: THREE.Group
  axis: THREE.Vector3
  /** Signed full fold angle in radians. */
  angle: number
}

/** A sphere round the product, in mm. Used to frame the camera. */
export interface Extent {
  center: THREE.Vector3
  radius: number
}

export interface BuiltModel {
  object: THREE.Group
  /** Size of the folded product in mm. */
  size: THREE.Vector3
  folded: Extent
  flat: Extent
  setFold: (progress: number) => void
  dispose: () => void
}

/** The model always stands on the floor, centred, so its size is enough to know its extent. */
export const extentOf = (size: THREE.Vector3): Extent => ({
  center: new THREE.Vector3(0, size.y / 2, 0),
  radius: size.length() / 2,
})

const TUCK_SQUEEZE = THREE.MathUtils.degToRad(25)

const smooth = (t: number) => t * t * (3 - 2 * t)

/**
 * Turns a flat dieline into a 3D object. Each panel is a group hinged to its parent, so
 * rotating the hinges folds the sheet into the box — which also gives us the fold animation.
 * The artwork texture covers the whole artboard (`doc`), so each panel shows the part of
 * the artwork that sits on top of it in Illustrator.
 */
export function buildFoldModel(
  dieline: Dieline,
  doc: Bounds,
  outside: THREE.Material,
  inside: THREE.Material,
): BuiltModel {
  const byId = new Map(dieline.panels.map((p) => [p.id, p]))
  const nodes = new Map<string, Node>()
  const geometries: THREE.BufferGeometry[] = []
  const docW = doc.maxX - doc.minX
  const docH = doc.maxY - doc.minY
  const gap = Math.max(dieline.thickness, 0.25)
  const filmMaterial = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    transparent: true,
    opacity: 0.12,
    roughness: 0.05,
    clearcoat: 1,
    side: THREE.DoubleSide,
    depthWrite: false,
  })

  const pivot = new THREE.Group() // folds happen inside this
  const outer = new THREE.Group() // centres the folded product on the floor
  outer.add(pivot)

  const origins = new Map<string, THREE.Vector3>()
  const originOf = (p: Panel) => (p.hinge ? to3(p.hinge[0]) : new THREE.Vector3())

  // Parents must be built before their children.
  const ordered: Panel[] = []
  const visit = (p: Panel) => {
    if (ordered.includes(p)) return
    if (p.parent) visit(byId.get(p.parent)!)
    ordered.push(p)
  }
  dieline.panels.forEach(visit)

  for (const panel of ordered) {
    const origin = originOf(panel)
    origins.set(panel.id, origin)
    const group = new THREE.Group()
    const parentNode = panel.parent ? nodes.get(panel.parent) : undefined
    const parentOrigin = panel.parent ? origins.get(panel.parent)! : new THREE.Vector3()
    group.position.copy(origin).sub(parentOrigin)
    ;(parentNode ? parentNode.group : pivot).add(group)

    // Panel surface, positioned relative to the hinge origin.
    const shape = new THREE.Shape(panel.poly.map((p) => new THREE.Vector2(p[0] - origin.x, -p[1] - origin.y)))
    for (const hole of panel.holes ?? [])
      shape.holes.push(new THREE.Path(hole.map((p) => new THREE.Vector2(p[0] - origin.x, -p[1] - origin.y))))
    const geo = new THREE.ShapeGeometry(shape, 8)
    const pos = geo.attributes.position
    const uv = geo.attributes.uv
    for (let i = 0; i < pos.count; i++) {
      const fx = pos.getX(i) + origin.x
      const fy = -(pos.getY(i) + origin.y)
      uv.setXY(i, (fx - doc.minX) / docW, 1 - (fy - doc.minY) / docH)
    }
    uv.needsUpdate = true
    geometries.push(geo)

    const front = new THREE.Mesh(geo, outside)
    const back = new THREE.Mesh(geo, inside)
    front.castShadow = back.castShadow = true
    front.receiveShadow = back.receiveShadow = true
    const offset = -(panel.layer ?? 0) * gap
    front.position.z = back.position.z = offset
    group.add(front, back)

    // Windows get a clear plastic film just inside the board.
    for (const hole of panel.holes ?? []) {
      const filmGeo = new THREE.ShapeGeometry(
        new THREE.Shape(hole.map((p) => new THREE.Vector2(p[0] - origin.x, -p[1] - origin.y))),
        8,
      )
      geometries.push(filmGeo)
      const film = new THREE.Mesh(filmGeo, filmMaterial)
      film.position.z = offset - gap * 0.6
      group.add(film)
    }

    // Work out which way round the hinge has to turn so the panel folds away from the print side.
    let axis = new THREE.Vector3(1, 0, 0)
    let angle = 0
    if (panel.hinge) {
      const a = to3(panel.hinge[0])
      const b = to3(panel.hinge[1])
      axis = b.clone().sub(a).normalize()
      const c = to3(polyCentroid(panel.poly)).sub(a)
      const s = new THREE.Vector3().crossVectors(axis, c).z
      angle = -Math.sign(s || 1) * THREE.MathUtils.degToRad(panel.fold ?? 90)
    }
    nodes.set(panel.id, { panel, group, axis, angle })
  }

  const rotate = (progress: number) => {
    const done = (n: Node) => {
      const [t0, t1] = n.panel.timing ?? [0, 1]
      return smooth(THREE.MathUtils.clamp((progress - t0) / Math.max(1e-3, t1 - t0), 0, 1))
    }
    for (const n of nodes.values()) {
      if (!n.panel.hinge) continue
      let angle = n.angle * done(n)
      // A tuck flap is squeezed inwards a little while its lid closes, so it slips inside the box.
      const lid = n.panel.kind === 'tuck' && n.panel.parent ? nodes.get(n.panel.parent) : undefined
      if (lid) angle += Math.sign(n.angle) * done(n) * Math.min(TUCK_SQUEEZE, Math.abs(lid.angle) * (1 - done(lid)))
      n.group.quaternion.setFromAxisAngle(n.axis, angle)
    }
  }

  // Measure the flat sheet and the folded product, so that at every step of the fold the
  // model sits on the floor and stays centred.
  const measure = (progress: number) => {
    rotate(progress)
    pivot.position.set(0, 0, 0)
    pivot.updateMatrixWorld(true)
    // Exact corners: the quick estimate is too big while flaps are at an angle, which would make the box float.
    return new THREE.Box3().setFromObject(pivot, true)
  }
  const flatBox = measure(0)
  const foldedBox = measure(1)
  const size = foldedBox.getSize(new THREE.Vector3())
  const place = (box: THREE.Box3) => {
    const c = box.getCenter(new THREE.Vector3())
    return new THREE.Vector3(-c.x, -box.min.y, -c.z)
  }
  // Where the sheet has to stand at each step of the fold. When flat, it stands upright facing the camera.
  const STEPS = 24
  const spots = Array.from({ length: STEPS + 1 }, (_, i) => place(measure(i / STEPS)))
  const setFold = (progress: number) => {
    const x = THREE.MathUtils.clamp(progress, 0, 1) * STEPS
    const i = Math.min(STEPS - 1, Math.floor(x))
    rotate(progress)
    pivot.position.lerpVectors(spots[i], spots[i + 1], x - i)
  }
  setFold(1)

  return {
    object: outer,
    size,
    folded: extentOf(size),
    flat: extentOf(flatBox.getSize(new THREE.Vector3())),
    setFold,
    dispose: () => {
      geometries.forEach((g) => g.dispose())
      filmMaterial.dispose()
    },
  }
}
