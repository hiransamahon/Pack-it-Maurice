import * as THREE from 'three'
import type { Bounds } from '../dieline/geometry'
import { boundsOf, polyCentroid } from '../dieline/geometry'
import type { Dieline, Face, Panel, Piece, Pt } from '../dieline/types'
import { disturb } from './bake'
import { buildBoard, type Bend, type BoardMaterials, type Plate } from './board'
import { stackLayers, type Sheet } from './stacking'

/** Dieline is in mm with y down; 3D uses y up. */
const to3 = (p: Pt) => new THREE.Vector3(p[0], -p[1], 0)

interface Node extends Sheet {
  panel: Panel
  axis: THREE.Vector3
  /** Signed full fold angle in radians. */
  angle: number
  /** Which way round the hinge turns when the panel folds away from the printed side. */
  inwards: number
  /** How far it is folded right now, in radians. */
  now: number
  /** Where the panel is now, in mm. */
  matrix: THREE.Matrix4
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

/** How to turn a sheet that faces the camera so its printed side faces another way. */
const TURN: Record<Face, [number, number]> = {
  front: [0, 0],
  back: [0, 180],
  left: [0, -90],
  right: [0, 90],
  up: [-90, 0],
  down: [90, 0],
}

/** One separate sheet, which folds on its own and is then put in its place. */
interface Stand {
  piece: Piece
  group: THREE.Group
  turn: THREE.Quaternion
  /** Middle of the piece on the flat sheet. */
  flatX: number
}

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
  materials: BoardMaterials,
): BuiltModel {
  const byId = new Map(dieline.panels.map((p) => [p.id, p]))
  const nodes = new Map<string, Node>()
  const geometries: THREE.BufferGeometry[] = []
  const thickness = Math.max(dieline.thickness, 0.1)
  /** Space left between layers that lie on each other, so they never share a plane. */
  const AIR = 0.12
  const gap = thickness + AIR
  const filmMaterial = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    transparent: true,
    opacity: 0.12,
    roughness: 0.05,
    clearcoat: 1,
    side: THREE.DoubleSide,
    depthWrite: false,
  })

  const outer = new THREE.Group()
  // The panels' hinges move in a skeleton of their own; the board is then drawn round it.
  const skeleton = new THREE.Group()
  const films: { mesh: THREE.Mesh; node: Node }[] = []
  const roots = dieline.panels.filter((p) => !p.parent)
  const rootOf = (p: Panel): Panel => (p.parent ? rootOf(byId.get(p.parent)!) : p)
  const pieces: Piece[] = dieline.pieces ?? roots.slice(0, 1).map((r) => ({ root: r.id, face: 'front', lift: 0, shift: [0, 0], enters: 'above' }))
  const stands = pieces.map((piece): Stand => {
    const [rx, ry] = TURN[piece.face]
    const b = boundsOf(dieline.panels.filter((p) => rootOf(p).id === piece.root).map((p) => p.poly))
    const group = new THREE.Group()
    skeleton.add(group)
    return {
      piece,
      group,
      turn: new THREE.Quaternion().setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(rx), THREE.MathUtils.degToRad(ry), 0)),
      flatX: (b.minX + b.maxX) / 2,
    }
  })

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
    if (parentNode) parentNode.group.add(group)
    else {
      // The sheet turns about the middle of its root panel.
      group.position.sub(to3(polyCentroid(panel.poly)))
      stands.find((s) => s.piece.root === panel.id)?.group.add(group)
    }

    // A flap folded flat back on itself ends up facing the other way, so its layers stack the other way too.
    const offset = -(panel.layer ?? 0) * gap * (Math.abs(panel.fold ?? 90) > 135 ? -1 : 1)

    // Work out which way round the hinge has to turn so the panel folds away from the print side.
    let axis = new THREE.Vector3(1, 0, 0)
    let angle = 0
    let inwards = -1
    if (panel.hinge) {
      const a = to3(panel.hinge[0])
      const b = to3(panel.hinge[1])
      axis = b.clone().sub(a).normalize()
      const c = to3(polyCentroid(panel.poly)).sub(a)
      const s = new THREE.Vector3().crossVectors(axis, c).z
      inwards = -Math.sign(s || 1)
      angle = inwards * THREE.MathUtils.degToRad(panel.fold ?? 90)
    }
    const node: Node = {
      panel,
      group,
      axis,
      angle,
      inwards,
      now: 0,
      matrix: group.matrixWorld,
      kind: panel.kind,
      outline: panel.poly.map((p): Pt => [p[0] - origin.x, -p[1] - origin.y]),
      z: offset,
    }
    nodes.set(panel.id, node)

    // Windows get a clear plastic film just inside the board.
    for (const [i, hole] of (panel.holes ?? []).entries()) {
      if (panel.openHoles?.[i]) continue
      const geo = new THREE.ShapeGeometry(new THREE.Shape(hole.map((p) => new THREE.Vector2(p[0] - origin.x, -p[1] - origin.y))), 8)
      geometries.push(geo)
      const mesh = new THREE.Mesh(geo, filmMaterial)
      mesh.matrixAutoUpdate = false
      outer.add(mesh)
      films.push({ mesh, node })
    }
  }

  // Every fold is rounded, the more so the thicker the board. Small flaps get a tighter curve.
  const reach = (p: Panel, h: Panel['hinge']) => {
    const [a, b] = h!
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    return Math.max(...p.poly.map((q) => Math.abs((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0])) / len))
  }
  const plates = ordered.map((panel): Plate => {
    const o = origins.get(panel.id)!
    return { panel, origin: [o.x, o.y], bends: [], z: () => nodes.get(panel.id)!.z, matrix: nodes.get(panel.id)!.matrix }
  })
  for (const child of ordered) {
    if (!child.hinge || !child.parent) continue
    const parent = byId.get(child.parent)!
    const width = Math.min(Math.max(0.7, thickness * 1.5 + 0.3), reach(child, child.hinge) * 0.4, reach(parent, child.hinge) * 0.4)
    const node = nodes.get(child.id)!
    for (const [own, other] of [[child, parent], [parent, child]]) {
      const plate = plates[ordered.indexOf(own)]
      const [a, b] = child.hinge.map((p): Pt => [p[0] - plate.origin[0], -p[1] - plate.origin[1]])
      const length = Math.hypot(b[0] - a[0], b[1] - a[1])
      const along: Pt = [(b[0] - a[0]) / length, (b[1] - a[1]) / length]
      const c = polyCentroid(own.poly)
      const side = Math.sign(along[0] * (-c[1] - plate.origin[1] - a[1]) - along[1] * (c[0] - plate.origin[0] - a[0])) || 1
      const bend: Bend = { from: a, along, into: [-along[1] * side, along[0] * side], length, width, angle: () => node.now * node.inwards, neighbour: () => nodes.get(other.id)!.z }
      plate.bends.push(bend)
    }
  }
  const board = buildBoard(plates, doc, thickness, materials)
  outer.add(...board.meshes)

  const ramp = (p: number, from: number, to: number) => smooth(THREE.MathUtils.clamp((p - from) / (to - from), 0, 1))
  // With several sheets, each folds first and then they come together.
  const several = stands.length > 1
  const FOLDED_BY = several ? 0.6 : 1

  const rotate = (overall: number) => {
    const progress = Math.min(1, overall / FOLDED_BY)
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
      n.now = angle
      n.group.quaternion.setFromAxisAngle(n.axis, angle)
    }
    // Flat sheets stand up facing the camera, then lie down if that's how the product sits.
    for (const s of stands) s.group.quaternion.identity().slerp(s.turn, ramp(progress, 0, 0.45))
  }

  // Panels that lie flat against each other need a sensible order: a closing flap goes on the outside.
  for (const s of stands) {
    const mine = [...nodes.values()].filter((n) => rootOf(n.panel).id === s.piece.root)
    const pose = (progress: number) => {
      rotate(progress * FOLDED_BY)
      s.group.updateMatrixWorld(true)
    }
    // The root has no fold line of its own.
    const sheets = mine.map((n): Sheet => (n.panel.hinge ? n : { ...n, axis: null }))
    stackLayers(sheets, pose, { thickness, air: AIR }, 2 + thickness * 2)
    sheets.forEach((sheet, i) => (mine[i].z = sheet.z))
  }

  // Measure every step of the fold, so that the model always sits on the floor and stays centred.
  const STEPS = several ? 48 : 24
  const corner = new THREE.Vector3()
  const boxes = Array.from({ length: STEPS + 1 }, (_, i) => {
    rotate(i / STEPS)
    return stands.map((s) => {
      s.group.position.set(0, 0, 0)
      s.group.updateMatrixWorld(true)
      const box = new THREE.Box3()
      for (const n of nodes.values()) if (rootOf(n.panel).id === s.piece.root) for (const [x, y] of n.outline) box.expandByPoint(corner.set(x, y, n.z).applyMatrix4(n.matrix))
      return box
    })
  })
  const sizeOf = (b: THREE.Box3) => b.getSize(new THREE.Vector3())
  const finals = boxes[STEPS].map(sizeOf)

  /** Where the bottom centre of a sheet goes at some moment. */
  const spotOf = (k: number, p: number): THREE.Vector3 => {
    const main = stands[0]
    if (k === 0) return new THREE.Vector3(main.flatX, main.piece.lift, 0)
    const { piece, flatX } = stands[k]
    const end = new THREE.Vector3(main.flatX + piece.shift[0], piece.lift, piece.shift[1])
    const near = end.clone()
    if (piece.enters === 'above') near.y = Math.max(end.y, finals[0].y) + 12
    else if (piece.enters === 'front') near.z = finals[0].z / 2 + finals[k].z / 2 + 15
    else near.x = main.flatX + finals[0].x / 2 + finals[k].x / 2 + 15
    const over = ramp(p, 0.66, 0.84)
    const at = new THREE.Vector3(flatX, near.y * ramp(p, 0.56, 0.72), 0)
    at.x += (near.x - at.x) * over
    at.z += (near.z - at.z) * over
    return at.lerp(end, ramp(p, 0.84, 1))
  }

  const arrange = (i: number) => {
    const spots = stands.map((_, k) => {
      const b = boxes[i][k]
      const c = b.getCenter(new THREE.Vector3())
      return spotOf(k, i / STEPS).sub(new THREE.Vector3(c.x, b.min.y, c.z))
    })
    const all = new THREE.Box3()
    boxes[i].forEach((b, k) => all.union(b.clone().translate(spots[k])))
    const c = all.getCenter(new THREE.Vector3())
    const shift = new THREE.Vector3(-c.x, -all.min.y, -c.z)
    return { spots: spots.map((s) => s.add(shift)), size: sizeOf(all) }
  }
  const steps = boxes.map((_, i) => arrange(i))
  const size = steps[STEPS].size
  let last = -1
  const setFold = (progress: number) => {
    const p = THREE.MathUtils.clamp(progress, 0, 1)
    if (p === last) return
    last = p
    const x = p * STEPS
    const i = Math.min(STEPS - 1, Math.floor(x))
    rotate(p)
    stands.forEach((s, k) => s.group.position.lerpVectors(steps[i].spots[k], steps[i + 1].spots[k], x - i))
    skeleton.updateMatrixWorld(true)
    board.update()
    disturb()
    for (const f of films) f.mesh.matrix.copy(f.node.matrix).multiply(new THREE.Matrix4().makeTranslation(0, 0, f.node.z - thickness * 0.6))
  }
  setFold(1)

  return {
    object: outer,
    size,
    folded: extentOf(size),
    flat: extentOf(steps[0].size),
    setFold,
    dispose: () => {
      board.dispose()
      geometries.forEach((g) => g.dispose())
      filmMaterial.dispose()
    },
  }
}
