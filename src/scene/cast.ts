import { create } from 'zustand'
import * as THREE from 'three'
import { loadArtwork } from '../artwork/load'
import { composeArtwork, sharpSide } from '../artwork/placement'
import { designTemplate } from '../design/build'
import { computeGeometry, type DielineGeometry } from '../dieline/geometry'
import { TEMPLATES, defaultParams } from '../dieline/templates'
import { getFile, type FileSlot, type Project, type Styling } from '../projects/db'
import { productModel } from '../three/product'
import { BOARD, placeholderCanvas } from '../three/textures'

/** One packaging standing in a scene. Several can show the same packaging. */
export interface Member {
  key: string
  /** The saved packaging it shows. */
  project: string
  /** Position on the floor in mm: to the right, and towards the viewer. */
  x: number
  z: number
  /** Height above the floor, for standing on something else. */
  y: number
  /** Turned round, in degrees. */
  turn: number
}

/** Everything needed to draw a saved packaging, without opening it in the editor. */
export interface Actor {
  id: string
  name: string
  geom: DielineGeometry
  styling: Styling
  base: HTMLCanvasElement
  mask: HTMLCanvasElement | null
  /** Folded size in mm. */
  size: THREE.Vector3
}

export const useCast = create<{ actors: Record<string, Actor>; loading: boolean }>()(() => ({ actors: {}, loading: false }))

/** Artwork is kept smaller than in the editor, because several packagings share the device's memory. */
const SIDE = 2048

function shrink(c: HTMLCanvasElement): HTMLCanvasElement {
  const s = SIDE / Math.max(c.width, c.height)
  if (s >= 1) return c
  const out = document.createElement('canvas')
  out.width = Math.round(c.width * s)
  out.height = Math.round(c.height * s)
  const ctx = out.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(c, 0, 0, out.width, out.height)
  return out
}

async function loadActor(p: Project): Promise<Actor> {
  const t = p.source ? designTemplate({ id: p.templateId, source: p.source }) : TEMPLATES.find((x) => x.id === p.templateId)
  if (!t) throw new Error('unknown shape')
  const geom = computeGeometry(t.build({ ...defaultParams(t), ...p.params }), p.styling.bleed, p.styling.safe)
  const open = async (slot: FileSlot) => {
    const name = p.files[slot]
    const blob = name ? await getFile(p.id, slot).catch(() => undefined) : undefined
    if (!name || !blob) return null
    const art = await loadArtwork(new File([blob], name, { type: blob.type })).catch(() => null)
    if (art) URL.revokeObjectURL(art.url)
    return art
  }
  const art = await open('artwork')
  const foil = await open('foil')
  const board = (p.styling.look === 'kraft' ? BOARD.kraft : BOARD.white).outside
  const together = art && foil && Math.abs(foil.width / foil.height / (art.width / art.height) - 1) < 0.02
  const plain = new THREE.MeshBasicMaterial()
  const model = productModel(geom, { outside: plain, inside: plain, edge: plain })
  const size = model.size.clone()
  model.dispose()
  plain.dispose()
  return {
    id: p.id,
    name: p.name,
    geom,
    styling: p.styling,
    base: !art ? placeholderCanvas(geom, p.styling.look) : !p.placement && art.opaque ? shrink(art.canvas) : composeArtwork(art.canvas, p.placement ?? null, geom.doc, board, sharpSide(art, p.placement ?? null, geom.doc, SIDE)),
    mask: foil && (p.placement && together ? composeArtwork(foil.canvas, p.placement, geom.doc, null, 1536) : shrink(foil.canvas)),
    size,
  }
}

/** Loads the packagings of a scene, one after another. Returns the names of those that couldn't be shown. */
export async function loadCast(ids: string[], list: Project[]): Promise<string[]> {
  const missing: string[] = []
  useCast.setState({ loading: true })
  for (const id of new Set(ids)) {
    if (useCast.getState().actors[id]) continue
    const p = list.find((q) => q.id === id)
    try {
      if (!p) throw new Error('deleted')
      const actor = await loadActor(p)
      useCast.setState((s) => ({ actors: { ...s.actors, [id]: actor } }))
    } catch {
      missing.push(p?.name ?? 'A deleted packaging')
    }
  }
  useCast.setState({ loading: false })
  return missing
}

export const clearCast = () => useCast.setState({ actors: {}, loading: false })
export const newKey = () => Math.random().toString(36).slice(2, 9)

export const LAYOUTS = [
  { id: 'group', name: 'Group' },
  { id: 'row', name: 'Row' },
  { id: 'arc', name: 'Arc' },
  { id: 'steps', name: 'Steps' },
] as const
export type Layout = (typeof LAYOUTS)[number]['id']

/** Puts the packagings in a pleasing order. Sizes are what they really measure, so they stay true to scale. */
export function arrange(members: Member[], layout: Layout, sizeOf: (m: Member) => { x: number; y: number; z: number }): Member[] {
  if (!members.length) return members
  const s = new Map(members.map((m) => [m.key, sizeOf(m)]))
  const w = (m: Member) => s.get(m.key)!.x
  const d = (m: Member) => s.get(m.key)!.z
  const h = (m: Member) => s.get(m.key)!.y
  const gap = Math.max(12, (members.reduce((a, m) => a + w(m), 0) / members.length) * 0.16)
  const line = (row: Member[], z: number, turn: (at: number) => number = () => 0, space = gap): Member[] => {
    const total = row.reduce((a, m) => a + w(m), 0) + space * (row.length - 1)
    let x = -total / 2
    return row.map((m) => {
      const at = x + w(m) / 2
      x += w(m) + space
      return { ...m, x: at, z, y: 0, turn: turn(total ? at / (total / 2) : 0) }
    })
  }
  const tall = [...members].sort((a, b) => h(b) - h(a))
  let out: Member[]
  if (layout === 'row') out = line(members, 0)
  else if (layout === 'steps') out = line(tall, 0)
  else if (layout === 'arc') {
    // The tallest in the middle, the ends coming forward and turning inwards.
    const middle: Member[] = []
    tall.forEach((m, i) => (i % 2 ? middle.push(m) : middle.unshift(m)))
    const total = middle.reduce((a, m) => a + w(m), 0)
    out = line(middle, 0, (at) => -at * 24).map((m) => ({ ...m, z: ((2 * m.x) / Math.max(total, 1)) ** 2 * total * 0.2 }))
  } else {
    // Taller ones at the back, smaller ones in front of the gaps between them.
    const back = tall.slice(0, Math.max(1, Math.ceil(tall.length * 0.5)))
    const front = tall.slice(back.length)
    const deep = Math.max(...back.map(d)) / 2
    const wide = back.reduce((a, m) => a + w(m), 0)
    const lead = front.length ? Math.max(...front.map(d)) / 2 : 0
    const placedFront = line(front, deep + lead + gap, (at) => -at * 10, gap * 1.6)
    // One in front stands to the side, so it doesn't hide what is behind it.
    if (front.length === 1) {
      placedFront[0].x = wide * 0.42
      placedFront[0].turn = -14
    }
    out = [...line(back, 0, (at) => (back.length > 1 ? -at * 8 : 0)), ...placedFront]
  }
  const placed = new Map(out.map((m) => [m.key, m]))
  return members.map((m) => {
    const p = placed.get(m.key)!
    return { ...p, x: Math.round(p.x), z: Math.round(p.z), turn: Math.round(p.turn) }
  })
}
