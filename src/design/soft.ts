import type { Dieline, Guide, Panel, Pt, SoftInfo } from '../dieline/types'
import { DesignError, type Calc } from './build'
import { cutoutShape, roundCorners } from './outline'
import type { PillowShape, PouchShape } from './spec'

const rect = (x0: number, y0: number, x1: number, y1: number): Pt[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]

/** Stand-up pouch or flat sachet: front, bottom gusset and back in one strip, the way printers lay them out. */
export function buildPouch(s: PouchShape, calc: Calc): Dieline {
  const problems: string[] = []
  const W = calc(s.width, 'The pouch width')
  const H = calc(s.height, 'The pouch height')
  if (W < 20 || H < 20) throw new DesignError('The pouch has to be at least 20 mm wide and high.')
  const seal = Math.min(W * 0.2, Math.max(3, calc(s.seal, 'The side seal')))
  const holeSize: [number, number] | null = s.hole === 'euro' ? [Math.min(30, W * 0.4), 9] : s.hole === 'round' ? [7, 7] : null
  const topSeal = Math.min(H * 0.35, Math.max(calc(s.topSeal, 'The top seal'), holeSize ? holeSize[1] + 10 : 5))
  let gusset = Math.max(0, calc(s.gusset, 'The bottom gusset'))
  if (gusset > W * 0.9) {
    problems.push('The bottom gusset was wider than the pouch, so it was made smaller.')
    gusset = W * 0.9
  }
  const depth = gusset || Math.min(W * 0.6, Math.max(4, calc(s.depth, 'The pouch depth')))
  const radius = Math.min(topSeal * 0.9, W / 4, Math.max(0, calc(s.radius, 'The corner radius')))
  const hole = holeSize ? cutoutShape(s.hole === 'euro' ? 'euro' : 'oval', holeSize[0], holeSize[1], 0).map(([x, y]): Pt => [x + W / 2, y + topSeal / 2]) : null

  const y1 = H
  const y2 = H + gusset
  const y3 = 2 * H + gusset
  const flip = ([x, y]: Pt): Pt => [W - x, y3 - y]
  const front = roundCorners([[0, 0, radius], [W, 0, radius], [W, y1], [0, y1]])
  const panels: Panel[] = [{ id: 'front', name: 'Front', kind: 'wall', poly: front, holes: hole ? [hole] : undefined }]
  if (gusset) panels.push({ id: 'gusset', name: 'Bottom gusset', kind: 'lid', poly: rect(0, y1, W, y2), parent: 'front', hinge: [[0, y1], [W, y1]] })
  panels.push({
    id: 'back',
    name: 'Back',
    kind: 'wall',
    poly: roundCorners([[0, y2], [W, y2], [W, y3, radius], [0, y3, radius]]),
    parent: gusset ? 'gusset' : 'front',
    hinge: [[0, y2], [W, y2]],
    holes: hole ? [hole.map(flip)] : undefined,
    labelRotate: 180,
  })

  const guides: Guide[] = []
  const zip = calc(s.zip, 'The zip position')
  if (zip > topSeal && zip < H * 0.6) {
    guides.push({ name: 'Zip', seg: [[0, zip], [W, zip]] }, { name: 'Zip', seg: [[0, y3 - zip], [W, y3 - zip]] })
  }
  guides.push({ name: 'Tear here', seg: [[0, topSeal + 2], [W, topSeal + 2]] })

  const strips = [rect(0, 0, W, topSeal), rect(0, topSeal, seal, y3 - topSeal), rect(W - seal, topSeal, W, y3 - topSeal), rect(0, y3 - topSeal, W, y3)]
  const soft: SoftInfo = { style: 'pouch', width: W, height: H, depth, gusset, seal, topSeal, radius, hole, sideways: false, origin: [0, 0] }
  return {
    mode: 'soft',
    panels,
    creases: gusset ? [[[0, y1 + gusset / 2], [W, y1 + gusset / 2]]] : [],
    glueZones: strips,
    guides,
    soft,
    thickness: 0.1,
    problems,
  }
}

/** How far the curved crease of a pillow box dips in, across the width (-1 to 1). */
export const pillowCurve = (u: number) => 1 - u * u

export function buildPillow(s: PillowShape, calc: Calc): Dieline {
  const problems: string[] = []
  const w = calc(s.width, 'The pillow box width')
  const h = calc(s.height, 'The pillow box height')
  const D = calc(s.depth, 'The pillow box depth')
  const sideways = s.ends === 'sides'
  // W runs across the curved ends, L from one end to the other.
  const [W, L] = sideways ? [h, w] : [w, h]
  if (W < 15 || L < 20 || D < 3) throw new DesignError('The pillow box is too small to fold.')
  if (D > L * 0.6) problems.push('The pillow box is very deep for its length, so the two curved ends nearly touch.')
  const glueW = Math.max(6, Math.min(25, calc(s.glue, 'The glue flap')))
  const a = Math.min(D, L * 0.8) / 2
  const N = 28

  const crease = (x0: number, end: number, dir: 1 | -1): Pt[] => Array.from({ length: N + 1 }, (_, i) => [x0 + (W * i) / N, end + dir * a * pillowCurve((2 * i) / N - 1)])
  const panels: Panel[] = []
  const creases: Pt[][] = []
  const add = (id: string, name: string, x0: number, parent?: string) => {
    const top = crease(x0, 0, 1)
    const bottom = crease(x0, L, -1)
    creases.push(top, bottom)
    panels.push({
      id,
      name,
      kind: 'wall',
      poly: [...top, ...bottom.slice().reverse()],
      parent,
      hinge: parent ? [[x0, 0], [x0, L]] : undefined,
    })
    const flap = (which: 'Top' | 'Bottom', line: Pt[], end: number, dir: 1 | -1) => {
      const outer = crease(x0, end, dir)
      panels.push({ id: `${id}${which}`, name: 'End flap', kind: 'flap', poly: [...outer, ...line.slice(1, -1).reverse()] })
    }
    flap('Top', top, 0, -1)
    flap('Bottom', bottom, L, 1)
  }
  add('front', 'Front', 0)
  add('back', 'Back', W, 'front')
  panels.push({
    id: 'glue',
    name: 'Glue',
    kind: 'glue',
    poly: [[2 * W, 0], [2 * W + glueW, glueW * 0.4], [2 * W + glueW, L - glueW * 0.4], [2 * W, L]],
    parent: 'back',
    hinge: [[2 * W, 0], [2 * W, L]],
  })

  const soft: SoftInfo = { style: 'pillow', width: W, height: L, depth: a * 2, gusset: 0, seal: 0, topSeal: 0, radius: 0, hole: null, sideways, origin: [0, 0] }
  if (sideways) {
    // Turn the whole sheet a quarter so the artwork still reads the right way up.
    const turn = ([x, y]: Pt): Pt => [y, W * 2 + glueW - x]
    for (const p of panels) {
      // The back hangs off the front's top edge, so its artwork goes on upside down.
      if (p.id === 'back') p.labelRotate = 180
      p.poly = p.poly.map(turn)
      if (p.hinge) p.hinge = [turn(p.hinge[0]), turn(p.hinge[1])]
    }
    return { mode: 'soft', panels, creases: creases.map((c) => c.map(turn)), soft: { ...soft, origin: [0, W * 2 + glueW] }, thickness: 0.4, problems }
  }
  return { mode: 'soft', panels, creases, soft, thickness: 0.4, problems }
}
