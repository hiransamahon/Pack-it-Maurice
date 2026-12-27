import * as THREE from 'three'
import type { Axis } from '../dieline/grain'
import type { Finish, FoilStyle, Look } from '../store'
import type { PaperChoice } from '../surface/types'
import { LightMap, withLight } from './bake'
import type { BoardMaterials } from './board'
import { S } from './camera'
import { Layers, RELIEF_RANGE, type LayerInput } from './layers'
import { paperTexture } from './paper'
import { BOARD, canvasTexture } from './textures'

/** How shiny the plain board is. Roughness and clear coat run 0–1. */
export const BOARD_FINISH: Record<Finish, { rough: number; coat: number; metal: number }> = {
  matte: { rough: 0.85, coat: 0, metal: 0 },
  satin: { rough: 0.55, coat: 0.15, metal: 0 },
  gloss: { rough: 0.25, coat: 0.8, metal: 0 },
  // Artwork printed on silver foil board: white areas turn silver.
  metallic: { rough: 0.32, coat: 0.25, metal: 0.92 },
}

export const FOILS: { id: FoilStyle; name: string; css: string; color: string | null }[] = [
  { id: 'gold', name: 'Gold', css: 'linear-gradient(120deg,#b07a1e,#f8dd8f 45%,#c8922f)', color: '#f8d077' },
  { id: 'silver', name: 'Silver', css: 'linear-gradient(120deg,#8d959c,#f7f9fa 45%,#a4adb5)', color: '#fbfcfd' },
  { id: 'rose', name: 'Rose gold', css: 'linear-gradient(120deg,#a8604f,#f8cdbd 45%,#c07b69)', color: '#f9c3b2' },
  { id: 'copper', name: 'Copper', css: 'linear-gradient(120deg,#803c18,#eda172 45%,#a35226)', color: '#ee9d6c' },
  { id: 'holo', name: 'Holographic', css: 'linear-gradient(120deg,#ffb3e6,#b3d4ff 35%,#b8ffe0 65%,#fff3b0)', color: '#eeeeee' },
  { id: 'spot', name: 'Spot gloss', css: 'linear-gradient(120deg,#dfe7ee 30%,#ffffff 46%,#ffffff 52%,#c9d8e6 70%)', color: null },
  { id: 'dull', name: 'Matte varnish', css: '#cfd8e0', color: null },
  { id: 'none', name: 'No shine', css: '#fff', color: null },
]

const LEVEL = new THREE.DataTexture(new Uint8Array([0, 128, 255, 255]), 1, 1)
LEVEL.needsUpdate = true
const BARE = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1)
BARE.needsUpdate = true

export interface FinishOptions extends PaperChoice, LayerInput {
  /** The artwork in its place on the artboard. */
  print: HTMLCanvasElement
  look: Look
  /** Which way the flutes of corrugated board run on the flat sheet. */
  flutes?: Axis
  /** Her own paper texture, if she added one. */
  bump: { canvas: HTMLCanvasElement; url: string } | null
}

/**
 * Adds real relief to a material: embossing, stickers and the paper's own texture. Heights are true millimetres,
 * so everything keeps its depth whether it's seen from near or far.
 */
function withRelief(material: THREE.MeshPhysicalMaterial) {
  const extra = {
    coverMap: { value: BARE as THREE.Texture },
    reliefMap: { value: LEVEL as THREE.Texture },
    reliefRange: { value: RELIEF_RANGE * S },
    paperMap: { value: LEVEL as THREE.Texture },
    paperTiles: { value: new THREE.Vector2(1, 1) },
    paperDepth: { value: 0 },
    paperShade: { value: 0 },
  }
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, extra)
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <clearcoat_pars_fragment>',
        /* glsl */ `#include <clearcoat_pars_fragment>
        uniform sampler2D coverMap, reliefMap, paperMap;
        uniform vec2 paperTiles;
        uniform float reliefRange, paperDepth, paperShade;
        vec3 lean( vec3 n, vec2 dh, float facing ) {
          vec3 sx = dFdx( - vViewPosition );
          vec3 sy = dFdy( - vViewPosition );
          vec3 r1 = cross( sy, n );
          vec3 r2 = cross( n, sx );
          float det = dot( sx, r1 ) * facing;
          return normalize( abs( det ) * n - sign( det ) * ( dh.x * r1 + dh.y * r2 ) );
        }`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        vec4 cover = texture2D( coverMap, vMapUv );
        if ( cover.a > 0.002 ) diffuseColor.rgb = mix( diffuseColor.rgb, sRGBTransferEOTF( vec4( min( cover.rgb / cover.a, 1.0 ), 1.0 ) ).rgb, cover.a );
        vec4 level = texture2D( reliefMap, vMapUv );
        vec2 paperUv = vMapUv * paperTiles;
        float grain = texture2D( paperMap, paperUv ).r;
        // The low spots of a rough paper catch less light and ink.
        diffuseColor.rgb *= 1.0 - paperShade * level.b * ( 1.0 - grain );`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
        vec2 across = dFdx( vMapUv );
        vec2 down = dFdy( vMapUv );
        // Foil presses the paper flatter.
        float coarse = level.b * ( 1.0 - 0.75 * metalnessFactor );
        vec2 pressed = reliefRange * vec2( texture2D( reliefMap, vMapUv + across ).g - level.g, texture2D( reliefMap, vMapUv + down ).g - level.g );
        vec2 fibres = coarse * paperDepth * vec2( texture2D( paperMap, paperUv + across * paperTiles ).r - grain, texture2D( paperMap, paperUv + down * paperTiles ).r - grain );
        vec3 coated = lean( normal, pressed + fibres * 0.4, faceDirection );
        normal = lean( normal, pressed + fibres, faceDirection );`,
      )
      .replace('#include <clearcoat_normal_fragment_begin>', '#ifdef USE_CLEARCOAT\n\tvec3 clearcoatNormal = coated;\n#endif')
  }
  material.customProgramCacheKey = () => 'board'
  return extra
}

/**
 * The materials of one packaging, with the light that is stored on it. They live as long as the packaging and are
 * changed in place, so trying out finishes never rebuilds the model or its shadows.
 */
export class Packaging {
  readonly materials: BoardMaterials
  /** The same, for when glue flaps are printed like the rest. */
  readonly inked: BoardMaterials
  private outside = new THREE.MeshPhysicalMaterial({ side: THREE.FrontSide })
  private inside = new THREE.MeshStandardMaterial({ side: THREE.BackSide, roughness: 0.9 })
  private edge = new THREE.MeshStandardMaterial({ roughness: 0.95 })
  private bare = new THREE.MeshStandardMaterial({ roughness: 0.88 })
  private maps = [new LightMap(768), new LightMap(384)]
  private relief = withRelief(this.outside)
  private layers: Layers
  private print: { canvas: HTMLCanvasElement; map: THREE.Texture } | null = null

  constructor(private gl: THREE.WebGLRenderer) {
    this.layers = new Layers(gl)
    withLight(this.outside, this.maps[0])
    withLight(this.inside, this.maps[1])
    withLight(this.bare, this.maps[0])
    this.materials = { outside: this.outside, glue: this.bare, inside: this.inside, edge: this.edge }
    this.inked = { ...this.materials, glue: this.outside }
  }

  apply(o: FinishOptions) {
    const m = this.outside
    const board = (o.look === 'kraft' ? BOARD.kraft : BOARD.white)
    this.inside.color.set(board.inside)
    this.edge.color.set(board.edge)
    this.bare.color.set(board.outside)

    if (this.print?.canvas !== o.print) {
      this.print?.map.dispose()
      this.print = { canvas: o.print, map: canvasTexture(o.print, this.gl.capabilities.getMaxAnisotropy()) }
      m.map = this.print.map
    }
    const laid = this.layers.paint(this.print.map, o)
    const shine = laid?.[1] ?? null
    this.relief.coverMap.value = laid?.[0] ?? BARE
    this.relief.reliefMap.value = laid?.[2] ?? LEVEL
    m.roughnessMap = m.metalnessMap = m.clearcoatMap = shine
    m.iridescenceMap = laid?.[2] ?? null
    const plain = BOARD_FINISH[o.finish]
    const mapped = !!m.roughnessMap
    m.roughness = mapped ? 1 : plain.rough
    m.metalness = mapped ? 1 : plain.metal
    m.clearcoat = mapped ? 1 : plain.coat
    m.clearcoatRoughness = mapped ? 0.09 : 0.15
    m.iridescence = m.iridescenceMap ? 1 : 0
    m.iridescenceIOR = 1.8
    m.iridescenceThicknessRange = [250, 700]
    const wants = `${mapped} ${m.clearcoat > 0}`
    if (wants !== m.userData.wants) m.needsUpdate = true
    m.userData.wants = wants

    const { doc } = o
    const paper = paperTexture(o.paper, o.bump, o.paperSize, o.paper === 'flute' && o.flutes === 'x')
    const strength = (o.paperDepth / 50) ** 1.3
    this.relief.paperMap.value = paper.map
    this.relief.paperTiles.value.set((doc.maxX - doc.minX) / paper.tile, (doc.maxY - doc.minY) / paper.tile)
    this.relief.paperDepth.value = paper.depth * strength * S
    this.relief.paperShade.value = Math.min(0.4, paper.shade * strength)
  }

  dispose() {
    for (const x of [this.outside, this.inside, this.edge, this.bare, ...this.maps, this.layers]) x.dispose()
    this.print?.map.dispose()
    this.print = null
  }
}
