import { OPS, type PDFPageProxy } from 'pdfjs-dist'

/** What a PDF is made of, for the print check. Positions run from 0 to 1 across and down the page. */
export interface PdfInfo {
  /** Page size in mm. */
  mm: [number, number]
  texts: { text: string; /** Letter height in points. */ size: number; corners: [number, number][] }[]
  images: { pixels: [number, number]; /** Printed size in mm at 100%. */ mm: [number, number]; corners: [number, number][] }[]
}

const MM = 25.4 / 72
type M = [number, number, number, number, number, number]
const times = (a: M, b: M): M => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
]
const at = (m: M, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]

/** Finds the text and pictures inside a PDF page. */
export async function readPdfInfo(page: PDFPageProxy): Promise<PdfInfo> {
  const { width, height, transform } = page.getViewport({ scale: 1 })
  const toPage = transform as M
  const share = ([x, y]: [number, number]): [number, number] => [x / width, y / height]
  const info: PdfInfo = { mm: [width * MM, height * MM], texts: [], images: [] }

  const content = await page.getTextContent()
  for (const item of content.items) {
    if (!('str' in item) || !item.str.trim()) continue
    const m = times(toPage, item.transform as M)
    const size = Math.hypot(m[2], m[3])
    if (!size) continue
    // The item's own scale is part of its matrix, so work along its directions.
    const along = Math.hypot(m[0], m[1]) || 1
    const w = item.width / along
    const corner = (x: number, y: number) => share(at(m, x, y))
    info.texts.push({ text: item.str.trim(), size, corners: [corner(0, 0.72), corner(w, 0.72), corner(w, -0.2), corner(0, -0.2)] })
  }

  const ops = await page.getOperatorList()
  let now: M = toPage
  const stack: M[] = []
  ops.fnArray.forEach((fn, i) => {
    const args = ops.argsArray[i] as unknown[]
    if (fn === OPS.save) stack.push(now)
    else if (fn === OPS.restore) now = stack.pop() ?? now
    else if (fn === OPS.transform) now = times(now, args as unknown as M)
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(now)
      const inner = args?.[0] as ArrayLike<number> | null
      if (inner?.length === 6) now = times(now, Array.from(inner) as M)
    } else if (fn === OPS.paintFormXObjectEnd) now = stack.pop() ?? now
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
      const inline = args[0] as { width?: number; height?: number }
      const pixels: [number, number] = fn === OPS.paintImageXObject ? [Number(args[1]), Number(args[2])] : [Number(inline?.width), Number(inline?.height)]
      if (!(pixels[0] > 0 && pixels[1] > 0)) return
      // Pictures are drawn into a 1 × 1 square that the matrix stretches to size.
      info.images.push({
        pixels,
        mm: [Math.hypot(now[0], now[1]) * MM, Math.hypot(now[2], now[3]) * MM],
        corners: [share(at(now, 0, 0)), share(at(now, 1, 0)), share(at(now, 1, 1)), share(at(now, 0, 1))],
      })
    }
  })
  return info
}
