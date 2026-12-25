import * as THREE from 'three'
import type { DielineGeometry } from '../dieline/geometry'
import type { Look } from '../store'

export const BOARD = {
  white: { outside: '#fbfcfd', inside: '#eceef0', edge: '#f1efea' },
  kraft: { outside: '#c39a6b', inside: '#b98d5e', edge: '#a87c4f' },
}

/** Placeholder print used until artwork is added: plain board, optionally with panel names. */
export function placeholderCanvas(geom: DielineGeometry, look: Look): HTMLCanvasElement {
  const { doc } = geom
  const W = doc.maxX - doc.minX
  const H = doc.maxY - doc.minY
  const s = Math.min(8, 2048 / Math.max(W, H)) // px per mm
  const c = document.createElement('canvas')
  c.width = Math.round(W * s)
  c.height = Math.round(H * s)
  const ctx = c.getContext('2d')!
  ctx.fillStyle = look === 'kraft' ? BOARD.kraft.outside : BOARD.white.outside
  ctx.fillRect(0, 0, c.width, c.height)

  if (look === 'kraft') {
    // Subtle paper fibres so kraft does not look like flat plastic.
    const rnd = mulberry(7)
    ctx.globalAlpha = 0.08
    for (let i = 0; i < c.width * c.height * 0.004; i++) {
      ctx.fillStyle = rnd() > 0.5 ? '#6b4a2b' : '#ead2b0'
      ctx.fillRect(rnd() * c.width, rnd() * c.height, 1 + rnd() * 4, 1)
    }
    ctx.globalAlpha = 1
  }

  if (look === 'names') {
    ctx.save()
    ctx.scale(s, s)
    ctx.translate(-doc.minX, -doc.minY)
    const tints = ['#dcecfd', '#eef6fe', '#cfe5fc', '#e6f1fd', '#d6e9fd']
    geom.dieline.panels.forEach((p, i) => {
      if (p.kind !== 'wall' && p.kind !== 'lid') return
      ctx.beginPath()
      p.poly.forEach(([x, y], j) => (j ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
      ctx.closePath()
      ctx.fillStyle = tints[i % tints.length]
      ctx.fill()
    })
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (const l of geom.labels) {
      ctx.save()
      ctx.translate(l.at[0], l.at[1])
      if (l.rotate) ctx.rotate((l.rotate * Math.PI) / 180)
      ctx.fillStyle = '#3f6f9e'
      ctx.font = `600 ${l.size * 1.3}px "Segoe UI", Arial, sans-serif`
      ctx.fillText(l.text, 0, 0)
      ctx.restore()
    }
    ctx.restore()
  }
  return c
}

export function canvasTexture(canvas: HTMLCanvasElement, maxAnisotropy = 8): THREE.Texture {
  const t = new THREE.CanvasTexture(canvas)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = maxAnisotropy
  t.generateMipmaps = true
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.needsUpdate = true
  return t
}

function mulberry(a: number) {
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
