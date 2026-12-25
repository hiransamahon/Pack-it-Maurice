import type { LoadedArtwork } from '../artwork/load'
import { boardSize, composeArtwork, onBoard, spotOnSheet, type Placement } from '../artwork/placement'
import { boundsOf, type DielineGeometry } from '../dieline/geometry'
import type { Panel, Pt } from '../dieline/types'

/** Something to point out on the dieline: a line along an edge, or an area. */
export interface Mark {
  kind: 'line' | 'area'
  pts: Pt[]
}

export interface Finding {
  id: string
  /** good = fine, note = good to know, warn = worth a look, bad = fix before printing. */
  level: 'good' | 'note' | 'warn' | 'bad'
  title: string
  detail: string
  marks: Mark[]
}

const IN = 25.4
const inside = ([x, y]: Pt, poly: Pt[]) => {
  let hit = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}
const list = (names: string[]) => (names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)
const unique = <T,>(xs: T[]) => [...new Set(xs)]
const pause = () => new Promise((r) => setTimeout(r))

export interface CheckInput {
  geom: DielineGeometry
  artwork: LoadedArtwork
  placement: Placement | null
  bleed: number
  safe: number
}

/** Looks over the artwork for the mistakes that most often spoil a print run. */
export async function printCheck({ geom, artwork, placement, bleed, safe }: CheckInput): Promise<Finding[]> {
  const out: Finding[] = []
  const add = (id: string, level: Finding['level'], title: string, detail: string, marks: Mark[] = []) => out.push({ id, level, title, detail, marks })
  const { doc } = geom
  const board = boardSize(doc)
  const p = onBoard(placement, doc)
  const spot = (u: number, v: number) => spotOnSheet(p, doc, u, v)

  if (geom.dieline.problems?.length) add('shape', 'bad', 'The box itself needs attention', geom.dieline.problems.join(' '))

  // ---------- size and proportions ----------
  const pdf = artwork.pdf
  if (pdf && !placement) {
    const [w, h] = pdf.mm
    const off = Math.max(Math.abs(w - board.w), Math.abs(h - board.h))
    if (off <= 1) add('size', 'good', 'Right size', `The page is ${w.toFixed(0)} × ${h.toFixed(0)} mm, exactly like the template.`)
    else add('size', off > Math.max(board.w, board.h) * 0.02 ? 'warn' : 'note', 'The page is not the template’s size', `It is ${w.toFixed(0)} × ${h.toFixed(0)} mm and the template is ${board.w.toFixed(0)} × ${board.h.toFixed(0)} mm, so it was scaled to fit. Export with the template's own artboard, or unlock the artwork and place it yourself.`)
  }
  const stretch = p.w / artwork.width / (p.h / artwork.height)
  if (Math.abs(stretch - 1) > 0.025) {
    const by = Math.round((Math.max(stretch, 1 / stretch) - 1) * 100)
    add('stretch', by > 8 ? 'bad' : 'warn', 'The artwork is stretched', `It is ${by}% ${stretch > 1 ? 'wider' : 'taller'} than it should be, so circles look like ovals. Unlock the artwork and choose Fill or Fit to restore its proportions.`)
  }

  // ---------- sharpness ----------
  if (artwork.pixels) {
    const ppi = Math.min(artwork.pixels[0] / (p.w / IN), artwork.pixels[1] / (p.h / IN))
    sharpness(ppi, `The picture has ${artwork.pixels[0]} × ${artwork.pixels[1]} pixels, which gives ${Math.round(ppi)} pixels per inch at this size.`, [])
  } else if (pdf) {
    const sx = p.w / pdf.mm[0]
    const sy = p.h / pdf.mm[1]
    const pictures = pdf.images
      .map((i) => ({ ...i, ppi: Math.min(i.pixels[0] / ((i.mm[0] * sx) / IN), i.pixels[1] / ((i.mm[1] * sy) / IN)) }))
      .filter((i) => Math.min(i.mm[0] * sx, i.mm[1] * sy) > 5)
      .sort((a, b) => a.ppi - b.ppi)
    if (!pictures.length) add('sharp', 'good', 'Sharp at any size', 'The PDF is drawn with lines and shapes, so it prints sharply.')
    else {
      const soft = pictures.filter((i) => i.ppi < 180)
      sharpness(
        pictures[0].ppi,
        `The PDF has ${pictures.length === 1 ? 'one picture' : `${pictures.length} pictures`}. The least sharp has ${Math.round(pictures[0].ppi)} pixels per inch at this size.`,
        soft.map((i): Mark => ({ kind: 'area', pts: i.corners.map(([u, v]) => spot(u, v)) })),
      )
    }
  }
  function sharpness(ppi: number, facts: string, marks: Mark[]) {
    if (ppi >= 240) add('sharp', 'good', 'Sharp enough', facts)
    else if (ppi >= 180) add('sharp', 'note', 'Fairly sharp', `${facts} Printers like 300, but this is fine for most boxes.`)
    else if (ppi >= 110) add('sharp', 'warn', 'May look soft', `${facts} Printers like 300. Use a larger version of the picture if you have one.`, marks)
    else add('sharp', 'bad', 'Too blurry to print', `${facts} Printers like 300. It needs a picture with about ${(300 / ppi).toFixed(1)} times as many pixels each way, or it has to be smaller.`, marks)
  }

  await pause()

  // Everything below looks at the artwork as it will be printed.
  const s = Math.min(4, 2000 / Math.max(board.w, board.h)) // pixels per mm
  const canvas = composeArtwork(artwork.canvas, placement, doc, null, Math.max(board.w, board.h) * s)
  const W = canvas.width
  const H = canvas.height
  const px = canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, W, H).data
  const at = (q: Pt) => {
    const x = Math.round((q[0] - doc.minX) * s)
    const y = Math.round((q[1] - doc.minY) * s)
    return x < 0 || y < 0 || x >= W || y >= H ? -1 : (y * W + x) * 4
  }
  const blank = (i: number) => i < 0 || px[i + 3] < 128 || Math.min(px[i], px[i + 1], px[i + 2]) > 246
  await pause()

  // ---------- bleed ----------
  if (bleed < 1) add('bleed', 'warn', 'No bleed', 'Bleed is set to 0, so the smallest shift while cutting leaves a white edge. Most printers ask for 3 mm.')
  else {
    const gaps: Mark[] = []
    let missing = 0
    let inked = 0
    for (const ring of geom.outline) {
      const pts = every(ring, 1)
      let run: Pt[] = []
      const flush = () => {
        // A speck of white in a photo isn't a missing edge.
        if (run.length >= 4) {
          gaps.push({ kind: 'line', pts: run })
          missing += run.length
        }
        run = []
      }
      for (const { at: q, out: n } of pts) {
        const ink = !blank(at([q[0] - n[0] * 0.8, q[1] - n[1] * 0.8]))
        if (ink) inked++
        if (ink && blank(at([q[0] + n[0] * (bleed - 0.5), q[1] + n[1] * (bleed - 0.5)]))) run.push(q)
        else flush()
      }
      flush()
    }
    if (missing) add('bleed', 'bad', 'White edges are likely', `The artwork stops before the green bleed line along ${missing >= 100 ? `${(missing / 10).toFixed(0)} cm` : `${missing} mm`} of the cut edge. Make the background larger so it runs past the green line.`, gaps)
    else if (inked) add('bleed', 'good', 'Bleed is covered', 'Colours run past the cut line wherever they reach it.')
    else add('bleed', 'good', 'Nothing printed at the edges', 'The board is left blank along the cut line, so no bleed is needed.')
  }

  // ---------- board left bare by accident ----------
  const printed = geom.dieline.panels.filter((q) => q.kind === 'wall' || q.kind === 'lid')
  const bare = printed.filter((panel) => {
    let total = 0
    let empty = 0
    const b = boundsOf([panel.poly])
    const step = Math.max(1, Math.min(b.maxX - b.minX, b.maxY - b.minY) / 25)
    for (let x = b.minX + step / 2; x < b.maxX; x += step)
      for (let y = b.minY + step / 2; y < b.maxY; y += step) {
        if (!inside([x, y], panel.poly)) continue
        total++
        const i = at([x, y])
        if (i < 0 || px[i + 3] < 128) empty++
      }
    return empty > total * 0.03
  })
  if (bare.length) add('bare', 'note', 'Some board stays bare', `The artwork doesn't cover all of ${list(unique(bare.map((q) => q.name)).slice(0, 5))}, so the plain board shows there. That is fine if it is what you want.`, bare.map((q): Mark => ({ kind: 'area', pts: q.poly })))

  await pause()

  // ---------- text and details near an edge ----------
  if (pdf?.texts.length) {
    const risky: { text: string; pts: Pt[] }[] = []
    let small = Infinity
    const tiny: { text: string; pts: Pt[] }[] = []
    const grow = Math.min(p.w / pdf.mm[0], p.h / pdf.mm[1])
    for (const t of pdf.texts) {
      const pts = t.corners.map(([u, v]) => spot(u, v))
      const mid: Pt = [(pts[0][0] + pts[2][0]) / 2, (pts[0][1] + pts[2][1]) / 2]
      // Text beside the box, such as notes for the printer, doesn't matter.
      if (!geom.outline.some((o) => inside(mid, o) || pts.some((q) => inside(q, o)))) continue
      if (!geom.safe.some((zone) => pts.every((q) => inside(q, zone)))) risky.push({ text: t.text, pts })
      const size = t.size * grow
      if (size < 5) {
        tiny.push({ text: t.text, pts })
        small = Math.min(small, size)
      }
    }
    const quote = (xs: { text: string }[]) => list(unique(xs.map((x) => `“${x.text.slice(0, 28)}${x.text.length > 28 ? '…' : ''}”`)).slice(0, 3)) + (xs.length > 3 ? ' and more' : '')
    if (risky.length) add('edge', 'warn', 'Text close to a cut or fold', `${quote(risky)} ${risky.length === 1 ? 'is' : 'are'} not fully inside the orange safe zone, so ${risky.length === 1 ? 'it' : 'they'} could be cut off or bent round a corner.`, risky.map((r): Mark => ({ kind: 'area', pts: r.pts })))
    else add('edge', 'good', 'Text is in the safe zone', 'All the live text sits clear of cuts and folds.')
    if (tiny.length) add('tiny', small < 4 ? 'bad' : 'warn', 'Very small text', `${quote(tiny)} ${tiny.length === 1 ? 'is' : 'are'} only ${small.toFixed(1)} pt. Below 5 pt it is hard to read and may fill in when printed.`, tiny.map((r): Mark => ({ kind: 'area', pts: r.pts })))
  } else if (safe >= 1) {
    const { marks, names, busy } = nearEdges(printed)
    if (marks.length) add('edge', 'warn', 'Something sits close to an edge', `On ${list(unique(names).slice(0, 4))}, a detail reaches into the orange safe zone without running over the edge. If it is text or a logo, move it further in.`, marks)
    else if (busy.length === printed.length) add('edge', 'note', 'Check text by eye', 'The background is too detailed for the app to tell text from picture. Make sure words and logos stay inside the orange lines.')
    else add('edge', 'good', 'Edges look clear', busy.length ? `Nothing stands out in the safe zone. ${list(unique(busy).slice(0, 4))} ${unique(busy).length === 1 ? 'has' : 'have'} a detailed background, so check those by eye.` : 'Nothing stands out between the safe zone and the edges.')
  }

  /** Looks for separate details inside the safe zone's border. Only works where the background is fairly plain. */
  function nearEdges(panels: Panel[]) {
    const marks: Mark[] = []
    const names: string[] = []
    const busy: string[] = []
    const zones = geom.safe
    for (const panel of panels) {
      const b = boundsOf([panel.poly])
      const x0 = Math.max(0, Math.floor((b.minX - doc.minX) * s))
      const y0 = Math.max(0, Math.floor((b.minY - doc.minY) * s))
      const w = Math.min(W, Math.ceil((b.maxX - doc.minX) * s)) - x0
      const h = Math.min(H, Math.ceil((b.maxY - doc.minY) * s)) - y0
      if (w < 8 || h < 8) continue
      const zone = zones.find((z) => inside(z[0], panel.poly))
      if (!zone) continue
      // 1 = border, 2 = right at the edge
      const band = new Uint8Array(w * h)
      const tally = new Map<number, number>()
      let count = 0
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const q: Pt = [doc.minX + (x + x0 + 0.5) / s, doc.minY + (y + y0 + 0.5) / s]
          if (!inside(q, panel.poly) || inside(q, zone)) continue
          band[y * w + x] = distance(q, panel.poly) < 0.7 ? 2 : 1
          const i = ((y + y0) * W + x + x0) * 4
          const key = px[i + 3] < 128 ? -1 : ((px[i] >> 4) << 8) | ((px[i + 1] >> 4) << 4) | (px[i + 2] >> 4)
          tally.set(key, (tally.get(key) ?? 0) + 1)
          count++
        }
      if (!count) continue
      const [main] = [...tally].sort((p1, p2) => p2[1] - p1[1])[0]
      const base = main < 0 ? [255, 255, 255] : [((main >> 8) & 15) * 17, ((main >> 4) & 15) * 17, (main & 15) * 17]
      const differs = (x: number, y: number) => {
        const i = ((y + y0) * W + x + x0) * 4
        if (px[i + 3] < 128) return main >= 0
        return Math.abs(px[i] - base[0]) + Math.abs(px[i + 1] - base[1]) + Math.abs(px[i + 2] - base[2]) > 110
      }
      let other = 0
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (band[y * w + x] && differs(x, y)) other++
      if (other > count * 0.3) {
        busy.push(panel.name)
        continue
      }
      const seen = new Uint8Array(w * h)
      for (let start = 0; start < w * h; start++) {
        if (!band[start] || seen[start] || !differs(start % w, (start / w) | 0)) continue
        // Follow one detail through the border.
        const stack = [start]
        seen[start] = 1
        let size = 0
        let crosses = false
        let [l, t, r, m] = [w, h, 0, 0]
        while (stack.length) {
          const i = stack.pop()!
          const x = i % w
          const y = (i / w) | 0
          size++
          if (band[i] === 2) crosses = true
          l = Math.min(l, x)
          r = Math.max(r, x)
          t = Math.min(t, y)
          m = Math.max(m, y)
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x + dx
            const ny = y + dy
            const j = ny * w + nx
            if (nx < 0 || ny < 0 || nx >= w || ny >= h || seen[j] || !band[j] || !differs(nx, ny)) continue
            seen[j] = 1
            stack.push(j)
          }
        }
        // Stripes and backgrounds that run over the edge are meant to.
        if (crosses || size < 0.6 * s * s) continue
        const x = (v: number) => doc.minX + (v + x0) / s
        const y = (v: number) => doc.minY + (v + y0) / s
        marks.push({ kind: 'area', pts: [[x(l) - 1, y(t) - 1], [x(r + 1) + 1, y(t) - 1], [x(r + 1) + 1, y(m + 1) + 1], [x(l) - 1, y(m + 1) + 1]] })
        names.push(panel.name)
      }
    }
    return { marks, names, busy }
  }

  // ---------- colours ----------
  let vivid = 0
  let coloured = 0
  for (let i = 0; i < px.length; i += 4 * 7) {
    if (px[i + 3] < 128) continue
    coloured++
    const hi = Math.max(px[i], px[i + 1], px[i + 2])
    const lo = Math.min(px[i], px[i + 1], px[i + 2])
    // Strong blues, greens and violets are what ink can't reach; bright reds and yellows mostly can.
    if (hi > 205 && lo < hi * 0.28 && (px[i + 1] === hi || px[i + 2] === hi)) vivid++
  }
  if (vivid > coloured * 0.02) add('colour', 'note', 'Bright colours will print duller', `About ${Math.max(2, Math.round((vivid / coloured) * 100))}% of the artwork uses blues or greens that glow on a screen but not in ink. Ask the printer for a proof if the exact colour matters.`)

  const rank = { bad: 0, warn: 1, note: 2, good: 3 }
  return out.sort((a, b) => rank[a.level] - rank[b.level])
}

/** Points along a closed line, about `step` mm apart, with the direction pointing out of the shape. */
function every(ring: Pt[], step: number): { at: Pt; out: Pt }[] {
  const pts: { at: Pt; out: Pt }[] = []
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const l = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (l < 1e-6) continue
    let n: Pt = [(b[1] - a[1]) / l, -(b[0] - a[0]) / l]
    if (inside([(a[0] + b[0]) / 2 + n[0] * 0.05, (a[1] + b[1]) / 2 + n[1] * 0.05], ring)) n = [-n[0], -n[1]]
    const k = Math.max(1, Math.round(l / step))
    for (let j = 0; j < k; j++) pts.push({ at: [a[0] + ((b[0] - a[0]) * (j + 0.5)) / k, a[1] + ((b[1] - a[1]) * (j + 0.5)) / k], out: n })
  }
  return pts
}

function distance([x, y]: Pt, poly: Pt[]) {
  let best = Infinity
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i]
    const [bx, by] = poly[(i + 1) % poly.length]
    const dx = bx - ax
    const dy = by - ay
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)))
    best = Math.min(best, Math.hypot(ax + dx * t - x, ay + dy * t - y))
  }
  return best
}
