import { Environment, Lightformer } from '@react-three/drei'
import { useMemo } from 'react'
import * as THREE from 'three'
import type { Lighting } from '../store'

interface Preset {
  name: string
  hint: string
  ambient: number
  /** The main lamp. `size` is how large it is compared with its distance: bigger means softer shadows. */
  sun: { color: string; intensity: number; position: [number, number, number]; size: number }
  /** Strength of the soft shadow under the product. */
  ground: number
}

export const LIGHTING: Record<Lighting, Preset> = {
  studio: { name: 'Studio', hint: 'Even, bright product light', ambient: 0.1, sun: { color: '#ffffff', intensity: 2, position: [3, 6, 4], size: 0.28 }, ground: 0.45 },
  soft: { name: 'Soft daylight', hint: 'Gentle light with barely any shadow', ambient: 0.35, sun: { color: '#f3f8ff', intensity: 0.9, position: [-2, 7, 5], size: 0.6 }, ground: 0.3 },
  dramatic: { name: 'Dramatic', hint: 'Strong side light, deep shadows', ambient: 0.05, sun: { color: '#ffffff', intensity: 3, position: [6, 4.5, 1.5], size: 0.09 }, ground: 0.7 },
  golden: { name: 'Warm sunset', hint: 'Low golden light', ambient: 0.2, sun: { color: '#ffd9ae', intensity: 2.4, position: [-5, 3, 4], size: 0.14 }, ground: 0.5 },
}

/** Brightness of the room by height: straight down, near the floor, just below eye level, eye level, above it, high up, straight up. */
const HEIGHTS = [-1, -0.6, -0.24, 0.02, 0.24, 0.66, 1]

/**
 * The room around the product. It is brightest at eye level and fades towards the floor and ceiling, like the
 * curved backdrop of a photo studio. Foil and gloss need that: in an evenly lit room they look like flat paint.
 */
function Room({ tones, glow = '#ffffff' }: { tones: number[]; glow?: string }) {
  const geometry = useMemo(() => {
    const g = new THREE.SphereGeometry(40, 24, 64)
    const y = g.attributes.position
    const colour = new Float32Array(y.count * 3)
    const [white, warm, c] = [new THREE.Color('#f3f6fa'), new THREE.Color(glow), new THREE.Color()]
    for (let i = 0; i < y.count; i++) {
      const h = y.getY(i) / 40
      const k = Math.min(HEIGHTS.length - 2, Math.max(0, HEIGHTS.findIndex((v) => v > h) - 1))
      const t = Math.min(1, Math.max(0, (h - HEIGHTS[k]) / (HEIGHTS[k + 1] - HEIGHTS[k])))
      const s = t * t * (3 - 2 * t)
      c.copy(white).lerp(warm, Math.exp(-((h * 3) ** 2))).multiplyScalar(tones[k] + (tones[k + 1] - tones[k]) * s)
      c.toArray(colour, i * 3)
    }
    g.setAttribute('color', new THREE.BufferAttribute(colour, 3))
    return g
  }, [tones, glow])
  return (
    <mesh geometry={geometry}>
      <meshBasicMaterial vertexColors side={THREE.BackSide} toneMapped={false} />
    </mesh>
  )
}

const ROOMS = {
  studio: [0.2, 0.5, 0.98, 1.32, 1.02, 0.58, 0.46],
  soft: [0.16, 0.34, 0.6, 0.78, 0.7, 0.42, 0.36],
  dramatic: [0.03, 0.1, 0.3, 0.4, 0.18, 0.07, 0.05],
  golden: [0.18, 0.34, 0.72, 1.15, 0.68, 0.32, 0.26],
}

/** What shiny surfaces reflect. Keyed by preset because the reflections are only drawn once. */
function Reflections({ preset }: { preset: Lighting }) {
  if (preset === 'soft')
    return (
      <Environment key="soft" resolution={256} frames={1}>
        <Room tones={ROOMS.soft} />
        <Lightformer intensity={1.8} position={[0, 6, 0]} rotation-x={Math.PI / 2} scale={[14, 14, 1]} />
        <Lightformer intensity={1.3} position={[0, 2, 7]} scale={[14, 7, 1]} />
        <Lightformer intensity={1.1} position={[-7, 2, 0]} rotation-y={Math.PI / 2} scale={[14, 6, 1]} />
      </Environment>
    )
  if (preset === 'dramatic')
    return (
      <Environment key="dramatic" resolution={256} frames={1}>
        <Room tones={ROOMS.dramatic} />
        <Lightformer intensity={5} position={[6, 2, 0.5]} rotation-y={-Math.PI / 2} scale={[3, 7, 1]} />
        <Lightformer intensity={1} position={[-6, 3, -2]} rotation-y={Math.PI / 2} scale={[1.2, 7, 1]} />
        <Lightformer intensity={1.1} position={[0, 6, -4]} scale={[8, 1.5, 1]} />
        <Lightformer intensity={0.9} position={[-3, 2, 7]} scale={[3, 5, 1]} />
      </Environment>
    )
  if (preset === 'golden')
    return (
      <Environment key="golden" resolution={256} frames={1}>
        <Room tones={ROOMS.golden} glow="#ffc994" />
        <Lightformer color="#ffcf9e" intensity={2.6} position={[-6, 2, 2]} rotation-y={Math.PI / 2} scale={[8, 5, 1]} />
        <Lightformer color="#ffd9b0" intensity={1.4} position={[0, 2, 7]} scale={[9, 4, 1]} />
        <Lightformer color="#9db9ff" intensity={1.1} position={[6, 3, -1]} rotation-y={-Math.PI / 2} scale={[8, 4, 1]} />
        <Lightformer color="#ffe6cc" intensity={1.3} position={[0, 5, -6]} scale={[10, 5, 1]} />
      </Environment>
    )
  return (
    <Environment key="studio" resolution={256} frames={1}>
      <Room tones={ROOMS.studio} />
      <Lightformer intensity={2.2} position={[0, 5, -6]} scale={[10, 6, 1]} />
      <Lightformer intensity={1.2} rotation-y={Math.PI / 2} position={[-6, 2, 0]} scale={[12, 3, 1]} />
      <Lightformer intensity={1.2} rotation-y={-Math.PI / 2} position={[6, 2, 0]} scale={[12, 3, 1]} />
      <Lightformer intensity={1.8} position={[0, 2, 6]} scale={[8, 4, 1]} />
      {/* A white card low in front, as photographers use, so that foil on an upright front has something to shine with. */}
      <Lightformer intensity={1.7} position={[0, -2.3, 6]} scale={[10, 1.3, 1]} />
      <Lightformer form="ring" intensity={1.5} position={[3, 4, 3]} scale={1.5} />
    </Environment>
  )
}

export function Lights({ preset }: { preset: Lighting }) {
  const p = LIGHTING[preset]
  return (
    <>
      <ambientLight intensity={p.ambient} />
      {/* Its shadows are worked out by StoredLight. */}
      <directionalLight position={p.sun.position} color={p.sun.color} intensity={p.sun.intensity} />
      <Reflections preset={preset} />
    </>
  )
}
