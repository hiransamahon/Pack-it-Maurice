import { Environment, Lightformer } from '@react-three/drei'
import type { Lighting } from '../store'

interface Preset {
  name: string
  hint: string
  ambient: number
  sun: { color: string; intensity: number; position: [number, number, number] }
  /** Strength of the soft shadow under the product. */
  ground: number
}

export const LIGHTING: Record<Lighting, Preset> = {
  studio: { name: 'Studio', hint: 'Even, bright product light', ambient: 0.1, sun: { color: '#ffffff', intensity: 2, position: [3, 6, 4] }, ground: 0.45 },
  soft: { name: 'Soft daylight', hint: 'Gentle light with barely any shadow', ambient: 0.35, sun: { color: '#f3f8ff', intensity: 0.9, position: [-2, 7, 5] }, ground: 0.3 },
  dramatic: { name: 'Dramatic', hint: 'Strong side light, deep shadows', ambient: 0.05, sun: { color: '#ffffff', intensity: 3, position: [6, 4.5, 1.5] }, ground: 0.7 },
  golden: { name: 'Warm sunset', hint: 'Low golden light', ambient: 0.2, sun: { color: '#ffd9ae', intensity: 2.4, position: [-5, 3, 4] }, ground: 0.5 },
}

/** What shiny surfaces reflect. Keyed by preset because the reflections are only drawn once. */
function Reflections({ preset }: { preset: Lighting }) {
  if (preset === 'soft')
    return (
      <Environment key="soft" resolution={256} frames={1}>
        <color attach="background" args={['#8f979f']} />
        <Lightformer intensity={1.8} position={[0, 6, 0]} rotation-x={Math.PI / 2} scale={[14, 14, 1]} />
        <Lightformer intensity={1.3} position={[0, 2, 7]} scale={[14, 7, 1]} />
        <Lightformer intensity={1.1} position={[-7, 2, 0]} rotation-y={Math.PI / 2} scale={[14, 6, 1]} />
      </Environment>
    )
  if (preset === 'dramatic')
    return (
      <Environment key="dramatic" resolution={256} frames={1}>
        <color attach="background" args={['#4d5257']} />
        <Lightformer intensity={5} position={[6, 2, 0.5]} rotation-y={-Math.PI / 2} scale={[3, 7, 1]} />
        <Lightformer intensity={1} position={[-6, 3, -2]} rotation-y={Math.PI / 2} scale={[1.2, 7, 1]} />
        <Lightformer intensity={1.1} position={[0, 6, -4]} scale={[8, 1.5, 1]} />
        <Lightformer intensity={0.9} position={[-3, 2, 7]} scale={[3, 5, 1]} />
      </Environment>
    )
  if (preset === 'golden')
    return (
      <Environment key="golden" resolution={256} frames={1}>
        <color attach="background" args={['#a8998c']} />
        <Lightformer color="#ffcf9e" intensity={2.6} position={[-6, 2, 2]} rotation-y={Math.PI / 2} scale={[8, 5, 1]} />
        <Lightformer color="#ffd9b0" intensity={1.4} position={[0, 2, 7]} scale={[9, 4, 1]} />
        <Lightformer color="#9db9ff" intensity={1.1} position={[6, 3, -1]} rotation-y={-Math.PI / 2} scale={[8, 4, 1]} />
        <Lightformer color="#ffe6cc" intensity={1.3} position={[0, 5, -6]} scale={[10, 5, 1]} />
      </Environment>
    )
  return (
    <Environment key="studio" resolution={256} frames={1}>
      {/* The room itself. Without it, foil and metal reflect pure black between the lamps. */}
      <color attach="background" args={['#b9bec3']} />
      <Lightformer intensity={2.2} position={[0, 5, -6]} scale={[10, 6, 1]} />
      <Lightformer intensity={1.2} rotation-y={Math.PI / 2} position={[-6, 2, 0]} scale={[12, 3, 1]} />
      <Lightformer intensity={1.2} rotation-y={-Math.PI / 2} position={[6, 2, 0]} scale={[12, 3, 1]} />
      <Lightformer intensity={1.8} position={[0, 2, 6]} scale={[8, 4, 1]} />
      <Lightformer form="ring" intensity={1.5} position={[3, 4, 3]} scale={1.5} />
    </Environment>
  )
}

export function Lights({ preset }: { preset: Lighting }) {
  const p = LIGHTING[preset]
  return (
    <>
      <ambientLight intensity={p.ambient} />
      <directionalLight
        position={p.sun.position}
        color={p.sun.color}
        intensity={p.sun.intensity}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0004}
        shadow-camera-left={-4}
        shadow-camera-right={4}
        shadow-camera-top={4}
        shadow-camera-bottom={-4}
      />
      <Reflections preset={preset} />
    </>
  )
}
