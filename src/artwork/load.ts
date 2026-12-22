import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

/** Longest side of the artwork texture, in pixels. Big enough for sharp close-ups. */
const MAX_SIDE = 4096

export interface LoadedArtwork {
  name: string
  canvas: HTMLCanvasElement
  /** Object URL of a PNG, for the 2D dieline overlay. */
  url: string
  width: number
  height: number
}

function fitCanvas(w: number, h: number) {
  const s = Math.min(1, MAX_SIDE / Math.max(w, h))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w * s))
  c.height = Math.max(1, Math.round(h * s))
  return c
}

async function fromImage(file: File): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    // SVGs without a pixel size decode at 0×0 in some cases; fall back to a large default.
    const w = img.naturalWidth || 2048
    const h = img.naturalHeight || 2048
    const c = fitCanvas(w * (file.type === 'image/svg+xml' ? 4 : 1), h * (file.type === 'image/svg+xml' ? 4 : 1))
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
    return c
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function fromPdf(file: File): Promise<HTMLCanvasElement> {
  const data = new Uint8Array(await file.arrayBuffer())
  const pdf = await pdfjs.getDocument({ data }).promise
  const page = await pdf.getPage(1)
  const base = page.getViewport({ scale: 1 })
  const scale = MAX_SIDE / Math.max(base.width, base.height)
  const viewport = page.getViewport({ scale })
  const c = document.createElement('canvas')
  c.width = Math.round(viewport.width)
  c.height = Math.round(viewport.height)
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, c.width, c.height)
  await page.render({ canvas: c, canvasContext: ctx, viewport }).promise
  await pdf.cleanup()
  return c
}

export const ACCEPTED = '.png,.jpg,.jpeg,.webp,.svg,.pdf,.ai'

export async function loadArtwork(file: File): Promise<LoadedArtwork> {
  const lower = file.name.toLowerCase()
  // Illustrator .ai files saved with "Create PDF Compatible File" (the default) open as PDFs.
  const isPdf = file.type === 'application/pdf' || lower.endsWith('.pdf') || lower.endsWith('.ai')
  let canvas: HTMLCanvasElement
  try {
    canvas = isPdf ? await fromPdf(file) : await fromImage(file)
  } catch (err) {
    if (lower.endsWith('.ai'))
      throw new Error(
        'This .ai file could not be read. In Illustrator, use File › Save As and tick "Create PDF Compatible File", or export a PNG/PDF instead.',
      )
    throw new Error(`Could not open "${file.name}". Try exporting it as PNG or PDF.`)
  }
  const blob = await new Promise<Blob>((res) => canvas.toBlob((b) => res(b!), 'image/png'))
  return { name: file.name, canvas, url: URL.createObjectURL(blob), width: canvas.width, height: canvas.height }
}
