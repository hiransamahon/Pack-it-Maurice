/** A point on the flat dieline, in millimetres. x to the right, y downwards (like Illustrator/SVG). */
export type Pt = [number, number]
export type Seg = [Pt, Pt]

export type PanelKind = 'wall' | 'lid' | 'tuck' | 'dust' | 'glue' | 'flap'

/**
 * One piece of board between fold lines.
 * Panels form a tree: every panel except the root hangs off its parent along a hinge (fold line).
 */
export interface Panel {
  id: string
  name: string
  poly: Pt[]
  kind: PanelKind
  parent?: string
  /** The fold line shared with the parent panel. */
  hinge?: Seg
  /** Fold angle in degrees when fully folded. Positive folds away from the printed side (inwards). */
  fold?: number
  /** Inner flaps sit slightly inside the box so they don't fight with outer faces. */
  layer?: number
  /** When this panel moves during the fold animation, as [start, end] in 0..1. */
  timing?: [number, number]
  /** Cut-outs inside this panel (windows, hang holes). */
  holes?: Pt[][]
  /** Show the safe-zone guide on this panel. Defaults to true for walls and lids. */
  printable?: boolean
}

export interface Guide {
  name: string
  seg: Seg
}

export interface WrapInfo {
  container: 'bottle' | 'jar' | 'can'
  finish: string
  diameter: number
  containerHeight: number
  labelHeight: number
  labelBottom: number
  /** Printed width that wraps around the container (circumference). */
  wrapWidth: number
}

export interface Dieline {
  /** 'fold' = folding carton built from the panel tree. 'wrap' = label wrapped round a container. */
  mode: 'fold' | 'wrap'
  panels: Panel[]
  /** Extra glue areas that are not separate panels (e.g. label overlap). */
  glueZones?: Pt[][]
  /** Non-printing helper lines (e.g. "front centre"). */
  guides?: Guide[]
  wrap?: WrapInfo
  /** Board thickness in mm, used to keep inner flaps inside in 3D. */
  thickness: number
}

export type ParamDef =
  | {
      key: string
      label: string
      type: 'length'
      default: number
      min: number
      max: number
      help?: string
    }
  | {
      key: string
      label: string
      type: 'select'
      default: string
      options: { value: string; label: string }[]
      help?: string
    }

export type Params = Record<string, number | string>

export interface Template {
  id: string
  name: string
  category: 'Boxes' | 'Sleeves' | 'Labels'
  description: string
  params: ParamDef[]
  build: (p: Params) => Dieline
}
