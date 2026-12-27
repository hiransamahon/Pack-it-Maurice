import { boundsOf, type DielineGeometry } from '../dieline/geometry'
import { caption, grainArrow, type Grain } from '../dieline/grain'
import type { Pt } from '../dieline/types'
import { PdfFile, type Ink } from './pdfFile'
import { FOLD_DASH, INK_FREE, LINE, SAFE_DASH } from './svg'

export const CUT: Ink = { spot: LINE.cut.spot, look: LINE.cut.cmyk }
export const CREASE: Ink = { spot: LINE.fold.spot, look: LINE.fold.cmyk }
/** No ink at all: whatever lies below is taken away. */
export const WHITE: Ink = [0, 0, 0, 0]

/**
 * The template or the finished print file, at real size. Cut and fold lines are spot colours that overprint, and
 * everything that only helps while designing is on layers that don't print.
 */
export function buildPdf(geom: DielineGeometry, title: string, { art, bare = [], grain = null }: { art?: HTMLCanvasElement; bare?: Pt[][]; grain?: Grain | null } = {}): ArrayBuffer {
  const { doc: b } = geom
  const move = (p: Pt): Pt => [p[0] - b.minX, p[1] - b.minY]
  const all = (lines: Pt[][]) => lines.map((l) => l.map(move))
  const pdf = new PdfFile(title)
  const page = pdf.page(b.maxX - b.minX, b.maxY - b.minY)
  page.boxes(boundsOf(all(geom.outline)), boundsOf(all(geom.bleed)))

  page.layer('Artwork', () => {
    if (art) page.picture(pdf.addPicture(art), 0, 0, page.w, page.h, all(geom.bleed))
  })
  if (bare.length) page.layer(INK_FREE, () => page.areas(all(bare), WHITE))
  // With artwork, grey glue areas and names would only be in the way.
  if (!art) page.layer('Glue', () => page.areas(all(geom.glue), [0, 0, 0, 15]), false)
  page.layer('Bleed', () => page.lines(all(geom.bleed), { ink: LINE.bleed.cmyk, width: 0.3, closed: true }), false)
  page.layer('Safe zone', () => page.lines(all(geom.safe), { ink: LINE.safe.cmyk, width: 0.3, dash: SAFE_DASH, closed: true }), false)
  if (geom.guides.length) page.layer('Guides', () => page.lines(all(geom.guides.map((g) => g.seg)), { ink: LINE.guide.cmyk, width: 0.3, dash: [1, 1] }), false)
  page.layer('Fold', () => page.lines(all(geom.folds), { ink: CREASE, width: 0.5, dash: FOLD_DASH }))
  page.layer('Cut', () => page.lines(all(geom.cuts), { ink: CUT, width: 0.5 }))
  if (!art) page.layer('Panel names', () => geom.labels.forEach((l) => page.text(l.text, move(l.at), l.size, LINE.text.cmyk, { centre: true, turn: l.rotate })), false)
  if (grain) {
    const arrow = grainArrow(b, grain.axis, 3)
    page.layer(
      LINE.grain.name,
      () => {
        page.lines(all(arrow.lines), { ink: LINE.grain.cmyk, width: 0.8 })
        page.text(caption(grain), move(arrow.at), arrow.size, LINE.grain.cmyk, { centre: true, turn: arrow.turn })
      },
      false,
    )
  }
  page.layer('Info', () => page.text(title, [3, 5], 2.8, LINE.text.cmyk), false)
  return pdf.save()
}
