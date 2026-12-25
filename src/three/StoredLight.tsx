import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { usePlay } from '../video/store'
import { disturb, LightBaker, LightMap, NEUTRAL, type Lamp } from './bake'
import { viewerApi } from './camera'

/** The shadow on the floor, which is all that can be seen of the floor. */
const floorMaterial = () =>
  new THREE.ShaderMaterial({
    uniforms: { map: { value: NEUTRAL as THREE.Texture }, strength: { value: 0.5 } },
    vertexShader: 'varying vec2 at; void main() { at = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      uniform float strength;
      varying vec2 at;
      void main() {
        vec4 t = texture2D(map, at);
        float lit = 0.55 * t.r + 0.45 * min(1.0, t.g * 2.0);
        float edge = smoothstep(1.0, 0.6, length(at - 0.5) * 2.0);
        gl_FragColor = vec4(0.012, 0.03, 0.06, strength * (1.0 - lit) * edge);
      }`,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  })

/** Keeps the soft shadows and shading up to date, and draws the shadow on the floor. */
export function StoredLight({ lamp, size, strength }: { lamp: Lamp; size: number; strength: number }) {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const { baker, material, map } = useMemo(() => {
    const map = new LightMap(384)
    const material = floorMaterial()
    material.userData.light = map
    material.userData.onLight = (t: THREE.Texture) => (material.uniforms.map.value = t)
    return { baker: LightBaker.supported(gl) ? new LightBaker(gl) : null, material, map }
  }, [gl])

  useEffect(() => baker?.setLamp(lamp), [baker, lamp])
  // Makes up for the light that shading takes away, so that artwork keeps its true colours.
  useEffect(() => {
    scene.environmentIntensity = baker ? 1.16 : 1
  }, [scene, baker])
  useEffect(() => disturb(), [size])
  useEffect(() => {
    viewerApi.settle = () => baker?.settle(scene)
    return () => {
      viewerApi.settle = undefined
      baker?.dispose()
      material.dispose()
      map.dispose()
    }
  }, [baker, scene, material, map])
  material.uniforms.strength.value = strength

  useFrame(() => baker?.frame(scene, usePlay.getState().exporting !== null))

  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} scale={[size, size, 1]} userData={{ lit: true, floor: true }} material={material} renderOrder={-1}>
      <planeGeometry args={[1, 1]} />
    </mesh>
  )
}
