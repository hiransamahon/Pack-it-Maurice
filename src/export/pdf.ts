import { jsPDF } from 'jspdf'
import type { DielineGeometry } from '../dieline/geometry'
import type { Pt } from '../dieline/types'
import { FOLD_DASH, LINE, SAFE_DASH } from './svg'

const PT = 25.4 / 72 // 1 pt in mm

/** Vector PDF at 1:1 scale in mm with CMYK line colours. */
export function buildPdf(geom: DielineGeometry, title: string): ArrayBuffer {
  const { doc: b } = geom
  const W = b.maxX - b.minX
  const H = b.maxY - b.minY
  const pdf = new jsPDF({ unit: 'mm', format: [W, H], orientation: W > H ? 'landscape' : 'portrait', compress: true })
  pdf.setProperties({ title, creator: 'Pack it Maurice' })
  const X = (p: Pt) => p[0] - b.minX
  const Y = (p: Pt) => p[1] - b.minY

  const stroke = (pts: Pt[], closed: boolean) => {
    for (let i = 0; i < pts.length - 1; i++) pdf.line(X(pts[i]), Y(pts[i]), X(pts[i + 1]), Y(pts[i + 1]))
    if (closed && pts.length > 2) pdf.line(X(pts[pts.length - 1]), Y(pts[pts.length - 1]), X(pts[0]), Y(pts[0]))
  }
  const fill = (pts: Pt[]) => {
    const deltas = pts.slice(1).map((p, i) => [p[0] - pts[i][0], p[1] - pts[i][1]])
    pdf.lines(deltas, X(pts[0]), Y(pts[0]), [1, 1], 'F', true)
  }
  const cmyk = (c: readonly number[]) => c.map((v) => v / 100) as [number, number, number, number]
  const draw = (c: readonly number[]) => pdf.setDrawColor(...cmyk(c))

  pdf.setFillColor(...cmyk([0, 0, 0, 15]))
  geom.glue.forEach(fill)

  pdf.setLineDashPattern([], 0)
  pdf.setLineWidth(0.3 * PT)
  draw(LINE.bleed.cmyk)
  geom.bleed.forEach((p) => stroke(p, true))

  draw(LINE.safe.cmyk)
  pdf.setLineDashPattern(SAFE_DASH, 0)
  geom.safe.forEach((p) => stroke(p, true))

  draw(LINE.guide.cmyk)
  pdf.setLineDashPattern([1, 1], 0)
  geom.guides.forEach((g) => stroke(g.seg, false))

  pdf.setLineWidth(0.5 * PT)
  draw(LINE.fold.cmyk)
  pdf.setLineDashPattern(FOLD_DASH, 0)
  geom.folds.forEach((p) => stroke(p, false))

  draw(LINE.cut.cmyk)
  pdf.setLineDashPattern([], 0)
  geom.cuts.forEach((p) => stroke(p, false))

  pdf.setTextColor(...cmyk(LINE.text.cmyk))
  for (const l of geom.labels) {
    pdf.setFontSize(l.size / PT)
    pdf.text(l.text, X(l.at), Y(l.at), { align: 'center', angle: -l.rotate })
  }
  pdf.setFontSize(8)
  pdf.text(title, 3, 5)

  return pdf.output('arraybuffer')
}
