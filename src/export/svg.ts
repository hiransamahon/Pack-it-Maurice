import type { Mark } from '../check/analyse'
import type { DielineGeometry } from '../dieline/geometry'
import { caption, grainArrow, type Grain } from '../dieline/grain'
import type { Pt } from '../dieline/types'

export const LINE = {
  cut: { name: 'Cut', color: '#E4007C', cmyk: [0, 100, 0, 0] as const, spot: 'CutContour' },
  fold: { name: 'Fold', color: '#00A0E9', cmyk: [100, 0, 0, 0] as const, spot: 'Crease' },
  bleed: { name: 'Bleed', color: '#00A651', cmyk: [80, 0, 100, 0] as const },
  safe: { name: 'Safe zone', color: '#F39800', cmyk: [0, 45, 100, 0] as const },
  glue: { name: 'Glue', color: '#8C8C8C', cmyk: [0, 0, 0, 45] as const },
  guide: { name: 'Guides', color: '#7B61FF', cmyk: [60, 60, 0, 0] as const },
  grain: { name: 'Grain direction', color: '#0B7A75', cmyk: [85, 20, 45, 25] as const },
  text: { color: '#6B625A', cmyk: [0, 0, 0, 60] as const },
}
/** Name of the layer that keeps glue areas clean. */
export const INK_FREE = 'No ink or varnish (glue)'
export const FOLD_DASH = [3, 1.5]
export const SAFE_DASH = [1.2, 1]

const r = (n: number) => Math.round(n * 1000) / 1000
const pathD = (pts: Pt[], closed: boolean) =>
  pts.map((p, i) => `${i ? 'L' : 'M'}${r(p[0])} ${r(p[1])}`).join('') + (closed ? 'Z' : '')

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export interface SvgOptions {
  /** true = file for Illustrator (real mm sizes). false = on-screen preview. */
  forExport: boolean
  title?: string
  /** Spots to point out, from the print check. Only for the screen. */
  marks?: Mark[]
  /** Glue areas that stay free of ink, and the colour of the bare board there. */
  bare?: { areas: Pt[][]; board: string }
  /** Which way the grain or flutes run, shown with an arrow in the margin. */
  grain?: Grain | null
  hidden?: Partial<Record<'cut' | 'fold' | 'bleed' | 'safe' | 'glue' | 'labels' | 'guides' | 'grain', boolean>>
}

export function buildSvg(geom: DielineGeometry, opts: SvgOptions): string {
  const { doc } = geom
  const W = doc.maxX - doc.minX
  const H = doc.maxY - doc.minY
  const hid = opts.hidden ?? {}
  // On screen, keep lines a constant pixel width no matter how far we zoom.
  const sw = (mm: number, px: number) =>
    opts.forExport ? `stroke-width="${mm}"` : `stroke-width="${px}" vector-effect="non-scaling-stroke"`
  const dash = (d: number[]) => `stroke-dasharray="${d.join(' ')}"`

  const layer = (id: string, name: string, body: string, hidden = false) =>
    `<g id="${id}" data-name="${name}" inkscape:groupmode="layer" inkscape:label="${name}"${hidden ? ' style="display:none"' : ''}>${body}</g>`

  const glue = geom.glue
    .map((g) => `<path d="${pathD(g, true)}" fill="${LINE.glue.color}" fill-opacity="0.28" stroke="none"/>`)
    .join('')

  const bleed = geom.bleed
    .map((b) => `<path d="${pathD(b, true)}" fill="none" stroke="${LINE.bleed.color}" ${sw(0.1, 1)}/>`)
    .join('')

  const safe = geom.safe
    .map((s) => `<path d="${pathD(s, true)}" fill="none" stroke="${LINE.safe.color}" ${sw(0.1, 1)} ${dash(SAFE_DASH)}/>`)
    .join('')

  const folds = geom.folds
    .map((f) => `<path d="${pathD(f, false)}" fill="none" stroke="${LINE.fold.color}" ${sw(0.15, 1.4)} ${dash(FOLD_DASH)}/>`)
    .join('')

  const cuts = geom.cuts
    .map((c) => {
      const closed = c.length > 2 && c[0][0] === c[c.length - 1][0] && c[0][1] === c[c.length - 1][1]
      return `<path d="${pathD(c, closed)}" fill="none" stroke="${LINE.cut.color}" ${sw(0.15, 1.6)} stroke-linejoin="round"/>`
    })
    .join('')

  const guides = geom.guides
    .map(
      (g) =>
        `<path d="${pathD(g.seg, false)}" fill="none" stroke="${LINE.guide.color}" ${sw(0.1, 1)} ${dash([1, 1])}/>` +
        `<text x="${r(g.seg[0][0] + 1)}" y="${r(g.seg[0][1] + 3)}" font-size="2.2" fill="${LINE.guide.color}" font-family="Arial, sans-serif">${esc(g.name)}</text>`,
    )
    .join('')

  const labels = geom.labels
    .map((l) => {
      const tr = l.rotate ? ` transform="rotate(${l.rotate} ${r(l.at[0])} ${r(l.at[1])})"` : ''
      return (
        `<g${tr}><text x="${r(l.at[0])}" y="${r(l.at[1])}" font-size="${r(l.size)}" text-anchor="middle" fill="${LINE.text.color}" font-family="Arial, sans-serif" font-weight="bold">${esc(l.text)}</text>` +
        `<text x="${r(l.at[0])}" y="${r(l.at[1] + l.size * 1.1)}" font-size="${r(l.size * 0.6)}" text-anchor="middle" fill="${LINE.text.color}" font-family="Arial, sans-serif">${esc(l.sub)} mm</text></g>`
      )
    })
    .join('')

  const arrow = opts.grain && grainArrow(doc, opts.grain.axis, 3)
  const grain =
    opts.grain && arrow
      ? `<path d="${arrow.lines.map((l) => pathD(l, false)).join('')}" fill="none" stroke="${LINE.grain.color}" ${sw(0.3, 2)} stroke-linecap="round" stroke-linejoin="round"/>` +
        `<text x="${r(arrow.at[0])}" y="${r(arrow.at[1])}" font-size="${arrow.size}" text-anchor="middle" fill="${LINE.grain.color}" font-family="Arial, sans-serif"${arrow.turn ? ` transform="rotate(${arrow.turn} ${r(arrow.at[0])} ${r(arrow.at[1])})"` : ''}>${caption(opts.grain)}</text>`
      : ''

  const info = opts.title
    ? `<text x="${r(doc.minX + 3)}" y="${r(doc.minY + 5)}" font-size="3" fill="${LINE.text.color}" font-family="Arial, sans-serif">${esc(opts.title)}</text>`
    : ''

  const marks = (opts.marks ?? [])
    .map((m) =>
      m.kind === 'line'
        ? `<path d="${pathD(m.pts, false)}" fill="none" stroke="#fff" stroke-opacity="0.85" ${sw(0.1, 10)} stroke-linecap="round" stroke-linejoin="round"/><path d="${pathD(m.pts, false)}" fill="none" stroke="#e02424" ${sw(0.1, 6)} stroke-linecap="round" stroke-linejoin="round"/>`
        : `<path d="${pathD(m.pts, true)}" fill="#e02424" fill-opacity="0.2" stroke="#e02424" ${sw(0.1, 2.5)} stroke-linejoin="round"/>`,
    )
    .join('')

  const size = opts.forExport ? `width="${r(W)}mm" height="${r(H)}mm"` : `width="100%" height="100%"`

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" ${size} viewBox="${r(doc.minX)} ${r(doc.minY)} ${r(W)} ${r(H)}">` +
    (opts.forExport ? layer('Artwork', 'Artwork', '') : '') +
    (opts.forExport ? layer('Foil_or_spot_finish', 'Foil or spot finish', '') : '') +
    (opts.bare?.areas.length ? layer('No_ink', INK_FREE, `<path d="${opts.bare.areas.map((g) => pathD(g, true)).join('')}" fill="${opts.forExport ? '#fff' : opts.bare.board}"/>`) : '') +
    layer('Glue', 'Glue', glue, hid.glue) +
    layer('Bleed', 'Bleed', bleed, hid.bleed) +
    layer('Safe_zone', 'Safe zone', safe, hid.safe) +
    layer('Guides', 'Guides', guides, hid.guides) +
    layer('Fold', 'Fold', folds, hid.fold) +
    layer('Cut', 'Cut', cuts, hid.cut) +
    layer('Panel_names', 'Panel names', labels, hid.labels) +
    (grain ? layer('Grain_direction', LINE.grain.name, grain, hid.grain) : '') +
    layer('Info', 'Info', info) +
    marks +
    `</svg>`
  )
}
