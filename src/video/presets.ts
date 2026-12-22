import { nearestTurn, newId, type CamView, type ShotClip } from './timeline'

/** Camera distance (1 = the folded product fits) and height needed to see the product at some point of its fold. */
interface Framing {
  zoom: number
  lift: number
}
/** Facts about the current product that ready-made moves need. */
export interface ProductInfo {
  foldable: boolean
  flat: Framing
  half: Framing
}
/** The moment in the fold when the flaps stick out the most. */
export const HALF_FOLD = 0.62

export interface Preset {
  id: string
  name: string
  hint: string
  foldOnly?: boolean
  build: (p: ProductInfo) => Omit<ShotClip, 'id' | 'kind'>[]
}

const TURN = Math.PI * 2
const CORNER = 0.574 // front-right corner, the app's default angle
const EYE = 1.27

const view = (v: Partial<CamView>): CamView => ({ az: CORNER, polar: EYE, zoom: 1, target: [0, 0, 0], fold: 1, ...v })
const shot = (name: string, v: Partial<CamView>, travel: number, hold: number, ease: 'smooth' | 'linear' = 'smooth') => ({
  name,
  view: view(v),
  travel,
  hold,
  ease,
})
const flat = (p: ProductInfo): Partial<CamView> => ({ az: 0.3, polar: 1.4, zoom: p.flat.zoom, target: [0, p.flat.lift, 0], fold: 0 })
const half = (p: ProductInfo): Partial<CamView> => ({ az: 0.45, polar: 1.33, zoom: p.half.zoom, target: [0, p.half.lift, 0], fold: HALF_FOLD })

const foldUp = (p: ProductInfo) => [shot('Flat sheet', flat(p), 1, 0.6), shot('Folding', half(p), 2.8, 0), shot('Folded box', {}, 2.2, 0.8)]
const spin = () => [shot('Spin start', { polar: 1.32 }, 1, 0), shot('Full spin', { az: CORNER + TURN, polar: 1.32 }, 8, 0, 'linear')]
/** Boxes are printed all over; on bottles and jars the label sits on the lower half. */
const closeUp = (p: ProductInfo) => [
  shot('Close-up, top', { az: 0.12, polar: 1.42, zoom: 0.44, target: [0, p.foldable ? 0.4 : 0.05, 0] }, 1.8, 0),
  shot('Close-up, bottom', { az: 0.42, polar: 1.42, zoom: 0.44, target: [0, p.foldable ? -0.3 : -0.35, 0] }, 4, 0),
]

export const PRESETS: Preset[] = [
  {
    id: 'showcase',
    name: 'Full showcase',
    hint: 'A complete product video, from opening to final shot',
    build: (p) => [
      ...(p.foldable ? foldUp(p) : [shot('Opening', { zoom: 1.9, az: 0 }, 1, 0.3), shot('Arrive', {}, 2.5, 0.4)]),
      shot('Full spin', { az: CORNER + TURN, polar: 1.32 }, 6, 0),
      ...closeUp(p).map((s) => ({ ...s, view: { ...s.view, az: s.view.az + TURN } })),
      shot('Final shot', { az: CORNER + TURN, zoom: 1.05 }, 2, 1.5),
    ],
  },
  { id: 'spin', name: 'Turntable', hint: 'One full turn at a steady speed. Loops perfectly', build: spin },
  { id: 'fold', name: 'Fold it up', hint: 'The flat sheet folds itself into the box', foldOnly: true, build: foldUp },
  {
    id: 'unfold',
    name: 'Unfold',
    hint: 'The box opens out into its flat sheet',
    foldOnly: true,
    build: (p) => [shot('Folded box', {}, 1, 0.6), shot('Unfolding', half(p), 2.2, 0), shot('Flat sheet', flat(p), 2.8, 1)],
  },
  {
    id: 'zoom',
    name: 'Zoom-in reveal',
    hint: 'Starts far away and glides in',
    build: () => [shot('Far away', { zoom: 2.4, az: 0.1, polar: 1.4 }, 1, 0.2), shot('Up close', { zoom: 0.92 }, 4, 1)],
  },
  {
    id: 'orbit',
    name: 'Slow orbit',
    hint: 'Drifts from one side of the front to the other',
    build: () => [shot('Left side', { az: -0.75, polar: 1.45, zoom: 0.95 }, 1.5, 0), shot('Right side', { az: 0.75, polar: 1.2, zoom: 0.95 }, 6, 0.3)],
  },
  {
    id: 'crane',
    name: 'From above',
    hint: 'Looks down from the top, then swoops to eye level',
    build: () => [shot('From above', { az: 0, polar: 0.3, zoom: 1.1 }, 1.5, 0.3), shot('Eye level', { az: 0.4, polar: 1.42 }, 4, 0.8)],
  },
  { id: 'closeup', name: 'Close-up pan', hint: 'Slides down the front to show the details', build: closeUp },
]

/** Clips for a ready-made move, joined on to whatever the timeline already ends with. */
export function presetClips(preset: Preset, info: ProductInfo, last: CamView | null): ShotClip[] {
  const clips = preset.build(info)
  const shift = last ? nearestTurn(clips[0].view.az, last.az) - clips[0].view.az : 0
  return clips.map((c) => ({ ...c, id: newId(), kind: 'shot', view: { ...c.view, az: c.view.az + shift } }))
}
