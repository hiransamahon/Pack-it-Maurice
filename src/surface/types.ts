import type { Placement } from '../artwork/placement'
import type { FoilStyle, Relief } from '../store'

/** A printing effect on part of the packaging, such as gold foil on the logo. */
export interface Effect {
  id: string
  foil: FoilStyle
  relief: Relief
  /** Where it goes: everything of one colour in the artwork, or the dark areas of a separate picture. */
  from: 'colour' | 'file'
  colour: string
  /** How different a colour may be and still count, 1–100. */
  reach: number
}

export type StickerShape = 'picture' | 'rect' | 'round'
export type StickerMaterial = 'paper' | 'gloss' | 'clear' | 'kraft' | 'gold' | 'silver'

/** A label stuck on top of the finished packaging. It isn't printed with it. */
export interface Sticker {
  id: string
  name: string
  shape: StickerShape
  material: StickerMaterial
  placement: Placement
}

export type Paper = 'smooth' | 'fine' | 'cotton' | 'linen' | 'kraft' | 'flute' | 'own'
export interface PaperChoice {
  paper: Paper
  /** How deep the texture is, 0–100. */
  paperDepth: number
  /** Only for her own texture: how wide one copy of the picture is, in mm. */
  paperSize: number
}

/** Pictures that belong to a packaging, besides its artwork. */
export const BUMP = 'bump'
/** Before there could be several effects, the only one was kept under this name. */
export const FIRST_EFFECT = 'foil'
export const effectSlot = (id: string) => (id === FIRST_EFFECT ? 'foil' : `fx-${id}`)
export const stickerSlot = (id: string) => `st-${id}`
