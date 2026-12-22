import type { Face, PanelKind } from '../dieline/types'
import type { Num } from './expr'
import { CUTOUTS, FLAP_SHAPES, type CutoutShape, type FlapShape } from './outline'

/** The "recipe" for a product that Claude writes and the app builds. Lengths are in mm. */
export interface DesignSpec {
  name: string
  about: string
  tips: string[]
  sizes: SizeDef[]
  shape: FoldedShape | RoundShape | PouchShape | PillowShape
}

export interface SizeDef {
  key: string
  label: string
  value: number
  min: number
  max: number
}

export type Side = 'top' | 'right' | 'bottom' | 'left'

export interface PanelSpec {
  id: string
  name: string
  role: PanelKind
  on?: { panel: string; side: Side }
  w?: Num
  h?: Num
  wTop?: Num
  wBottom?: Num
  hLeft?: Num
  hRight?: Num
  offset: Num
  fold: Num
  step?: number
  layer?: number
  shape: FlapShape
  radius: Num
  outline?: Num[][]
  cutouts: CutoutSpec[]
}

export interface CutoutSpec {
  shape: CutoutShape
  x?: Num
  y?: Num
  w: Num
  h: Num
  radius: Num
  open: boolean
  points?: Num[][]
}

export interface PieceSpec {
  root: string
  face: Face
  lift: Num
  shift: [Num, Num]
  enters: 'above' | 'front' | 'side'
}

export interface EdgeRef {
  panel: string
  side: Side
}

export interface FoldedShape {
  type: 'folded'
  thickness: Num
  panels: PanelSpec[]
  pieces: PieceSpec[]
  joins: [EdgeRef, EdgeRef][]
}

export interface RoundShape {
  type: 'round'
  parts: { name: string; material: string; color: string; open: boolean; profile: Num[][] }[]
  fill?: { color: string; level: Num }
  labels: {
    name: string
    part: string
    bottom: Num
    height: Num
    width: Num | 'wrap'
    overlap: Num
    shape: 'rect' | 'oval' | 'arch'
    radius: Num
    facing: number
  }[]
}

export interface PouchShape {
  type: 'pouch'
  width: Num
  height: Num
  gusset: Num
  depth: Num
  seal: Num
  topSeal: Num
  zip: Num
  hole: 'none' | 'round' | 'euro'
  radius: Num
}

export interface PillowShape {
  type: 'pillow'
  width: Num
  height: Num
  depth: Num
  ends: 'topBottom' | 'sides'
  glue: Num
}

export const MATERIALS = ['glass', 'frosted', 'plastic', 'matte', 'metal', 'wood', 'cork', 'paper'] as const

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Takes the design out of a pasted chat reply, whatever text surrounds it. */
export function findJson(text: string): unknown {
  // Chats sometimes turn straight quotes curly when text is copied.
  const clean = text.replace(/[“”„]/g, '"').replace(/[‘’]/g, "'").replace(/\u00a0/g, ' ')
  let best: unknown
  for (let start = clean.indexOf('{'); start >= 0; start = clean.indexOf('{', start + 1)) {
    let depth = 0
    let quoted = false
    let end = -1
    for (let i = start; i < clean.length; i++) {
      const c = clean[i]
      if (quoted) {
        if (c === '\\') i++
        else if (c === '"') quoted = false
      } else if (c === '"') quoted = true
      else if (c === '{') depth++
      else if (c === '}' && --depth === 0) {
        end = i
        break
      }
    }
    if (end < 0) continue
    const body = clean.slice(start, end + 1)
    for (const attempt of [body, tidy(body)]) {
      try {
        const v: unknown = JSON.parse(attempt)
        if (isObject(v)) {
          if ('type' in v && 'name' in v) best = v // the last full design in the text wins
          else best ??= v
        }
        start = end
        break
      } catch {
        // try the next clean-up, then the next opening bracket
      }
    }
  }
  return best
}

/** Removes comments and trailing commas, which are easy slips in hand-written JSON. */
const tidy = (s: string) =>
  s
    .replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, str) => str ?? '')
    .replace(/("(?:[^"\\]|\\.)*")|,(\s*[}\]])/g, (_, str, close) => str ?? close)

/** Reads a pasted reply. Either `spec` is set, or `errors` says what is wrong in plain words. */
export function readDesign(text: string): { spec?: DesignSpec; errors: string[]; found: boolean } {
  const raw = findJson(text)
  if (!isObject(raw) || !('type' in raw)) {
    // The start of a design without its end: the chat stopped early, or only part was copied.
    if (/["“]type["”]\s*:/.test(text) && /["“]name["”]\s*:/.test(text))
      return { errors: ['The design stops partway through. Copy the whole code block, or tell Claude "please continue" and copy it again once it is complete.'], found: true }
    if (!isObject(raw)) return { errors: [], found: false }
  }
  const errors: string[] = []
  const spec = toSpec(raw, errors)
  return errors.length ? { errors, found: true } : { spec, errors, found: true }
}

function toSpec(raw: Json, errors: string[]): DesignSpec {
  const bad = (m: string) => {
    if (errors.length < 12) errors.push(m)
  }
  const text = (v: unknown, max: number, fallback = '') => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : fallback)
  const num = (v: unknown): v is Num => (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.trim() !== '')
  const need = (o: Json, key: string, where: string): Num => {
    if (num(o[key])) return o[key]
    bad(`${where} is missing "${key}".`)
    return 0
  }
  const opt = (o: Json, key: string): Num | undefined => (num(o[key]) ? o[key] : undefined)
  const pick = <T extends string>(v: unknown, list: readonly T[], fallback: T, where: string): T => {
    if (v === undefined || v === null) return fallback
    if (typeof v === 'string' && (list as readonly string[]).includes(v)) return v as T
    bad(`${where} is "${String(v)}", but it has to be one of: ${list.join(', ')}.`)
    return fallback
  }
  const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObject) : [])
  const points = (v: unknown): Num[][] | undefined =>
    Array.isArray(v) && v.length >= 3 && v.every((p) => Array.isArray(p) && p.length >= 2 && p.every(num)) ? (v as Num[][]) : undefined
  const color = (v: unknown, fallback: string) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim() : fallback)
  const SIDES = ['top', 'right', 'bottom', 'left'] as const

  const sizes: SizeDef[] = []
  for (const s of list(raw.sizes).slice(0, 14)) {
    const key = text(s.key, 30)
    const value = Number(s.value)
    if (!/^[A-Za-z_]\w*$/.test(key) || !Number.isFinite(value) || value < 0) {
      bad(`The size "${key || '?'}" needs a one-word key and a value in mm.`)
      continue
    }
    const min = Number.isFinite(Number(s.min)) && s.min !== null && s.min !== undefined ? Number(s.min) : value * 0.3
    const max = Number.isFinite(Number(s.max)) && s.max !== null && s.max !== undefined ? Number(s.max) : Math.max(value * 3, 20)
    sizes.push({ key, label: text(s.label, 40, key), value, min: Math.max(0, Math.min(min, value)), max: Math.min(2000, Math.max(max, value)) })
  }

  const common = {
    name: text(raw.name, 48, 'My design'),
    about: text(raw.about, 220),
    tips: (Array.isArray(raw.tips) ? raw.tips : []).map((t) => text(t, 220)).filter(Boolean).slice(0, 4),
    sizes,
  }

  const type = pick(raw.type, ['folded', 'round', 'pouch', 'pillow'] as const, 'folded', 'The design\'s "type"')

  if (type === 'pouch')
    return {
      ...common,
      shape: {
        type,
        width: need(raw, 'width', 'The pouch'),
        height: need(raw, 'height', 'The pouch'),
        gusset: opt(raw, 'gusset') ?? 0,
        depth: opt(raw, 'depth') ?? opt(raw, 'gusset') ?? 20,
        seal: opt(raw, 'seal') ?? 8,
        topSeal: opt(raw, 'topSeal') ?? 12,
        zip: opt(raw, 'zip') ?? 0,
        hole: pick(raw.hole, ['none', 'round', 'euro'] as const, 'none', 'The pouch "hole"'),
        radius: opt(raw, 'radius') ?? 4,
      },
    }

  if (type === 'pillow')
    return {
      ...common,
      shape: {
        type,
        width: need(raw, 'width', 'The pillow box'),
        height: need(raw, 'height', 'The pillow box'),
        depth: need(raw, 'depth', 'The pillow box'),
        ends: pick(raw.ends, ['topBottom', 'sides'] as const, 'topBottom', 'The pillow box "ends"'),
        glue: opt(raw, 'glue') ?? 12,
      },
    }

  if (type === 'round') {
    const parts = list(raw.parts).slice(0, 10).map((p, i) => {
      const name = text(p.name, 40, `Part ${i + 1}`)
      const profile = Array.isArray(p.profile) && p.profile.length >= 2 && p.profile.every((q) => Array.isArray(q) && q.length >= 2 && q.every(num)) ? (p.profile as Num[][]) : []
      if (!profile.length) bad(`${name} needs a "profile" with at least two [radius, height] points.`)
      return { name, material: pick(p.material, MATERIALS, 'plastic', `The material of ${name}`), color: color(p.color, '#ffffff'), open: p.open === true, profile }
    })
    if (!parts.length) bad('A round product needs at least one entry in "parts".')
    const facings: Record<string, number> = { front: 0, right: 90, back: 180, left: -90 }
    const labels = list(raw.labels).slice(0, 6).map((l, i) => {
      const name = text(l.name, 40, `Label ${i + 1}`)
      const part = text(l.part, 40, parts[0]?.name ?? '')
      if (!parts.some((p) => p.name === part)) bad(`${name} is on "${part}", but no part has that name.`)
      const facing = typeof l.facing === 'number' ? l.facing : (facings[String(l.facing ?? 'front')] ?? 0)
      return {
        name,
        part,
        bottom: need(l, 'bottom', name),
        height: need(l, 'height', name),
        width: l.width === undefined || l.width === 'wrap' ? ('wrap' as const) : need(l, 'width', name),
        overlap: opt(l, 'overlap') ?? 8,
        shape: pick(l.shape, ['rect', 'oval', 'arch'] as const, 'rect', `The shape of ${name}`),
        radius: opt(l, 'radius') ?? 0,
        facing,
      }
    })
    if (!labels.length) bad('A round product needs at least one entry in "labels", because the label is what gets printed.')
    const fill = isObject(raw.fill) && num(raw.fill.level) ? { color: color(raw.fill.color, '#d9b36c'), level: raw.fill.level } : undefined
    return { ...common, shape: { type, parts, fill, labels } }
  }

  const seen = new Set<string>()
  const panels = list(raw.panels).slice(0, 80).map((p, i): PanelSpec => {
    const id = text(p.id, 40, `panel${i + 1}`)
    const name = text(p.name, 40, id)
    if (seen.has(id)) bad(`Two panels have the id "${id}". Every panel needs its own.`)
    seen.add(id)
    const on = edgeRef(p.on)
    if (p.on !== undefined && p.on !== null && !on) bad(`${name}: "on" should look like "front.top" (a panel id, a dot, and top, right, bottom or left).`)
    const outline = points(p.outline)
    if (p.outline !== undefined && p.outline !== null && !outline) bad(`${name}: "outline" needs at least three [x, y] points.`)
    return {
      id,
      name,
      role: pick(p.role, ['wall', 'lid', 'tuck', 'dust', 'glue', 'flap'] as const, 'wall', `The role of ${name}`),
      on,
      w: opt(p, 'w'),
      h: opt(p, 'h'),
      wTop: opt(p, 'wTop'),
      wBottom: opt(p, 'wBottom'),
      hLeft: opt(p, 'hLeft'),
      hRight: opt(p, 'hRight'),
      offset: opt(p, 'offset') ?? 0,
      fold: opt(p, 'fold') ?? 90,
      step: typeof p.step === 'number' ? p.step : undefined,
      layer: typeof p.layer === 'number' ? Math.max(0, Math.min(6, p.layer)) : undefined,
      shape: pick(p.shape, FLAP_SHAPES, p.role === 'tuck' ? 'tuck' : p.role === 'dust' ? 'dust' : p.role === 'glue' ? 'glue' : 'rect', `The shape of ${name}`),
      radius: opt(p, 'radius') ?? 0,
      outline,
      cutouts: list(p.cutouts).slice(0, 12).map((c): CutoutSpec => {
        const pts = points(c.points)
        const shape = pick(c.shape, CUTOUTS, pts ? 'custom' : 'rect', `A cut-out in ${name}`)
        if (shape === 'custom' && !pts) bad(`A custom cut-out in ${name} needs "points".`)
        return {
          shape,
          x: opt(c, 'x'),
          y: opt(c, 'y'),
          w: shape === 'custom' ? 0 : need(c, 'w', `A cut-out in ${name}`),
          h: shape === 'custom' ? 0 : (opt(c, 'h') ?? need(c, 'w', `A cut-out in ${name}`)),
          radius: opt(c, 'radius') ?? 0,
          open: typeof c.open === 'boolean' ? c.open : shape === 'euro',
          points: pts,
        }
      }),
    }
  })
  if (!panels.length) bad('A folded design needs a list of "panels".')
  for (const p of panels) if (p.on && !seen.has(p.on.panel)) bad(`${p.name} is attached to "${p.on.panel}", but there is no panel with that id.`)

  const pieces = list(raw.pieces).slice(0, 6).map((p): PieceSpec => {
    const root = text(p.root, 40)
    const panel = panels.find((q) => q.id === root)
    if (!panel || panel.on) bad(`"pieces" mentions "${root}", which has to be a panel without "on".`)
    const shift = Array.isArray(p.shift) && p.shift.length === 2 && p.shift.every(num) ? (p.shift as [Num, Num]) : ([0, 0] as [Num, Num])
    return {
      root,
      face: pick(p.face, ['front', 'back', 'left', 'right', 'up', 'down'] as const, 'front', `The "face" of ${root}`),
      lift: opt(p, 'lift') ?? 0,
      shift,
      enters: pick(p.enters, ['above', 'front', 'side'] as const, 'above', `The "enters" of ${root}`),
    }
  })

  const joins: [EdgeRef, EdgeRef][] = []
  for (const j of Array.isArray(raw.joins) ? raw.joins.slice(0, 40) : []) {
    const a = Array.isArray(j) ? edgeRef(j[0]) : undefined
    const b = Array.isArray(j) ? edgeRef(j[1]) : undefined
    if (!a || !b || !seen.has(a.panel) || !seen.has(b.panel)) bad(`The join ${JSON.stringify(j)} should be two edges such as ["back.left", "side.right"], using panel ids from the design.`)
    else joins.push([a, b])
  }
  return { ...common, shape: { type: 'folded', thickness: opt(raw, 'thickness') ?? 0.4, panels, pieces, joins } }

  function edgeRef(v: unknown): EdgeRef | undefined {
    if (typeof v !== 'string') return undefined
    const dot = v.lastIndexOf('.')
    const side = v.slice(dot + 1).trim() as Side
    return dot > 0 && SIDES.includes(side) ? { panel: v.slice(0, dot).trim(), side } : undefined
  }
}
