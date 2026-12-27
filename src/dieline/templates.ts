import type { Panel, Params, Pt, Seg, Template, ParamDef } from './types'

const num = (p: Params, k: string) => Number(p[k])

export const rect = (x0: number, y0: number, x1: number, y1: number): Pt[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
]

/**
 * Builds a flap that hangs off edge a→b, on the side away from `inside` (a point inside the parent panel).
 * `profile` is a list of [distance along the edge from a, distance out from the edge], in mm.
 */
export function flapOnEdge(a: Pt, b: Pt, inside: Pt, profile: [number, number][]): Pt[] {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const L = Math.hypot(dx, dy)
  const u: Pt = [dx / L, dy / L]
  let n: Pt = [-u[1], u[0]]
  if (n[0] * (inside[0] - a[0]) + n[1] * (inside[1] - a[1]) > 0) n = [-n[0], -n[1]]
  return profile.map(([s, h]) => [a[0] + u[0] * s + n[0] * h, a[1] + u[1] * s + n[1] * h])
}

const along = (a: Pt, b: Pt, s: number): Pt => {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1])
  return [a[0] + ((b[0] - a[0]) / L) * s, a[1] + ((b[1] - a[1]) / L) * s]
}

const edgeLen = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1])

/** Tuck flap with rounded corners. */
function tuckProfile(Lb: number, h: number, inset: number): [number, number][] {
  const r = Math.max(1, Math.min(h * 0.6, (Lb - 2 * inset) * 0.25))
  const pts: [number, number][] = [[inset, 0], [inset, h - r]]
  const n = 6
  for (let k = 1; k <= n; k++) {
    const t = (k / n) * (Math.PI / 2)
    pts.push([inset + r - r * Math.cos(t), h - r + r * Math.sin(t)])
  }
  for (let k = 0; k <= n; k++) {
    const t = (k / n) * (Math.PI / 2)
    pts.push([Lb - inset - r + r * Math.sin(t), h - r + r * Math.cos(t)])
  }
  pts.push([Lb - inset, 0])
  return pts
}

function dustProfile(Lb: number, h: number, inset: number): [number, number][] {
  return [
    [inset, 0],
    [inset, h * 0.35],
    [inset + Math.min(h * 0.3, Lb * 0.3), h],
    [Lb - inset - Math.min(h * 0.12, Lb * 0.15), h],
    [Lb - inset, h * 0.55],
    [Lb - inset, 0],
  ]
}

function glueProfile(Lb: number, w: number): [number, number][] {
  const taper = Math.min(w * 0.35, Lb / 4)
  return [
    [0, 0],
    [taper, w],
    [Lb - taper, w],
    [Lb, 0],
  ]
}

const T_WALL1: [number, number] = [0, 0.35]
const T_WALL2: [number, number] = [0.05, 0.4]
const T_GLUE: [number, number] = [0.1, 0.35]
const T_CLOSE: [number, number] = [0.25, 0.5]
const T_DUST: [number, number] = [0.5, 0.68]
// As on a real carton, the tuck flap bends first and then slides in as the lid closes.
const T_LID: [number, number] = [0.68, 1]
const T_TUCK: [number, number] = [0.56, 0.74]

/** What the typed sizes stand for. Boxes made before there was a choice are measured between the creases. */
type Sizing = 'inside' | 'outside' | 'crease'
const SIZING: ParamDef = {
  key: 'sizing',
  label: 'These sizes are',
  type: 'select',
  default: 'inside',
  options: [
    { value: 'inside', label: 'Inside: what has to fit in' },
    { value: 'outside', label: 'Outside: the finished box' },
    { value: 'crease', label: 'Crease to crease (no adjustment)' },
  ],
}

/**
 * Distances between creases for a box of the typed size. Board bends around its middle, so a wall is one thickness
 * longer than the space inside it and one shorter than the box is outside. With closing flaps, the side flaps lie
 * under the lids and take up some height as well.
 */
function between(p: Params, closes: boolean) {
  const t = num(p, 'thickness')
  const sizing = (p.sizing ?? 'crease') as Sizing
  const by = { inside: t, outside: -t, crease: 0 }[sizing]
  const [l, w, h] = [num(p, 'length'), num(p, 'width'), num(p, 'height')]
  // The ends of a sleeve are simply cut, so its height needs no allowance.
  const [L, W, D] = [l + by, w + by, closes ? h + (sizing === 'inside' ? 3 * t : by) : h].map((v) => Math.max(v, 3))
  const round = (v: number) => Math.round(v * 100) / 100
  const real = {
    inside: [L - t, W - t, closes ? D - 3 * t : D].map(round) as [number, number, number],
    outside: [L + t, W + t, closes ? D + t : D].map(round) as [number, number, number],
  }
  return { L, W, D, t, adjusted: sizing !== 'crease', real }
}

/**
 * Front / sides / back / glue flap tube shared by tuck boxes and sleeves. When `adjusted`, the last wall is a little
 * narrower, so that its cut edge doesn't stick out past the corner once it's glued. `drop` lowers the creases at the
 * top and bottom of the side walls, so that their flaps lie flat under the lids.
 */
function tube(L: number, W: number, D: number, glueW: number, { t, adjusted, drop = 0 }: { t: number; adjusted: boolean; drop?: number }) {
  const g = glueW
  const last = adjusted ? W - Math.max(0.2, t / 2) : W
  const x = { back: g, side1: g + L, front: g + L + W, side2: g + 2 * L + W, end: g + 2 * L + W + last }
  const [top, foot] = [drop, D - drop]
  const front: Panel = { id: 'front', name: 'Front', kind: 'wall', poly: rect(x.front, 0, x.front + L, D) }
  const side1: Panel = {
    id: 'side1',
    name: 'Left side',
    kind: 'wall',
    poly: rect(x.side1, top, x.front, foot),
    parent: 'front',
    hinge: [[x.front, top], [x.front, foot]],
    fold: 90,
    timing: T_WALL1,
  }
  const back: Panel = {
    id: 'back',
    name: 'Back',
    kind: 'wall',
    poly: rect(x.back, 0, x.side1, D),
    parent: 'side1',
    hinge: [[x.side1, top], [x.side1, foot]],
    fold: 90,
    timing: T_WALL2,
  }
  const glueHinge: Seg = [[x.back, 0], [x.back, D]]
  const glue: Panel = {
    id: 'glue',
    name: 'Glue',
    kind: 'glue',
    poly: flapOnEdge(glueHinge[0], glueHinge[1], [x.back + 1, D / 2], glueProfile(D, g)),
    parent: 'back',
    hinge: glueHinge,
    fold: 90,
    layer: 1,
    timing: T_GLUE,
    printable: false,
  }
  const side2: Panel = {
    id: 'side2',
    name: 'Right side',
    kind: 'wall',
    poly: rect(x.side2, top, x.end, foot),
    parent: 'front',
    hinge: [[x.side2, top], [x.side2, foot]],
    fold: 90,
    timing: T_CLOSE,
  }
  return { x, panels: [front, side1, back, glue, side2] }
}

function closure(
  on: Panel,
  edge: Seg,
  depth: number,
  tuckH: number,
  inset: number,
  where: 'Top' | 'Bottom',
): Panel[] {
  const [a, b] = edge
  const insidePt: Pt = [(on.poly[0][0] + on.poly[2][0]) / 2, (on.poly[0][1] + on.poly[2][1]) / 2]
  const lidPoly = flapOnEdge(a, b, insidePt, [
    [0, 0],
    [0, depth],
    [edgeLen(a, b), depth],
    [edgeLen(a, b), 0],
  ])
  const lid: Panel = {
    id: `lid${where}`,
    name: `${where} lid`,
    kind: 'lid',
    poly: lidPoly,
    parent: on.id,
    hinge: [a, b],
    fold: 90,
    timing: T_LID,
  }
  // Far edge of the lid, in the same direction as the base edge.
  const fa = lidPoly[1]
  const fb = lidPoly[2]
  const tuckPoly = flapOnEdge(fa, fb, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], tuckProfile(edgeLen(fa, fb), tuckH, inset))
  const tuck: Panel = {
    id: `tuck${where}`,
    name: 'Tuck',
    kind: 'tuck',
    poly: tuckPoly,
    parent: lid.id,
    hinge: [along(fa, fb, inset), along(fa, fb, edgeLen(fa, fb) - inset)],
    fold: 90,
    layer: 1,
    timing: T_TUCK,
    printable: false,
  }
  return [lid, tuck]
}

function dust(on: Panel, edge: Seg, h: number, inset: number, id: string): Panel {
  const [a, b] = edge
  const insidePt: Pt = [(on.poly[0][0] + on.poly[2][0]) / 2, (on.poly[0][1] + on.poly[2][1]) / 2]
  return {
    id,
    name: 'Dust flap',
    kind: 'dust',
    poly: flapOnEdge(a, b, insidePt, dustProfile(edgeLen(a, b), h, inset)),
    parent: on.id,
    hinge: [along(a, b, inset), along(a, b, edgeLen(a, b) - inset)],
    fold: 90,
    layer: 1,
    timing: T_DUST,
    printable: false,
  }
}

function windowHole(L: number, D: number, x0: number, shape: string, size: string): Pt[] | null {
  if (shape === 'none') return null
  const f = size === 'large' ? 0.7 : 0.45
  const w = L * f
  const h = Math.min(D * f, D - 20)
  const cx = x0 + L / 2
  const cy = D * 0.45
  const pts: Pt[] = []
  if (shape === 'oval') {
    for (let k = 0; k < 48; k++) {
      const t = (k / 48) * Math.PI * 2
      pts.push([cx + (w / 2) * Math.cos(t), cy + (h / 2) * Math.sin(t)])
    }
    return pts
  }
  // Rounded rectangle
  const r = Math.min(w, h) * 0.12
  const corners: [number, number, number][] = [
    [cx + w / 2 - r, cy - h / 2 + r, -Math.PI / 2],
    [cx + w / 2 - r, cy + h / 2 - r, 0],
    [cx - w / 2 + r, cy + h / 2 - r, Math.PI / 2],
    [cx - w / 2 + r, cy - h / 2 + r, Math.PI],
  ]
  for (const [ccx, ccy, start] of corners)
    for (let k = 0; k <= 6; k++) {
      const t = start + (k / 6) * (Math.PI / 2)
      pts.push([ccx + r * Math.cos(t), ccy + r * Math.sin(t)])
    }
  return pts
}

const tuckEnd: Template = {
  id: 'tuck-end',
  name: 'Tuck end box',
  category: 'Boxes',
  description: 'The classic retail carton: cosmetics, tea, perfume, small products.',
  params: [
    {
      key: 'style',
      label: 'Style',
      type: 'select',
      default: 'reverse',
      options: [
        { value: 'reverse', label: 'Reverse tuck (lids on opposite sides)' },
        { value: 'straight', label: 'Straight tuck (both lids on the back)' },
      ],
    },
    SIZING,
    { key: 'length', label: 'Length (front width)', type: 'length', default: 60, min: 15, max: 600 },
    { key: 'width', label: 'Width (depth)', type: 'length', default: 40, min: 10, max: 600 },
    { key: 'height', label: 'Height', type: 'length', default: 120, min: 15, max: 800 },
    { key: 'tuck', label: 'Tuck flap', type: 'length', default: 15, min: 5, max: 60, help: 'How far the lid tucks into the box.' },
    { key: 'glue', label: 'Glue flap', type: 'length', default: 14, min: 6, max: 40 },
    { key: 'thickness', label: 'Board thickness', type: 'length', default: 0.4, min: 0.1, max: 3 },
    {
      key: 'window',
      label: 'Front window',
      type: 'select',
      default: 'none',
      options: [
        { value: 'none', label: 'No window' },
        { value: 'rect', label: 'Rounded rectangle' },
        { value: 'oval', label: 'Oval' },
      ],
    },
    {
      key: 'windowSize',
      label: 'Window size',
      type: 'select',
      default: 'small',
      options: [
        { value: 'small', label: 'Small' },
        { value: 'large', label: 'Large' },
      ],
    },
  ],
  build(p) {
    const { L, W, D, t, adjusted, real } = between(p, true)
    const inset = Math.max(0.5, t * 1.5)
    const tuckH = Math.min(num(p, 'tuck'), D * 0.6)
    const glueW = Math.min(num(p, 'glue'), W * 0.9)
    const drop = adjusted ? t : 0
    const { x, panels } = tube(L, W, D, glueW, { t, adjusted, drop })
    // The tuck flap slides in behind the front, so the lid stops one thickness short of it.
    const lid = adjusted ? W - t : W
    const [front, side1, back, , side2] = panels

    const win = windowHole(L, D, x.front, String(p.window), String(p.windowSize))
    if (win) front.holes = [win]

    const topOn = back
    const bottomOn = p.style === 'straight' ? back : front
    const topEdge: Seg = [[topOn.poly[0][0], 0], [topOn.poly[1][0], 0]]
    const botEdge: Seg = [[bottomOn.poly[0][0], D], [bottomOn.poly[1][0], D]]
    const dustH = Math.max(6, Math.min(L * 0.45, W * 0.85))

    const out = [
      ...panels,
      ...closure(topOn, topEdge, lid, tuckH, inset, 'Top'),
      ...closure(bottomOn, botEdge, lid, tuckH, inset, 'Bottom'),
      dust(side1, [[x.side1, drop], [x.front, drop]], dustH, inset, 'dust1t'),
      dust(side2, [[x.side2, drop], [x.end, drop]], dustH, inset, 'dust2t'),
      dust(side1, [[x.side1, D - drop], [x.front, D - drop]], dustH, inset, 'dust1b'),
      dust(side2, [[x.side2, D - drop], [x.end, D - drop]], dustH, inset, 'dust2b'),
    ]
    return { mode: 'fold', panels: out, thickness: t, real }
  },
}

const sleeve: Template = {
  id: 'sleeve',
  name: 'Sleeve',
  category: 'Sleeves',
  description: 'Open-ended wrap that slides over a tray, soap bar or another box.',
  params: [
    SIZING,
    { key: 'length', label: 'Length (front width)', type: 'length', default: 90, min: 15, max: 600 },
    { key: 'width', label: 'Width (depth)', type: 'length', default: 25, min: 5, max: 600 },
    { key: 'height', label: 'Height', type: 'length', default: 60, min: 10, max: 800 },
    { key: 'glue', label: 'Glue flap', type: 'length', default: 12, min: 6, max: 40 },
    { key: 'thickness', label: 'Board thickness', type: 'length', default: 0.4, min: 0.1, max: 3 },
  ],
  build(p) {
    const { L, W, D, t, adjusted, real } = between(p, false)
    const { panels } = tube(L, W, D, Math.min(num(p, 'glue'), W * 0.9), { t, adjusted })
    return { mode: 'fold', panels, thickness: t, real }
  },
}

const wrapLabel: Template = {
  id: 'wrap-label',
  name: 'Wrap-around label',
  category: 'Labels',
  description: 'Labels for bottles, jars and cans, sized to wrap all the way round.',
  params: [
    {
      key: 'container',
      label: 'Container',
      type: 'select',
      default: 'bottle',
      options: [
        { value: 'bottle', label: 'Bottle' },
        { value: 'jar', label: 'Jar' },
        { value: 'can', label: 'Can' },
      ],
    },
    {
      key: 'finish',
      label: 'Container look',
      type: 'select',
      default: 'clear',
      options: [
        { value: 'clear', label: 'Clear glass' },
        { value: 'amber', label: 'Amber glass' },
        { value: 'frosted', label: 'Frosted glass' },
        { value: 'white', label: 'White plastic' },
        { value: 'black', label: 'Matte black' },
        { value: 'aluminium', label: 'Aluminium' },
      ],
    },
    { key: 'diameter', label: 'Container diameter', type: 'length', default: 65, min: 15, max: 300 },
    { key: 'containerHeight', label: 'Container height', type: 'length', default: 200, min: 30, max: 500 },
    { key: 'labelHeight', label: 'Label height', type: 'length', default: 80, min: 10, max: 400 },
    { key: 'labelBottom', label: 'Label starts above base', type: 'length', default: 25, min: 0, max: 400 },
    { key: 'overlap', label: 'Glue overlap', type: 'length', default: 8, min: 0, max: 40 },
  ],
  build(p) {
    const dia = num(p, 'diameter')
    const H = num(p, 'labelHeight')
    const overlap = num(p, 'overlap')
    const circ = Math.PI * dia
    const panels: Panel[] = [
      { id: 'label', name: 'Label', kind: 'wall', poly: rect(0, 0, circ + overlap, H) },
    ]
    return {
      mode: 'wrap',
      panels,
      glueZones: overlap > 0 ? [rect(circ, 0, circ + overlap, H)] : [],
      guides: [
        { name: 'Front centre', seg: [[circ / 2, 0], [circ / 2, H]] },
        { name: 'Seam', seg: [[0, 0], [0, H]] },
      ],
      wrap: {
        container: String(p.container) as 'bottle' | 'jar' | 'can',
        finish: String(p.finish),
        diameter: dia,
        containerHeight: num(p, 'containerHeight'),
        labelHeight: H,
        labelBottom: num(p, 'labelBottom'),
        wrapWidth: circ,
      },
      thickness: 0.1,
    }
  },
}

export const TEMPLATES: Template[] = [tuckEnd, sleeve, wrapLabel]

/** Sizes as they were saved. A box from before sizes could be adjusted stays exactly the same, so its artwork still fits. */
export const savedParams = (t: Template, saved: Params | undefined): Params => ({
  ...defaultParams(t),
  ...(saved && saved.sizing === undefined && t.params.some((d) => d.key === 'sizing') ? { sizing: 'crease' } : {}),
  ...saved,
})

export const defaultParams = (t: Template): Params =>
  Object.fromEntries(t.params.map((d) => [d.key, d.default]))
