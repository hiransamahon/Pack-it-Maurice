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
  /** Which holes are open (handles, hang holes) rather than windows with clear film. */
  openHoles?: boolean[]
  /** Show the safe-zone guide on this panel. Defaults to true for walls and lids. */
  printable?: boolean
  /** Turns the panel's name on the dieline, to show which way up its artwork goes. */
  labelRotate?: number
  /** Where to write the name, for shapes whose middle isn't obvious. */
  labelAt?: Pt
}

export type Face = 'front' | 'back' | 'left' | 'right' | 'up' | 'down'

/** One separate sheet of a product, e.g. the lid of a two-piece box. */
export interface Piece {
  /** The panel the rest of the piece hangs from. */
  root: string
  /** Which way the root panel's printed side points once folded. */
  face: Face
  /** Height of the folded piece above the floor. */
  lift: number
  /** Position relative to the first piece: [to the right, towards the viewer]. */
  shift: [number, number]
  /** How the piece arrives in the fold animation. */
  enters: 'above' | 'front' | 'side'
}

/** A label on a round container. Flat positions are where it sits on the dieline. */
export interface RoundLabel {
  id: string
  /** Radius of the container at the label's bottom and top edge. */
  r0: number
  r1: number
  /** Height of the label's bottom edge, and how much height it covers. */
  bottom: number
  rise: number
  /** Turn round the container in radians: 0 faces the camera. */
  facing: number
  /** Label outline on the flat sheet. */
  poly: Pt[]
  /** The point on the flat sheet that ends up at the centre of the label. */
  centre: Pt
  /** True when the label goes all the way round. */
  full: boolean
}

export interface RoundPart {
  name: string
  material: string
  color: string
  /** [radius, height] from the bottom up. */
  profile: Pt[]
}

export interface RoundInfo {
  parts: RoundPart[]
  labels: RoundLabel[]
  fill?: { color: string; profile: Pt[] }
}

/** Pouches and pillow boxes: products with curved sides rather than flat panels. */
export interface SoftInfo {
  style: 'pouch' | 'pillow'
  width: number
  height: number
  /** Front to back when full. */
  depth: number
  /** Pouch: bottom gusset (0 for a flat sachet). */
  gusset: number
  seal: number
  topSeal: number
  radius: number
  hole: Pt[] | null
  /** Pillow box: the curved ends are at the sides instead of top and bottom. */
  sideways: boolean
  /** Moves from the product's own flat drawing to the dieline sheet. */
  origin: Pt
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
  /** 'fold' = folding carton built from the panel tree. 'wrap' = labels on a round container. 'soft' = pouch or pillow box. */
  mode: 'fold' | 'wrap' | 'soft'
  panels: Panel[]
  /** Extra glue areas that are not separate panels (e.g. label overlap). */
  glueZones?: Pt[][]
  /** Non-printing helper lines (e.g. "front centre"). */
  guides?: Guide[]
  /** Extra crease lines, e.g. curved ones, that are not straight hinges. */
  creases?: Pt[][]
  /** Separate sheets. Left out when there is just one that faces the camera. */
  pieces?: Piece[]
  wrap?: WrapInfo
  round?: RoundInfo
  soft?: SoftInfo
  /** Things that don't quite work, in plain words. */
  problems?: string[]
  /** Board thickness in mm, used to keep inner flaps inside in 3D. */
  thickness: number
  /** Length, width and height of the finished box, measured inside and outside. */
  real?: { inside: [number, number, number]; outside: [number, number, number] }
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
  category: 'Boxes' | 'Sleeves' | 'Labels' | 'My designs'
  description: string
  params: ParamDef[]
  build: (p: Params) => Dieline
}
