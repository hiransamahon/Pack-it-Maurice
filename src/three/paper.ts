import * as THREE from 'three'
import type { Paper } from '../surface/types'

export interface PaperTexture {
  map: THREE.Texture
  /** Width of one tile in mm. */
  tile: number
  /** Difference between its highest and lowest spot, in mm. */
  depth: number
  /** How much darker the low spots look. */
  shade: number
}

export const PAPERS: { id: Paper; name: string; hint: string }[] = [
  { id: 'smooth', name: 'Smooth coated board', hint: 'Like most cosmetics and food boxes' },
  { id: 'fine', name: 'Uncoated paper', hint: 'A fine, natural grain' },
  { id: 'cotton', name: 'Cotton paper', hint: 'Soft and rough, like watercolour paper' },
  { id: 'linen', name: 'Linen', hint: 'Pressed with a woven pattern' },
  { id: 'kraft', name: 'Rough kraft', hint: 'Visible fibres' },
  { id: 'flute', name: 'Corrugated board', hint: 'The waves inside show faintly' },
  { id: 'own', name: 'My own texture…', hint: 'Light areas of your picture stand up' },
]

const SIZE = 512

/** Smooth random hills that repeat without a seam. */
function hills(cells: number, seed: number): (x: number, y: number) => number {
  const v = Array.from({ length: cells * cells }, (_, i) => {
    const s = Math.sin((i + 1) * 127.1 + seed * 311.7) * 43758.5453
    return s - Math.floor(s)
  })
  const at = (i: number, j: number) => v[(((j % cells) + cells) % cells) * cells + (((i % cells) + cells) % cells)]
  const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
  return (x, y) => {
    const [fx, fy] = [x * cells, y * cells]
    const [i, j] = [Math.floor(fx), Math.floor(fy)]
    const [u, w] = [ease(fx - i), ease(fy - j)]
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - w) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * w
  }
}

/** Height between 0 and 1 for a spot of the tile. */
const HEIGHT: Record<Exclude<Paper, 'own'>, () => (x: number, y: number) => number> = {
  smooth: () => {
    const [a, b] = [hills(5, 1), hills(11, 2)]
    return (x, y) => 0.65 * a(x, y) + 0.35 * b(x, y)
  },
  fine: () => {
    const [a, b, c] = [hills(28, 3), hills(64, 4), hills(140, 5)]
    return (x, y) => 0.4 * a(x, y) + 0.35 * b(x, y) + 0.25 * c(x, y)
  },
  cotton: () => {
    const [a, b, c] = [hills(14, 6), hills(31, 7), hills(90, 8)]
    return (x, y) => Math.pow(0.5 * a(x, y) + 0.35 * b(x, y) + 0.15 * c(x, y), 1.3) * 1.25
  },
  linen: () => {
    const N = 26
    const [thick, wobble, fuzz] = [hills(N, 9), hills(9, 10), hills(120, 11)]
    return (x, y) => {
      const [u, v] = [x * N + 0.35 * wobble(x, y), y * N + 0.35 * wobble(y, x)]
      const over = (Math.floor(u) + Math.floor(v)) % 2 === 0
      const across = Math.sqrt(Math.max(0, Math.sin(Math.PI * (v - Math.floor(v)))))
      const down = Math.sqrt(Math.max(0, Math.sin(Math.PI * (u - Math.floor(u)))))
      const thread = over ? Math.max(across, down * 0.55) : Math.max(down, across * 0.55)
      return 0.78 * thread * (0.75 + 0.25 * thick(x, y)) + 0.22 * fuzz(x, y)
    }
  },
  kraft: () => {
    // Fibres run mostly along the sheet.
    const [a, b, c, d] = [hills(16, 12), hills(110, 13), hills(40, 14), hills(9, 15)]
    return (x, y) => {
      const [sx, sy] = [x + 0.012 * d(x, y), y + 0.012 * d(y, x)]
      const fibre = Math.pow(1 - Math.abs(2 * b(sx * 0.16 - Math.floor(sx * 0.16), sy) - 1), 3)
      return 0.4 * a(x, y) + 0.32 * c(x, y) + 0.28 * fibre
    }
  },
  flute: () => {
    const [a, b] = [hills(7, 16), hills(70, 17)]
    return (x, y) => 0.78 * (0.5 + 0.5 * Math.cos(2 * Math.PI * 10 * x)) * (0.8 + 0.2 * a(x, y)) + 0.22 * b(x, y)
  },
}
const LOOKS: Record<Exclude<Paper, 'own'>, Omit<PaperTexture, 'map'>> = {
  smooth: { tile: 60, depth: 0.05, shade: 0 },
  fine: { tile: 24, depth: 0.11, shade: 0.05 },
  cotton: { tile: 30, depth: 0.3, shade: 0.1 },
  linen: { tile: 17, depth: 0.16, shade: 0.12 },
  kraft: { tile: 34, depth: 0.16, shade: 0.12 },
  flute: { tile: 36, depth: 0.13, shade: 0.05 },
}

const made = new Map<string, THREE.Texture>()

function repeating(source: HTMLCanvasElement, mirror: boolean): THREE.Texture {
  const t = new THREE.CanvasTexture(source)
  t.colorSpace = THREE.NoColorSpace
  // A picture that wasn't made to repeat is mirrored, so that no seams show.
  t.wrapS = t.wrapT = mirror ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping
  t.anisotropy = 8
  return t
}

/** The surface of a kind of paper. Built-in ones are made once and shared. */
export function paperTexture(paper: Paper, own: { canvas: HTMLCanvasElement; url: string } | null, size: number, lying = false): PaperTexture {
  if (paper === 'own') {
    if (!own) return paperTexture('smooth', null, size)
    let map = made.get('own')
    if (!map || map.name !== own.url) {
      map?.dispose()
      const s = Math.min(1, 1024 / Math.max(own.canvas.width, own.canvas.height))
      const c = document.createElement('canvas')
      c.width = Math.max(1, Math.round(own.canvas.width * s))
      c.height = Math.max(1, Math.round(own.canvas.height * s))
      const x = c.getContext('2d', { willReadFrequently: true })!
      x.fillStyle = '#fff'
      x.fillRect(0, 0, c.width, c.height)
      x.drawImage(own.canvas, 0, 0, c.width, c.height)
      const img = x.getImageData(0, 0, c.width, c.height)
      const d = img.data
      for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
      x.putImageData(img, 0, 0)
      map = repeating(c, true)
      map.name = own.url
      made.set('own', map)
    }
    return { map, tile: size, depth: 0.4, shade: 0.12 }
  }
  const kind = lying ? `${paper}, lying` : paper
  let map = made.get(kind)
  if (!map) {
    const h = HEIGHT[paper]()
    const c = document.createElement('canvas')
    c.width = c.height = SIZE
    const x = c.getContext('2d')!
    const img = x.createImageData(SIZE, SIZE)
    for (let j = 0; j < SIZE; j++)
      for (let i = 0; i < SIZE; i++) {
        const v = Math.min(255, Math.max(0, (lying ? h(j / SIZE, i / SIZE) : h(i / SIZE, j / SIZE)) * 255))
        const k = (j * SIZE + i) * 4
        img.data[k] = img.data[k + 1] = img.data[k + 2] = v
        img.data[k + 3] = 255
      }
    x.putImageData(img, 0, 0)
    map = repeating(c, false)
    made.set(kind, map)
  }
  return { map, ...LOOKS[paper] }
}
