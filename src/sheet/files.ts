import { boundsOf, type DielineGeometry } from '../dieline/geometry'
import { grainArrow, type Axis } from '../dieline/grain'
import type { Pt } from '../dieline/types'
import { CREASE, CUT, WHITE } from '../export/pdf'
import { PdfFile, REGISTRATION, type PdfPage } from '../export/pdfFile'
import { FOLD_DASH, INK_FREE, LINE } from '../export/svg'
import { turn, type Copy } from './nest'

export interface Sheet {
  w: number
  h: number
  margin: number
  /** Which way the sheet's grain or flutes must run for this layout. */
  grain?: Axis | null
}

const arrowOn = (s: Sheet): Pt[][] => (s.grain && s.margin >= 5 ? grainArrow({ minX: 0, minY: 0, maxX: s.w, maxY: s.h }, s.grain, s.margin / 2, true).lines : [])

/** Moves a point of the dieline to where it lies in one copy on the sheet. */
export function onSheet(geom: DielineGeometry, sheet: Sheet, c: Copy): (p: Pt) => Pt {
  const b = boundsOf(geom.bleed)
  const mx = (b.minX + b.maxX) / 2
  const my = (b.minY + b.maxY) / 2
  return ([x, y]) => {
    const [dx, dy] = turn([x - mx, y - my], c.angle)
    return [sheet.margin + c.x + dx, sheet.margin + c.y + dy]
  }
}

/** Small crosses in the corners, for lining up printing and cutting. */
function crosses({ w, h, margin }: Sheet): [Pt, Pt][] {
  const m = margin / 2
  if (m < 2.5) return []
  const r = Math.min(3, m - 0.5)
  return [[m, m], [w - m, m], [w - m, h - m], [m, h - m]].flatMap(([x, y]): [Pt, Pt][] => [[[x - r, y], [x + r, y]], [[x, y - r], [x, y + r]]])
}

function turnedPicture(art: HTMLCanvasElement, angle: number): HTMLCanvasElement {
  if (!angle) return art
  const c = document.createElement('canvas')
  const lying = angle % 180 !== 0
  c.width = lying ? art.height : art.width
  c.height = lying ? art.width : art.height
  const ctx = c.getContext('2d')!
  ctx.translate(c.width / 2, c.height / 2)
  ctx.rotate((angle * Math.PI) / 180)
  ctx.drawImage(art, -art.width / 2, -art.height / 2)
  return c
}

/**
 * The whole printing sheet at real size. With artwork, printing and cutting get a page each, as printers prefer.
 * `bare` are the glue areas of one copy, which stay free of ink.
 */
export function sheetPdf(geom: DielineGeometry, sheet: Sheet, copies: Copy[], note: string, art: HTMLCanvasElement | null, bare: Pt[][]): ArrayBuffer {
  const { w, h } = sheet
  const pdf = new PdfFile(note)
  const every = (lines: Pt[][]) => copies.flatMap((c) => lines.map((l) => l.map(onSheet(geom, sheet, c))))
  const finish = (page: PdfPage, text: string) => {
    page.layer('Marks', () => page.lines(crosses(sheet), { ink: REGISTRATION, width: 0.25 }))
    if (arrowOn(sheet).length) page.layer(LINE.grain.name, () => page.lines(arrowOn(sheet), { ink: [0, 0, 0, 60], width: 0.8 }))
    if (sheet.margin >= 5) page.layer('Note', () => page.text(text, [w / 2, h - sheet.margin / 2 + 1], 2.5, [0, 0, 0, 60], { centre: true }))
  }

  if (art) {
    const { doc } = geom
    const page = pdf.page(w, h)
    const pictures = new Map<number, number>()
    page.layer('Artwork', () => {
      for (const c of copies) {
        const put = onSheet(geom, sheet, c)
        if (!pictures.has(c.angle)) pictures.set(c.angle, pdf.addPicture(turnedPicture(art, c.angle), 0.92))
        const box = boundsOf([[put([doc.minX, doc.minY]), put([doc.maxX, doc.maxY])]])
        page.picture(pictures.get(c.angle)!, box.minX, box.minY, box.maxX - box.minX, box.maxY - box.minY, geom.bleed.map((ring) => ring.map(put)))
      }
    })
    if (bare.length) page.layer(INK_FREE, () => page.areas(every(bare), WHITE))
    finish(page, `${note} · printing`)
  }
  const page = pdf.page(w, h)
  page.layer('Fold', () => page.lines(every(geom.folds), { ink: CREASE, width: 0.5, dash: FOLD_DASH }))
  page.layer('Cut', () => page.lines(every(geom.cuts), { ink: CUT, width: 0.5 }))
  finish(page, `${note} · cutting (pink) and folding (blue)`)
  return pdf.save()
}

const r = (n: number) => Math.round(n * 1000) / 1000
const path = (pts: Pt[], closed: boolean) => pts.map((p, i) => `${i ? 'L' : 'M'}${r(p[0])} ${r(p[1])}`).join('') + (closed ? 'Z' : '')

/** The sheet as a drawing, for the screen or for Illustrator. */
export function sheetSvg(geom: DielineGeometry, sheet: Sheet, copies: Copy[], forExport: boolean, bare: { areas: Pt[][]; board: string }): string {
  const width = (mm: number, px: number) => (forExport ? `stroke-width="${mm}"` : `stroke-width="${px}" vector-effect="non-scaling-stroke"`)
  const each = (lines: Pt[][], closed: boolean) => copies.map((c) => lines.map((l) => path(l.map(onSheet(geom, sheet, c)), closed)).join('')).join('')
  const layer = (name: string, body: string) => `<g id="${name.replace(/[^\w]+/g, '_')}" inkscape:groupmode="layer" inkscape:label="${name}">${body}</g>`
  const size = forExport ? `width="${sheet.w}mm" height="${sheet.h}mm"` : 'width="100%" height="100%"'
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" ${size} viewBox="0 0 ${sheet.w} ${sheet.h}">` +
    (forExport ? layer('Artwork', '') : '') +
    (bare.areas.length ? layer(INK_FREE, `<path d="${each(bare.areas, true)}" fill="${forExport ? '#fff' : bare.board}"/>`) : '') +
    layer('Bleed', `<path d="${each(geom.bleed, true)}" fill="none" stroke="${LINE.bleed.color}" ${width(0.1, 0.7)}/>`) +
    layer('Fold', `<path d="${each(geom.folds, false)}" fill="none" stroke="${LINE.fold.color}" ${width(0.15, 0.9)} stroke-dasharray="${FOLD_DASH.join(' ')}"/>`) +
    layer('Cut', `<path d="${each(geom.cuts, false)}" fill="none" stroke="${LINE.cut.color}" ${width(0.15, 1.1)}/>`) +
    layer('Marks', `<path d="${crosses(sheet).map((l) => path(l, false)).join('')}" fill="none" stroke="#000" ${width(0.1, 0.8)}/>`) +
    (arrowOn(sheet).length ? layer(LINE.grain.name, `<path d="${arrowOn(sheet).map((l) => path(l, false)).join('')}" fill="none" stroke="${LINE.grain.color}" ${width(0.3, 1.8)} stroke-linecap="round" stroke-linejoin="round"/>`) : '') +
    '</svg>'
  )
}
