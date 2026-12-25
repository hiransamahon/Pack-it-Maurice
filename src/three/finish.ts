import * as THREE from 'three'
import type { Finish, FoilStyle, Look, Relief } from '../store'
import { LightMap, withLight } from './bake'
import type { BoardMaterials } from './board'
import { BOARD, canvasTexture } from './textures'

/** How shiny the plain board is. Roughness and clear coat run 0–1. */
const BOARD_FINISH: Record<Finish, { rough: number; coat: number; metal: number }> = {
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
  { id: 'spot', name: 'Spot gloss', css: 'linear-gradient(120deg,#f4f7fa 40%,#ffffff 50%,#dfe7ee 60%)', color: null },
  { id: 'none', name: 'No foil', css: '#fff', color: null },
]

const clampSize = (w: number, h: number, max: number) => {
  const s = Math.min(1, max / Math.max(w, h))
  return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))]
}
const newCanvas = (w: number, h: number) => {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

/** Solid colour whose opacity follows the darkness of the mask artwork. */
function maskAs(mask: HTMLCanvasElement, color: string | CanvasGradient): HTMLCanvasElement {
  const [w, h] = clampSize(mask.width, mask.height, 2048)
  const c = newCanvas(w, h)
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(mask, 0, 0, w, h)
  const img = ctx.getImageData(0, 0, w, h)
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    const lum = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255
    d[i] = d[i + 1] = d[i + 2] = 0
    d[i + 3] = d[i + 3] * (1 - lum)
  }
  ctx.putImageData(img, 0, 0)
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = color
  ctx.fillRect(0, 0, w, h)
  return c
}

function rainbow(w: number, h: number): CanvasGradient {
  const g = newCanvas(1, 1).getContext('2d')!.createLinearGradient(0, 0, w, h)
  const colors = ['#ffb8e8', '#b9d2ff', '#b6ffe6', '#fff2ae', '#ffc4c4']
  const repeats = 3
  for (let i = 0; i <= colors.length * repeats; i++) g.addColorStop(i / (colors.length * repeats), colors[i % colors.length])
  return g
}

/** The unprinted side of the board. */
function insideMaterial(look: Look): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: (look === 'kraft' ? BOARD.kraft : BOARD.white).inside,
    side: THREE.BackSide,
    roughness: 0.9,
  })
}

/** The cut edge of the board, where its core shows. */
function edgeMaterial(look: Look): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: (look === 'kraft' ? BOARD.kraft : BOARD.white).edge, roughness: 0.95 })
}

const pct = (v: number) => Math.round(v * 255)

export interface FinishOptions {
  base: HTMLCanvasElement
  finish: Finish
  mask: HTMLCanvasElement | null
  foil: FoilStyle
  relief: Relief
  anisotropy: number
}

/** Builds the printed side of the board, including foil, spot gloss and embossing. */
function outsideMaterial(o: FinishOptions): { material: THREE.MeshPhysicalMaterial; dispose: () => void } {
  const board = BOARD_FINISH[o.finish]
  const textures: THREE.Texture[] = []
  const track = (t: THREE.Texture) => (textures.push(t), t)
  const data = (c: HTMLCanvasElement) => {
    const t = track(canvasTexture(c, o.anisotropy))
    t.colorSpace = THREE.NoColorSpace
    return t
  }

  if (!o.mask || (o.foil === 'none' && o.relief === 'flat')) {
    const material = new THREE.MeshPhysicalMaterial({
      map: track(canvasTexture(o.base, o.anisotropy)),
      side: THREE.FrontSide,
      roughness: board.rough,
      metalness: board.metal,
      clearcoat: board.coat,
      clearcoatRoughness: 0.15,
    })
    return { material, dispose: () => [material, ...textures].forEach((x) => x.dispose()) }
  }

  const style = FOILS.find((f) => f.id === o.foil)!
  const [mw, mh] = clampSize(o.mask.width, o.mask.height, 2048)

  // Colour: artwork with the foil laid on top.
  let print = o.base
  if (style.color) {
    print = newCanvas(o.base.width, o.base.height)
    const ctx = print.getContext('2d')!
    ctx.drawImage(o.base, 0, 0)
    ctx.drawImage(maskAs(o.mask, o.foil === 'holo' ? rainbow(mw, mh) : style.color), 0, 0, print.width, print.height)
  }

  // Surface: red = clear coat, green = roughness, blue = metal (the channels three.js reads).
  let surface: THREE.Texture | null = null
  if (o.foil !== 'none') {
    const c = newCanvas(mw, mh)
    const ctx = c.getContext('2d')!
    ctx.fillStyle = `rgb(${pct(board.coat)},${pct(board.rough)},${pct(board.metal)})`
    ctx.fillRect(0, 0, mw, mh)
    ctx.drawImage(maskAs(o.mask, style.color ? `rgb(0,${pct(0.26)},255)` : `rgb(255,${pct(0.12)},${pct(board.metal)})`), 0, 0)
    surface = data(c)
  }

  let bump: THREE.Texture | null = null
  if (o.relief !== 'flat') {
    const c = newCanvas(mw, mh)
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, mw, mh)
    // A soft edge reads as pressed board; a hard one looks like a cut.
    ctx.filter = `blur(${Math.max(1.2, Math.max(mw, mh) / 900)}px)`
    ctx.drawImage(maskAs(o.mask, '#fff'), 0, 0)
    bump = data(c)
  }

  const material = new THREE.MeshPhysicalMaterial({
    map: track(canvasTexture(print, o.anisotropy)),
    side: THREE.FrontSide,
    roughness: surface ? 1 : board.rough,
    metalness: surface ? 1 : board.metal,
    clearcoat: surface ? 1 : board.coat,
    clearcoatRoughness: 0.08,
    roughnessMap: surface,
    metalnessMap: surface,
    clearcoatMap: surface,
    bumpMap: bump,
    bumpScale: o.relief === 'pressed' ? -2 : 2,
  })
  if (o.foil === 'holo') {
    material.iridescence = 1
    material.iridescenceIOR = 1.8
    material.iridescenceThicknessRange = [250, 700]
    material.iridescenceMap = data(maskOnBlack(o.mask))
  }
  return { material, dispose: () => [material, ...textures].forEach((x) => x.dispose()) }
}

function maskOnBlack(mask: HTMLCanvasElement) {
  const white = maskAs(mask, '#fff')
  const c = newCanvas(white.width, white.height)
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.drawImage(white, 0, 0)
  return c
}

/** All materials of one packaging, with the light that is stored on it. */
export function packagingMaterials(o: FinishOptions & { look: Look }): { materials: BoardMaterials; dispose: () => void } {
  const outside = outsideMaterial(o)
  const inside = insideMaterial(o.look)
  const edge = edgeMaterial(o.look)
  const maps = [new LightMap(768), new LightMap(384)]
  withLight(outside.material, maps[0])
  withLight(inside, maps[1])
  return { materials: { outside: outside.material, inside, edge }, dispose: () => [outside, inside, edge, ...maps].forEach((x) => x.dispose()) }
}
