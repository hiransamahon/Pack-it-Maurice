import { useThree, type ThreeEvent } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { useStore } from '../store'
import { BUMP } from '../surface/types'
import { S, viewerApi, type Controls } from '../three/camera'
import { disturb } from '../three/bake'
import { Packaging } from '../three/finish'
import type { BuiltModel } from '../three/foldModel'
import { productModel } from '../three/product'
import { useCast, type Actor, type Member } from './cast'
import { grainOf } from '../dieline/grain'

const FLOOR = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)

/** All packagings of a scene, standing together at their true sizes. They can be dragged over the floor. */
export function Family({ onSize }: { onSize: (v: THREE.Vector3) => void }) {
  const members = useStore((s) => s.scene) ?? []
  const actors = useCast((s) => s.actors)
  const chosen = useStore((s) => s.chosen)
  const view = useStore((s) => s.view)
  const all = useRef<THREE.Group>(null)
  const helpers = useRef<THREE.Group>(null)
  const [dragging, setDragging] = useState(false)
  const shown = members.filter((m) => actors[m.project])

  // The camera, the video studio and the pictures treat the whole group as one product.
  useEffect(() => {
    const group = all.current
    if (!group || dragging || !shown.length) return
    group.updateWorldMatrix(true, true)
    const box = new THREE.Box3().setFromObject(group, true)
    box.min.divideScalar(S)
    box.max.divideScalar(S)
    const size = box.getSize(new THREE.Vector3())
    const extent = { center: box.getCenter(new THREE.Vector3()), radius: size.length() / 2 }
    const built: BuiltModel = { object: group, size, folded: extent, flat: extent, setFold: () => {}, dispose: () => {} }
    viewerApi.built = built
    onSize(size)
    return () => {
      viewerApi.built = undefined
    }
  }, [shown.length, members, actors, dragging, onSize]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    viewerApi.helpers = helpers.current ?? undefined
    return () => {
      viewerApi.helpers = undefined
    }
  }, [])

  const picked = view === 'video' ? undefined : shown.find((m) => m.key === chosen)
  return (
    <>
      <group ref={all}>
        {shown.map((m) => (
          <Standing key={m.key} member={m} actor={actors[m.project]} onDrag={setDragging} />
        ))}
      </group>
      <group ref={helpers}>{picked && <TurnRing key={picked.key} member={picked} actor={actors[picked.project]} onDrag={setDragging} />}</group>
    </>
  )
}

const patch = (key: string, change: Partial<Member>) => {
  const { scene, set } = useStore.getState()
  if (scene) set({ scene: scene.map((m) => (m.key === key ? { ...m, ...change } : m)) })
}

/** Follows a finger or mouse over the floor, wherever it goes on the page, until it is let go. */
function useFloorDrag(onDrag: (on: boolean) => void) {
  const controls = useThree((s) => s.controls) as unknown as Controls | null
  const camera = useThree((s) => s.camera)
  const dom = useThree((s) => s.gl.domElement)
  return (e: ThreeEvent<PointerEvent>, move: (floor: THREE.Vector3) => void) => {
    e.stopPropagation()
    if (controls) controls.enabled = false
    const id = e.pointerId
    const ray = new THREE.Raycaster()
    const at = (x: number, y: number) => {
      const r = dom.getBoundingClientRect()
      ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2), camera)
      const p = ray.ray.intersectPlane(FLOOR, new THREE.Vector3())
      return p?.divideScalar(S) ?? null
    }
    let started = false
    const onMove = (m: PointerEvent) => {
      if (m.pointerId !== id) return
      const p = at(m.clientX, m.clientY)
      if (!p) return
      if (!started) {
        // A tap only selects; it takes a real movement to start dragging.
        if (Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 4) return
        started = true
        onDrag(true)
      }
      move(p)
    }
    const onUp = (m: PointerEvent) => {
      if (m.pointerId !== id) return
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      if (controls) controls.enabled = true
      if (started) onDrag(false)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return at(e.clientX, e.clientY)
  }
}

function Standing({ member: m, actor, onDrag }: { member: Member; actor: Actor; onDrag: (on: boolean) => void }) {
  const gl = useThree((s) => s.gl)
  const drag = useFloorDrag(onDrag)
  const { model, dispose } = useMemo(() => {
    const made = new Packaging(gl)
    const { styling, print, artwork, placement, pictures } = actor
    made.apply({ ...styling, print, artwork, placement, pictures, doc: actor.geom.doc, detail: 1024, flutes: grainOf(actor.geom.dieline, styling.grain, styling.paper)?.axis, bump: pictures[BUMP] ?? null })
    const model = productModel(actor.geom, styling.glueFree && artwork ? made.materials : made.inked)
    model.setFold(1)
    return { model, dispose: () => [model, made].forEach((x) => x.dispose()) }
  }, [actor, gl])
  useEffect(() => dispose, [dispose])
  // Neighbours shade each other, so the light changes whenever one of them moves, comes or goes.
  useEffect(() => (disturb(), disturb), [model, m.x, m.y, m.z, m.turn])

  return (
    <group
      position={[m.x * S, m.y * S, m.z * S]}
      rotation={[0, THREE.MathUtils.degToRad(m.turn), 0]}
      onPointerDown={(e) => {
        const { view, set } = useStore.getState()
        if (view === 'video' || e.button > 0) return
        set({ chosen: m.key })
        const from = drag(e, (p) => patch(m.key, { x: Math.round(m.x + p.x - grab.x), z: Math.round(m.z + p.z - grab.z) }))
        const grab = from ?? new THREE.Vector3(m.x, 0, m.z)
      }}
      onPointerOver={() => useStore.getState().view !== 'video' && (gl.domElement.style.cursor = 'move')}
      onPointerOut={() => (gl.domElement.style.cursor = '')}
    >
      <primitive object={model.object} scale={S} />
    </group>
  )
}

/** A ring on the floor round the chosen packaging. Dragging its knob turns the packaging. */
function TurnRing({ member: m, actor, onDrag }: { member: Member; actor: Actor; onDrag: (on: boolean) => void }) {
  const drag = useFloorDrag(onDrag)
  const gl = useThree((s) => s.gl)
  const r = (Math.hypot(actor.size.x, actor.size.z) / 2 + 12) * S
  const knob = Math.max(0.055, r * 0.1)
  const angle = THREE.MathUtils.degToRad(m.turn)
  return (
    <group position={[m.x * S, 0.002, m.z * S]} rotation={[0, angle, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[r, r + knob * 0.16, 72]} />
        <meshBasicMaterial color="#037ef3" transparent opacity={0.85} toneMapped={false} />
      </mesh>
      <mesh
        position={[0, knob * 0.5, r + knob * 0.08]}
        onPointerDown={(e) => {
          if (e.button > 0) return
          drag(e, (p) => {
            let turn = THREE.MathUtils.radToDeg(Math.atan2(p.x - m.x, p.z - m.z))
            const near = Math.round(turn / 45) * 45
            if (Math.abs(turn - near) < 3) turn = near
            patch(m.key, { turn: Math.round(turn) })
          })
        }}
        onPointerOver={() => (gl.domElement.style.cursor = 'grab')}
        onPointerOut={() => (gl.domElement.style.cursor = '')}
      >
        <sphereGeometry args={[knob, 24, 16]} />
        <meshBasicMaterial color="#037ef3" toneMapped={false} />
      </mesh>
    </group>
  )
}
