import * as THREE from 'three'
import type { Bounds } from '../dieline/geometry'
import type { WrapInfo } from '../dieline/types'
import { extentOf, type BuiltModel } from './foldModel'

type Profile = [number, number][] // [radius, height] pairs in mm

function bottleProfile(R: number, H: number): { body: Profile; cap: [number, number, number] } {
  const neck = Math.max(4, R * 0.34)
  const shoulderStart = H * 0.62
  const shoulderEnd = H * 0.82
  const body: Profile = [
    [0, 0],
    [R - 3, 0],
    [R, 3],
    [R, shoulderStart],
  ]
  for (let i = 1; i <= 12; i++) {
    const t = i / 12
    const e = 1 - Math.pow(1 - t, 2)
    body.push([R + (neck - R) * e, shoulderStart + (shoulderEnd - shoulderStart) * t])
  }
  body.push([neck, H * 0.9], [neck * 1.12, H * 0.9], [neck * 1.12, H * 0.93], [neck, H * 0.93], [neck, H * 0.97], [0, H * 0.97])
  return { body, cap: [neck * 1.18, H * 0.9, H] }
}

function jarProfile(R: number, H: number): { body: Profile; cap: [number, number, number] } {
  const lidStart = H * 0.84
  return {
    body: [
      [0, 0],
      [R - 4, 0],
      [R, 4],
      [R, lidStart - 4],
      [R * 0.93, lidStart],
      [R * 0.93, lidStart + 2],
      [0, lidStart + 2],
    ],
    cap: [R * 0.97, lidStart, H],
  }
}

function canProfile(R: number, H: number): { body: Profile; cap: null } {
  const neck = R * 0.86
  return {
    body: [
      [0, 1.5],
      [neck * 0.9, 1.5],
      [neck, 0],
      [R, R * 0.14],
      [R, H - R * 0.16],
      [neck, H - 1.5],
      [neck * 1.02, H],
      [neck * 0.92, H],
      [neck * 0.9, H - 2],
      [0, H - 2],
    ],
    cap: null,
  }
}

function containerMaterial(finish: string): THREE.Material {
  switch (finish) {
    case 'amber':
      return new THREE.MeshPhysicalMaterial({ color: '#a0521a', transmission: 0.85, roughness: 0.08, thickness: 3, ior: 1.5, attenuationColor: new THREE.Color('#6b2f05'), attenuationDistance: 25 })
    case 'frosted':
      return new THREE.MeshPhysicalMaterial({ color: '#f4f6f6', transmission: 0.9, roughness: 0.45, thickness: 3, ior: 1.5 })
    case 'white':
      return new THREE.MeshPhysicalMaterial({ color: '#f5f4f0', roughness: 0.35, clearcoat: 0.4 })
    case 'black':
      return new THREE.MeshStandardMaterial({ color: '#1d1d1f', roughness: 0.75 })
    case 'aluminium':
      return new THREE.MeshStandardMaterial({ color: '#d6d8dc', metalness: 1, roughness: 0.28 })
    default:
      return new THREE.MeshPhysicalMaterial({ color: '#ffffff', transmission: 0.95, roughness: 0.04, thickness: 3, ior: 1.5 })
  }
}

/** A bottle, jar or can with the label wrapped round its body. */
export function buildWrapModel(info: WrapInfo, doc: Bounds, outside: THREE.Material, inside: THREE.Material): BuiltModel {
  const R = info.diameter / 2
  const H = info.containerHeight
  const object = new THREE.Group()
  const geometries: THREE.BufferGeometry[] = []
  const materials: THREE.Material[] = []

  const shape =
    info.container === 'jar' ? jarProfile(R, H) : info.container === 'can' ? canProfile(R, H) : bottleProfile(R, H)
  const finish = info.container === 'can' && /clear|amber|frosted/.test(info.finish) ? 'aluminium' : info.finish
  const bodyMat = containerMaterial(finish)
  materials.push(bodyMat)
  const lathe = new THREE.LatheGeometry(
    shape.body.map(([r, y]) => new THREE.Vector2(r, y)),
    96,
  )
  geometries.push(lathe)
  const body = new THREE.Mesh(lathe, bodyMat)
  body.castShadow = true
  object.add(body)

  if (shape.cap) {
    const [cr, y0, y1] = shape.cap
    const capGeo = new THREE.CylinderGeometry(cr, cr, y1 - y0, 64)
    geometries.push(capGeo)
    const capMat = new THREE.MeshStandardMaterial({
      color: info.container === 'jar' ? '#c9a25b' : '#202022',
      metalness: info.container === 'jar' ? 0.9 : 0.1,
      roughness: info.container === 'jar' ? 0.3 : 0.6,
    })
    materials.push(capMat)
    const cap = new THREE.Mesh(capGeo, capMat)
    cap.position.y = (y0 + y1) / 2
    cap.castShadow = true
    object.add(cap)
  }

  // The label: an open cylinder whose seam is at the back and whose centre faces the camera.
  const labelH = Math.min(info.labelHeight, H)
  const labelR = R + 0.2
  const labelGeo = new THREE.CylinderGeometry(labelR, labelR, labelH, 160, 1, true, Math.PI, Math.PI * 2)
  const uv = labelGeo.attributes.uv
  const docW = doc.maxX - doc.minX
  const docH = doc.maxY - doc.minY
  for (let i = 0; i < uv.count; i++) {
    const fx = uv.getX(i) * info.wrapWidth
    const fy = (1 - uv.getY(i)) * labelH
    uv.setXY(i, (fx - doc.minX) / docW, 1 - (fy - doc.minY) / docH)
  }
  uv.needsUpdate = true
  geometries.push(labelGeo)
  const front = new THREE.Mesh(labelGeo, outside)
  const back = new THREE.Mesh(labelGeo, inside)
  front.position.y = back.position.y = info.labelBottom + labelH / 2
  front.castShadow = true
  front.userData.lit = true
  object.add(front, back)

  const size = new THREE.Vector3(info.diameter, H, info.diameter)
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
