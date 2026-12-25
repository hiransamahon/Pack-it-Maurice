import * as THREE from 'three'
import type { RootState } from '@react-three/fiber'
import type { CamView } from '../video/timeline'
import { HALF_FOLD, type ProductInfo } from '../video/presets'
import { useStore } from '../store'
import type { BuiltModel } from './foldModel'

/** mm → scene units (1 unit = 10 cm), keeps three.js numbers in a comfortable range. */
export const S = 0.01

export interface Controls {
  enabled: boolean
  enableDamping: boolean
  target: THREE.Vector3
  update: () => void
}

/** The live 3D view, for code outside the React tree (image capture, video studio, video export). */
export const viewerApi: {
  get?: () => RootState
  built?: BuiltModel
  resetView?: () => void
  /** Handles drawn in the 3D view, which must not show up in pictures. */
  helpers?: THREE.Object3D
  /** Finishes the soft light at once, instead of over the next few frames. */
  settle?: () => void
  /** While this time (performance.now) is in the future, the camera follows the folding product. */
  followUntil: number
} = { followUntil: 0 }

/** Distance at which a sphere of this radius fits the frame, with a little room to spare. */
export function fitDistance(radius: number, fov: number, aspect: number) {
  const vHalf = THREE.MathUtils.degToRad(fov / 2)
  const hHalf = Math.atan(Math.tan(vHalf) * aspect)
  return (radius / Math.sin(Math.min(vHalf, hHalf))) * 1.08
}

/**
 * The closest distance from which a whole box can be seen. `across` and `up` are the slopes of the view's edges,
 * so this fits wide and tall groups equally well.
 */
export function snugDistance(box: THREE.Box3, target: THREE.Vector3, dir: THREE.Vector3, across: number, up: number): number {
  const right = new THREE.Vector3(0, 1, 0).cross(dir).normalize()
  const above = dir.clone().cross(right)
  let far = 0
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z]) {
        const p = new THREE.Vector3(x, y, z).sub(target)
        far = Math.max(far, Math.max(Math.abs(p.dot(right)) / across, Math.abs(p.dot(above)) / up) + p.dot(dir))
      }
  return far
}

function withoutHelpers(draw: () => void) {
  const { helpers } = viewerApi
  if (helpers) helpers.visible = false
  draw()
  if (helpers) helpers.visible = true
}

export async function captureImage(scale = 2): Promise<Blob> {
  const state = viewerApi.get?.()
  if (!state) throw new Error('3D view is not ready')
  const { gl, scene, camera } = state
  const prev = gl.getPixelRatio()
  viewerApi.settle?.()
  gl.setPixelRatio(prev * scale)
  withoutHelpers(() => gl.render(scene, camera))
  const blob = await new Promise<Blob>((res) => gl.domElement.toBlob((b) => res(b!), 'image/png'))
  gl.setPixelRatio(prev)
  gl.render(scene, camera)
  return blob
}

/** A small picture of the product from its best side, for the home screen. */
export async function takePicture(width = 480, height = 360): Promise<Blob | null> {
  const state = viewerApi.get?.()
  const built = viewerApi.built
  if (!state || !built) return null
  const { gl, scene, camera, size } = state
  const { fold, backdrop } = useStore.getState()
  const cam = (camera as THREE.PerspectiveCamera).clone()
  const out = document.createElement('canvas')
  out.width = width
  out.height = height
  const ctx = out.getContext('2d')!
  ctx.fillStyle = backdrop === 'transparent' ? '#ffffff' : backdrop
  ctx.fillRect(0, 0, width, height)
  ctx.imageSmoothingQuality = 'high'
  const dpr = gl.getPixelRatio()
  // Everything happens within one frame, so the camera is never seen to jump.
  gl.setPixelRatio(Math.min(2, (height * 1.5) / Math.min(size.width, size.height)))
  built.setFold(1)
  viewerApi.settle?.()
  if (placeCamera(cam, { az: useStore.getState().scene ? 0.27 : useStore.getState().templateId === 'wrap-label' ? 0.12 : 0.574, polar: 1.27, zoom: 1, target: [0, 0, 0], fold: 1 })) {
    if (useStore.getState().scene) {
      const box = new THREE.Box3().setFromObject(built.object, true)
      const target = box.getCenter(new THREE.Vector3())
      const dir = cam.position.clone().sub(target).normalize()
      const edge = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * Math.min(1, cam.aspect)
      cam.position.copy(target).addScaledVector(dir, snugDistance(box, target, dir, Math.min(edge * Math.max(1, cam.aspect), (edge * width) / height) * 0.86, edge * 0.86))
      cam.lookAt(target)
    }
    withoutHelpers(() => gl.render(scene, cam))
    // The product fills the middle of the view, whatever the view's shape.
    const { width: w, height: h } = gl.domElement
    const side = Math.min(w, h)
    const wide = Math.min(w, (side * width) / height)
    const drawn = (wide / side) * height
    ctx.drawImage(gl.domElement, (w - wide) / 2, (h - side) / 2, wide, side, (width - drawn) / 2, 0, drawn, height)
  }
  gl.setPixelRatio(dpr)
  built.setFold(fold)
  gl.render(scene, camera)
  return new Promise((ok) => out.toBlob(ok, 'image/jpeg', 0.85))
}

function parts() {
  const state = viewerApi.get?.()
  const built = viewerApi.built
  if (!state || !built) return null
  return {
    camera: state.camera as THREE.PerspectiveCamera,
    controls: state.controls as unknown as Controls | null,
    center: built.folded.center.clone().multiplyScalar(S),
    radius: built.folded.radius * S,
  }
}

/** The current camera position, described relative to the product. */
export function readView(fold: number): CamView | null {
  const p = parts()
  if (!p?.controls) return null
  const offset = p.camera.position.clone().sub(p.controls.target)
  const dist = offset.length()
  const t = p.controls.target.clone().sub(p.center).divideScalar(p.radius)
  return {
    az: Math.atan2(offset.x, offset.z),
    polar: Math.acos(THREE.MathUtils.clamp(offset.y / dist, -1, 1)),
    zoom: dist / fitDistance(p.radius, p.camera.fov, p.camera.aspect),
    target: [t.x, t.y, t.z],
    fold,
  }
}

/** Points a camera at the product as described by `view`. */
export function placeCamera(camera: THREE.PerspectiveCamera, view: CamView): THREE.Vector3 | null {
  const p = parts()
  if (!p) return null
  const dist = view.zoom * fitDistance(p.radius, camera.fov, camera.aspect)
  const target = new THREE.Vector3(...view.target).multiplyScalar(p.radius).add(p.center)
  const s = Math.sin(view.polar)
  camera.position.set(s * Math.sin(view.az), Math.cos(view.polar), s * Math.cos(view.az)).multiplyScalar(dist).add(target)
  camera.lookAt(target)
  return target
}

/**
 * Moves the camera with `place` (which returns what it now looks at) and brings the mouse controls along.
 * First uses up any leftover glide from the last mouse drag, or it would nudge the new position.
 */
export function moveControls(controls: Controls, place: () => THREE.Vector3) {
  const damping = controls.enableDamping
  controls.enableDamping = false
  controls.update()
  controls.target.copy(place())
  controls.update()
  controls.enableDamping = damping
}

/** Moves the on-screen camera (and the mouse controls with it). */
export function applyCamera(view: CamView) {
  const p = parts()
  if (!p) return
  if (p.controls) moveControls(p.controls, () => placeCamera(p.camera, view)!)
  else placeCamera(p.camera, view)
}

export function productInfo(): ProductInfo {
  const b = viewerApi.built
  const still = { zoom: 1, lift: 0 }
  if (!b) return { foldable: false, flat: still, half: still }
  // Mid-fold the flaps stick out further than in either end position, so measure that moment too.
  const at = (fold: number) => {
    b.setFold(fold)
    b.object.updateWorldMatrix(true, true)
    const s = new THREE.Box3().setFromObject(b.object, true).getBoundingSphere(new THREE.Sphere())
    return { zoom: s.radius / S / b.folded.radius, lift: (s.center.y / S - b.folded.center.y) / b.folded.radius }
  }
  const half = at(HALF_FOLD)
  // The camera closes in a little faster than the sheet folds, so allow for the moments just before too.
  half.zoom = Math.max(half.zoom, at(0.3).zoom, at(0.45).zoom) * 1.1
  const info = { foldable: b.flat.radius > b.folded.radius * 1.01, flat: at(0), half }
  b.setFold(useStore.getState().fold)
  return info
}
