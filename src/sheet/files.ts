import { jsPDF } from 'jspdf'
import { boundsOf, type DielineGeometry } from '../dieline/geometry'
import type { Pt } from '../dieline/types'
import { FOLD_DASH, LINE } from '../export/svg'
import { turn, type Copy } from './nest'

export interface Sheet {
  w: number
  h: number
  margin: number
}

const PT = 25.4 / 72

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

function turnedPicture(art: HTMLCanvasElement, angle: number): string {
  if (!angle) return art.toDataURL('image/jpeg', 0.92)
  const c = document.createElement('canvas')
  const lying = angle % 180 !== 0
  c.width = lying ? art.height : art.width
  c.height = lying ? art.width : art.height
  const ctx = c.getContext('2d')!
  ctx.translate(c.width / 2, c.height / 2)
  ctx.rotate((angle * Math.PI) / 180)
  ctx.drawImage(art, -art.width / 2, -art.height / 2)
  return c.toDataURL('image/jpeg', 0.92)
}

/** The whole printing sheet at real size. With artwork, printing and cutting get a page each, as printers prefer. */
export function sheetPdf(geom: DielineGeometry, sheet: Sheet, copies: Copy[], note: string, art: HTMLCanvasElement | null): ArrayBuffer {
  const { w, h } = sheet
  const pdf = new jsPDF({ unit: 'mm', format: [w, h], orientation: w > h ? 'landscape' : 'portrait', compress: true })
  pdf.setProperties({ title: note, creator: 'Pack it Maurice' })
  const cmyk = (c: readonly number[]) => c.map((v) => v / 100) as [number, number, number, number]
  const foot = (text: string) => {
    if (sheet.margin < 5) return
    pdf.setTextColor(0, 0, 0, 0.6)
    pdf.setFontSize(7)
    pdf.text(text, w / 2, h - sheet.margin / 2 + 1, { align: 'center' })
  }
  const marks = () => {
    pdf.setLineDashPattern([], 0)
    pdf.setLineWidth(0.25 * PT)
    pdf.setDrawColor(0, 0, 0, 1)
    for (const [a, b] of crosses(sheet)) pdf.line(a[0], a[1], b[0], b[1])
  }

  if (art) {
    const { doc } = geom
    const pictures = new Map<number, string>()
    for (const c of copies) {
      const put = onSheet(geom, sheet, c)
      if (!pictures.has(c.angle)) pictures.set(c.angle, turnedPicture(art, c.angle))
      const box = boundsOf([[put([doc.minX, doc.minY]), put([doc.maxX, doc.maxY])]])
      pdf.saveGraphicsState()
      for (const ring of geom.bleed) {
        ring.map(put).forEach(([x, y], i) => (i ? pdf.lineTo(x, y) : pdf.moveTo(x, y)))
        pdf.close()
      }
      pdf.clip()
      pdf.discardPath()
      pdf.addImage(pictures.get(c.angle)!, 'JPEG', box.minX, box.minY, box.maxX - box.minX, box.maxY - box.minY, `turned${c.angle}`)
      pdf.restoreGraphicsState()
    }
    marks()
    foot(`${note} · printing`)
    pdf.addPage([w, h], w > h ? 'landscape' : 'portrait')
  }

  const lines = (all: Pt[][], put: (p: Pt) => Pt) => {
    for (const line of all) {
      const pts = line.map(put)
      for (let i = 1; i < pts.length; i++) pdf.line(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1])
    }
  }
  pdf.setLineWidth(0.5 * PT)
  for (const c of copies) {
    const put = onSheet(geom, sheet, c)
    pdf.setDrawColor(...cmyk(LINE.fold.cmyk))
    pdf.setLineDashPattern(FOLD_DASH, 0)
    lines(geom.folds, put)
    pdf.setDrawColor(...cmyk(LINE.cut.cmyk))
    pdf.setLineDashPattern([], 0)
    lines(geom.cuts, put)
  }
  marks()
  foot(`${note} · cutting (pink) and folding (blue)`)
  return pdf.output('arraybuffer')
}

const r = (n: number) => Math.round(n * 1000) / 1000
const path = (pts: Pt[], closed: boolean) => pts.map((p, i) => `${i ? 'L' : 'M'}${r(p[0])} ${r(p[1])}`).join('') + (closed ? 'Z' : '')

/** The sheet as a drawing, for the screen or for Illustrator. */
export function sheetSvg(geom: DielineGeometry, sheet: Sheet, copies: Copy[], forExport: boolean): string {
  const width = (mm: number, px: number) => (forExport ? `stroke-width="${mm}"` : `stroke-width="${px}" vector-effect="non-scaling-stroke"`)
  const each = (lines: Pt[][], closed: boolean) => copies.map((c) => lines.map((l) => path(l.map(onSheet(geom, sheet, c)), closed)).join('')).join('')
  const layer = (name: string, body: string) => `<g id="${name.replace(/ /g, '_')}" inkscape:groupmode="layer" inkscape:label="${name}">${body}</g>`
  const size = forExport ? `width="${sheet.w}mm" height="${sheet.h}mm"` : 'width="100%" height="100%"'
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" ${size} viewBox="0 0 ${sheet.w} ${sheet.h}">` +
    (forExport ? layer('Artwork', '') : '') +
    layer('Bleed', `<path d="${each(geom.bleed, true)}" fill="none" stroke="${LINE.bleed.color}" ${width(0.1, 0.7)}/>`) +
    layer('Fold', `<path d="${each(geom.folds, false)}" fill="none" stroke="${LINE.fold.color}" ${width(0.15, 0.9)} stroke-dasharray="${FOLD_DASH.join(' ')}"/>`) +
    layer('Cut', `<path d="${each(geom.cuts, false)}" fill="none" stroke="${LINE.cut.color}" ${width(0.15, 1.1)}/>`) +
    layer('Marks', `<path d="${crosses(sheet).map((l) => path(l, false)).join('')}" fill="none" stroke="#000" ${width(0.1, 0.8)}/>`) +
    '</svg>'
  )
}
