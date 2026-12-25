import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { readPdfInfo, type PdfInfo } from './pdfInfo'
import { decodePng, pngSize } from './png'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

/** Longest side of the artwork texture, in pixels. Big enough for sharp close-ups; smaller on devices with little memory. */
const MAX_SIDE = ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) <= 4 ? 3072 : 4096
/** Above this many pixels, browsers on tablets and phones often refuse a PNG. */
const HUGE = 24e6

export interface LoadedArtwork {
  name: string
  canvas: HTMLCanvasElement
  /** Object URL of a PNG, for the 2D dieline overlay. */
  url: string
  /** The file itself (or a PNG of it, if that is smaller), for saving with the packaging. */
  source: Blob
  width: number
  height: number
  /** Size of the original picture, which can be larger than the canvas. Null for PDFs. */
  pixels: [number, number] | null
  /** Text, pictures and page size of a PDF. */
  pdf: PdfInfo | null
  /** False when parts are see-through, so the board shows. */
  opaque: boolean
}

/** Original pixel sizes of the pictures opened below, noted along the way. */
const fullSize = new WeakMap<HTMLCanvasElement, [number, number]>()
const noteSize = (c: HTMLCanvasElement, w: number, h: number) => (fullSize.set(c, [w, h]), c)

function fitCanvas(w: number, h: number) {
  const s = Math.min(1, MAX_SIDE / Math.max(w, h))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w * s))
  c.height = Math.max(1, Math.round(h * s))
  return c
}

type Kind = 'png' | 'jpg' | 'webp' | 'gif' | 'svg' | 'pdf' | 'heic' | 'photoshop' | 'tiff' | 'unknown'

/** Looks at the file itself, because names and types are often wrong for files shared between apps. */
function kindOf(b: Uint8Array): Kind {
  const text = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to))
  if (b[0] === 0x89 && text(1, 4) === 'PNG') return 'png'
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg'
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'webp'
  if (text(0, 3) === 'GIF') return 'gif'
  if (text(0, 1024).includes('%PDF-')) return 'pdf'
  if (text(4, 8) === 'ftyp') return 'heic'
  if (text(0, 4) === '8BPS') return 'photoshop'
  if (text(0, 3) === 'II*' || text(0, 3) === 'MM\0') return 'tiff'
  if (/<svg[\s>]/i.test(new TextDecoder().decode(b.subarray(0, 4096)))) return 'svg'
  return 'unknown'
}

/** Reads the whole file. Files picked from cloud apps may need a moment before they can be read. */
async function readBytes(file: File): Promise<Uint8Array> {
  for (let attempt = 0; ; attempt++) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (bytes.length) return bytes
      throw new Error('empty')
    } catch (err) {
      if (attempt === 3) throw err
      await new Promise((r) => setTimeout(r, 300 * (attempt + 1)))
    }
  }
}

async function withImageTag(blob: Blob, strict: boolean): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    await new Promise<void>((ok, fail) => {
      img.onload = () => ok()
      img.onerror = () => fail(new Error('the browser could not open the picture'))
      img.src = url
    })
    // A picture can load but still be too big to draw, which would leave it blank.
    if (strict) await img.decode()
    const svg = blob.type === 'image/svg+xml' ? 4 : 1
    // SVGs without a pixel size report 0×0 in some cases; fall back to a large default.
    const c = fitCanvas((img.naturalWidth || 2048) * svg, (img.naturalHeight || 2048) * svg)
    const ctx = c.getContext('2d')!
    ctx.drawImage(img, 0, 0, c.width, c.height)
    if (!strict && blob.type === 'image/jpeg' && ctx.getImageData(c.width >> 1, c.height >> 1, 1, 1).data[3] === 0) throw new Error('not enough memory')
    return noteSize(c, img.naturalWidth * svg, img.naturalHeight * svg)
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function withBitmap(blob: Blob): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(blob)
  const c = noteSize(fitCanvas(bmp.width, bmp.height), bmp.width, bmp.height)
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  bmp.close()
  return c
}

/** Tries each way of opening a picture until one works. */
async function fromImage(bytes: Uint8Array, kind: Kind): Promise<HTMLCanvasElement> {
  const mime = { jpg: 'image/jpeg', svg: 'image/svg+xml' }[kind as string] ?? `image/${kind}`
  const blob = new Blob([bytes as BlobPart], { type: mime })
  const ways: (() => Promise<HTMLCanvasElement>)[] = kind === 'svg' ? [() => withImageTag(blob, false)] : [() => withImageTag(blob, true), () => withBitmap(blob)]
  if (kind === 'png') {
    const [w, h] = pngSize(bytes)
    const own = async (side = MAX_SIDE) => noteSize(await decodePng(bytes, side), w, h)
    if (w * h > HUGE) ways.unshift(own)
    else ways.push(own, () => own(2048))
  }
  if (kind === 'jpg') ways.push(() => withImageTag(blob, false))
  let last: unknown
  for (const way of ways) {
    try {
      return await way()
    } catch (err) {
      last = err
    }
  }
  throw last
}

async function fromPdf(data: Uint8Array): Promise<{ canvas: HTMLCanvasElement; info: PdfInfo | null }> {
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
  // The print check can do without this, so a PDF it can't make sense of still opens.
  const info = await readPdfInfo(page).catch(() => null)
  await pdf.cleanup()
  return { canvas: c, info }
}

/** Looks for see-through parts on a small copy. */
function isOpaque(art: HTMLCanvasElement): boolean {
  const c = document.createElement('canvas')
  c.width = c.height = 96
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(art, 0, 0, 96, 96)
  const d = ctx.getImageData(0, 0, 96, 96).data
  for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return false
  return true
}

export const ACCEPTED = '.png,.jpg,.jpeg,.webp,.svg,.pdf,.ai'

const toPng = (c: HTMLCanvasElement) => new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'))

export async function loadArtwork(file: File): Promise<LoadedArtwork> {
  const name = `"${file.name}"`
  let bytes: Uint8Array
  try {
    bytes = await readBytes(file)
  } catch {
    throw new Error(`${name} could not be read. If it is in Google Drive, WhatsApp or another app, download it to this device first, then choose the downloaded copy.`)
  }

  // Kept for saving. Made now, because reading a PDF takes the bytes away.
  const original = new Blob([bytes as BlobPart], { type: file.type })
  const kind = kindOf(bytes)
  if (kind === 'heic') throw new Error(`${name} is an iPhone-style photo (HEIC), which the app can't open. Save it as JPG or PNG first.`)
  if (kind === 'photoshop' || kind === 'tiff') throw new Error(`${name} is a ${kind === 'tiff' ? 'TIFF' : 'Photoshop'} file. Export it as PNG or PDF first.`)
  // Illustrator .ai files saved with "Create PDF Compatible File" (the default) open as PDFs.
  if (kind === 'unknown' && file.name.toLowerCase().endsWith('.ai'))
    throw new Error('This .ai file could not be read. In Illustrator, use File › Save As and tick "Create PDF Compatible File", or export a PNG/PDF instead.')
  if (kind === 'unknown') throw new Error(`${name} doesn't look like a picture or PDF. Try exporting it again as PNG or PDF.`)

  let canvas: HTMLCanvasElement
  let pdf: PdfInfo | null = null
  try {
    if (kind === 'pdf') ({ canvas, info: pdf } = await fromPdf(bytes))
    else canvas = await fromImage(bytes, kind)
  } catch (err) {
    const why = err instanceof Error && err.message ? ` (${err.message})` : ''
    throw new Error(`${name} could not be opened${why}. It may be damaged or too big for this device. Try exporting it again, at 300 ppi or less.`)
  }
  const blob = await toPng(canvas)
  if (!blob) throw new Error(`This device ran out of memory opening ${name}. Close other tabs, or export it smaller.`)
  // PDFs are kept as they are if at all reasonable, because their text and pictures can then be checked again later.
  const source = original.size <= blob.size || (kind === 'pdf' && original.size < 40e6) ? original : blob
  return {
    name: file.name,
    canvas,
    url: URL.createObjectURL(blob),
    source,
    width: canvas.width,
    height: canvas.height,
    pixels: kind === 'pdf' ? null : (fullSize.get(canvas) ?? [canvas.width, canvas.height]),
    pdf,
    opaque: kind === 'pdf' || kind === 'jpg' || isOpaque(canvas),
  }
}
