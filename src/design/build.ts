import type { Dieline, Params, Template } from '../dieline/types'
import { evaluate, type Num } from './expr'
import { buildFolded } from './folded'
import { buildPillow, buildPouch } from './soft'
import { buildRound } from './round'
import { readDesign, type DesignSpec } from './spec'

/** Works out a number from the design's sizes, naming the part in any error. */
export type Calc = (n: Num, what: string) => number

/** Thrown when a design can't be drawn at all. The message is in plain words. */
export class DesignError extends Error {}

export function buildDesign(spec: DesignSpec, params: Params): Dieline {
  const vars: Record<string, number> = {}
  for (const s of spec.sizes) vars[s.key] = Number(params[s.key] ?? s.value)
  const calc: Calc = (n, what) => {
    let v: number
    try {
      v = evaluate(n, vars)
    } catch (e) {
      throw new DesignError(`${what}: ${(e as Error).message}.`)
    }
    if (Math.abs(v) > 3000) throw new DesignError(`${what} comes out at ${Math.round(v)} mm, which is too big.`)
    return v
  }
  const { shape } = spec
  if (shape.type === 'round') return buildRound(shape, calc)
  if (shape.type === 'pouch') return buildPouch(shape, calc)
  if (shape.type === 'pillow') return buildPillow(shape, calc)
  return buildFolded(shape, calc)
}

/** A design she made. The recipe is kept as Claude wrote it, and is checked again every time it is opened. */
export interface SavedDesign {
  id: string
  source: string
}

const opened = new Map<string, DesignSpec | null>()
export function specOf(d: SavedDesign): DesignSpec | null {
  if (!opened.has(d.source)) opened.set(d.source, readDesign(d.source).spec ?? null)
  return opened.get(d.source)!
}

const templates = new WeakMap<SavedDesign, Template>()
/** Makes a saved design behave like one of the built-in shapes. */
export function designTemplate(d: SavedDesign): Template | null {
  const known = templates.get(d)
  if (known) return known
  const spec = specOf(d)
  if (!spec) return null
  const t: Template = {
    id: d.id,
    name: spec.name,
    category: 'My designs',
    description: spec.about,
    params: spec.sizes.map((s) => ({ key: s.key, label: s.label, type: 'length', default: s.value, min: s.min, max: s.max })),
    build: (p) => buildDesign(spec, p),
  }
  templates.set(d, t)
  return t
}
