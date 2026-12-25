import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { ContactShadows, OrbitControls } from '@react-three/drei'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { composeArtwork, sharpSide, type Placement } from '../artwork/placement'
import type { DielineGeometry } from '../dieline/geometry'
import { isDark, useStore } from '../store'
import { usePlay } from '../video/store'
import { VideoDriver } from '../video/VideoDriver'
import { useCast } from '../scene/cast'
import { Family } from '../scene/Family'
import type { BuiltModel } from './foldModel'
import { productModel } from './product'
import { fitDistance, snugDistance, moveControls, S, viewerApi, type Controls } from './camera'
import { edgeMaterial, insideMaterial, outsideMaterial } from './finish'
import { Lights, LIGHTING } from './Lights'
import { BOARD, placeholderCanvas } from './textures'

/** The placement, but at most a few times a second while a handle is dragged, so the 3D view keeps up. */
function usePlacement(): { placement: Placement | null; rough: boolean } {
  const placement = useStore((s) => s.placement)
  const adjusting = useStore((s) => s.adjusting)
  const [shown, setShown] = useState({ placement, rough: false })
  const last = useRef(0)
  useEffect(() => {
    if (!adjusting) return setShown((now) => (now.placement === placement && !now.rough ? now : { placement, rough: false }))
    const wait = Math.max(0, last.current + 140 - performance.now())
    const timer = setTimeout(() => {
      last.current = performance.now()
      setShown((now) => (now.placement === placement ? now : { placement, rough: true }))
    }, wait)
    return () => clearTimeout(timer)
  }, [placement, adjusting])
  return shown
}

function useMaterials(geom: DielineGeometry) {
  const look = useStore((s) => s.look)
  const finish = useStore((s) => s.finish)
  const artwork = useStore((s) => s.artwork)
  const foilMask = useStore((s) => s.foilMask)
  const foil = useStore((s) => s.foilStyle)
  const relief = useStore((s) => s.relief)
  const gl = useThree((s) => s.gl)

  const { placement, rough } = usePlacement()

  const base = useMemo(() => {
    if (!artwork) return placeholderCanvas(geom, look)
    if (!placement && artwork.opaque) return artwork.canvas
    // Wherever the artwork doesn't reach or is see-through, the board shows.
    const board = (look === 'kraft' ? BOARD.kraft : BOARD.white).outside
    return composeArtwork(artwork.canvas, placement, geom.doc, board, rough ? 1024 : sharpSide(artwork, placement, geom.doc))
  }, [artwork, geom, look, placement, rough])
  const mask = useMemo(() => {
    if (!foilMask) return null
    // A foil layer drawn for this artwork moves along with it.
    const together = artwork && Math.abs(foilMask.width / foilMask.height / (artwork.width / artwork.height) - 1) < 0.02
    return placement && together ? composeArtwork(foilMask.canvas, placement, geom.doc, null, rough ? 1024 : 2048) : foilMask.canvas
  }, [foilMask, artwork, placement, geom, rough])
  const outside = useMemo(
    () => outsideMaterial({ base, finish, mask, foil, relief, anisotropy: gl.capabilities.getMaxAnisotropy() }),
    [base, finish, mask, foil, relief, gl],
  )
  const inside = useMemo(() => insideMaterial(look), [look])
  const edge = useMemo(() => edgeMaterial(look), [look])

  useEffect(() => () => outside.dispose(), [outside])
  useEffect(() => () => inside.dispose(), [inside])
  useEffect(() => () => edge.dispose(), [edge])
  return useMemo(() => ({ outside: outside.material, inside, edge }), [outside, inside, edge])
}

function Product({ geom, onSize }: { geom: DielineGeometry; onSize: (v: THREE.Vector3) => void }) {
  const materials = useMaterials(geom)
  const fold = useStore((s) => s.fold)

  const model: BuiltModel = useMemo(() => productModel(geom, materials), [geom, materials])

  useEffect(() => () => model.dispose(), [model])
  useEffect(() => model.setFold(fold), [model, fold])
  useEffect(() => {
    viewerApi.built = model
    onSize(model.size)
    return () => {
      viewerApi.built = undefined
    }
  }, [model, onSize])

  return <primitive object={model.object} scale={S} />
}

/** Three-quarter view for boxes; labels are viewed nearly head-on so the front reads. */
const BOX_DIR = new THREE.Vector3(0.55, 0.32, 0.85).normalize()
/** Scenes are seen a little more from the front, so nothing hides behind its neighbour. */
const SCENE_DIR = new THREE.Vector3(0.28, 0.3, 1).normalize()
const LABEL_DIR = new THREE.Vector3(0.12, 0.2, 1).normalize()

/** Where the camera should be to fit the model's current shape, looking from `dir`. */
function framing(camera: THREE.PerspectiveCamera, dir: THREE.Vector3) {
  const obj = viewerApi.built?.object
  if (!obj) return null
  const box = new THREE.Box3().setFromObject(obj, true)
  const { view, scene } = useStore.getState()
  if (scene && view !== 'video') {
    // Leaves room below for the turning ring and the hint.
    const target = box.getCenter(new THREE.Vector3())
    const up = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
    const dist = snugDistance(box, target, dir, up * camera.aspect * 0.8, up * 0.72)
    target.y -= (box.max.y - box.min.y) * 0.04
    return { target, position: target.clone().addScaledVector(dir, dist) }
  }
  const sphere = box.getBoundingSphere(new THREE.Sphere())
  let dist = fitDistance(sphere.radius, camera.fov, camera.aspect)
  if (view !== 'video') {
    // Sit a little higher and further back, clear of the fold slider at the bottom.
    dist *= 1.12
    sphere.center.y -= sphere.radius * 0.12
  }
  return { target: sphere.center, position: sphere.center.clone().addScaledVector(dir, dist) }
}

/** Frames the camera on the product when its shape changes, and follows it while it folds. */
function CameraRig({ from, fitKey }: { from: THREE.Vector3; fitKey: string }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const controls = useThree((s) => s.controls) as unknown as Controls | null
  const get = useThree((s) => s.get)
  const canvasSize = useThree((s) => s.size)

  const reset = useRef<() => void>(() => {})
  reset.current = () => {
    const f = framing(camera, from)
    if (!f) return
    const place = () => (camera.position.copy(f.position), f.target)
    if (controls) moveControls(controls, place)
    else camera.lookAt(place())
  }

  useEffect(() => {
    reset.current()
  }, [fitKey, from, controls]) // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the product the same relative size when the view changes shape (e.g. switching to a vertical video).
  const lastAspect = useRef(0)
  useEffect(() => {
    const aspect = canvasSize.width / Math.max(1, canvasSize.height)
    const before = lastAspect.current
    lastAspect.current = aspect
    if (!before || !controls || usePlay.getState().exporting || Math.abs(aspect / before - 1) < 1e-3) return
    const ratio = fitDistance(1, camera.fov, aspect) / fitDistance(1, camera.fov, before)
    camera.position.sub(controls.target).multiplyScalar(ratio).add(controls.target)
    controls.update()
  }, [canvasSize, camera, controls])

  // While the box is (un)folding, glide the camera so the whole sheet stays in view.
  // In the video studio the camera belongs to the timeline, so it only follows when asked to.
  const following = useRef(false)
  useFrame((_, dt) => {
    const { fold, playing, view } = useStore.getState()
    const { playing: videoPlaying, exporting, recording } = usePlay.getState()
    if (videoPlaying || exporting || recording === 'on') return
    const active = playing || (view === 'video' ? performance.now() < viewerApi.followUntil : fold < 0.999)
    if (!active && (!following.current || view === 'video')) return
    following.current = active
    if (!controls) return
    const dir = camera.position.clone().sub(controls.target).normalize()
    const f = framing(camera, dir)
    if (!f) return
    const k = 1 - Math.exp(-dt * 5)
    controls.target.lerp(f.target, k)
    camera.position.lerp(f.position, k)
    controls.update()
  })

  useEffect(() => {
    viewerApi.get = get
    viewerApi.resetView = () => reset.current()
  }, [get])

  return null
}

/** Plays the fold animation. */
function FoldPlayer() {
  useFrame((_, dt) => {
    const s = useStore.getState()
    if (!s.playing || usePlay.getState().exporting) return
    const next = s.fold + dt / 3.5
    if (next >= 1) s.set({ fold: 1, playing: false })
    else s.set({ fold: next })
  })
  return null
}

/** The 3D view: one packaging (`geom`), or all those in the open scene (`family`). */
function Viewer({ geom, family }: { geom?: DielineGeometry; family?: boolean }) {
  const backdrop = useStore((s) => s.backdrop)
  const lighting = useStore((s) => s.lighting)
  const exporting = usePlay((s) => s.exporting !== null)
  // Videos can't be see-through, so a transparent background becomes white while exporting.
  const bg = backdrop === 'transparent' ? (exporting ? '#ffffff' : null) : backdrop
  const [size, setSize] = useState(() => new THREE.Vector3(100, 100, 100))
  const onSize = useCallback(
    (v: THREE.Vector3) => setSize((prev) => (prev.distanceTo(v) > 0.5 ? v.clone() : prev)),
    [],
  )
  const floorSize = useMemo(() => {
    if (!geom) return Math.max(size.x, size.z) * S * 1.8 + 2
    return Math.max(geom.flat.width, geom.flat.height) * S * 2 + 2
  }, [geom, size])

  // In a scene the camera stays put while things are moved about, and only steps back when something is added.
  const standing = useStore((s) => s.scene)
  const actors = useCast((s) => s.actors)
  const fitKey = family ? `scene ${standing?.filter((m) => actors[m.project]).length}` : `${Math.round(size.x)}|${Math.round(size.y)}|${Math.round(size.z)}`

  return (
    <Canvas
      shadows
      dpr={[1, 2]}
      frameloop={exporting ? 'never' : 'always'}
      camera={{ fov: 30, near: 0.01, far: 200, position: [2, 1.5, 3] }}
      gl={{ preserveDrawingBuffer: true, antialias: true, alpha: true, toneMapping: THREE.NeutralToneMapping }}
    >
      {bg && <color attach="background" args={[bg]} />}
      <Lights preset={lighting} />
      {geom && <Product geom={geom} onSize={onSize} />}
      {family && <Family onSize={onSize} />}
      <ContactShadows
        position={[0, 0, 0]}
        scale={floorSize}
        opacity={Math.min(0.85, LIGHTING[lighting].ground * (isDark(backdrop) ? 1.5 : 1))}
        blur={2.4}
        far={3}
        resolution={1024}
      />
      <OrbitControls
        makeDefault
        enabled={!exporting}
        enableDamping
        dampingFactor={0.08}
        minDistance={0.15}
        maxDistance={40}
        maxPolarAngle={Math.PI * 0.95}
        onStart={() => usePlay.getState().playing && usePlay.setState({ playing: false })}
      />
      <CameraRig fitKey={fitKey} from={family ? SCENE_DIR : geom?.dieline.mode === 'fold' ? BOX_DIR : LABEL_DIR} />
      <FoldPlayer />
      <VideoDriver />
    </Canvas>
  )
}

export default memo(Viewer)
