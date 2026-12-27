import type { Pt } from '../dieline/types'

/*
 * A small PDF writer for files that go to a printer. It makes what general PDF libraries leave out: real spot
 * colours, overprint, named layers (of which some never print), and the trim and bleed boxes. All positions are in
 * mm, with y downwards.
 */

const K = 72 / 25.4
const n = (v: number) => String(Math.round(v * 1000) / 1000)

export type Cmyk = readonly [number, number, number, number]
/** An ink: a mix of process colours (0–100), or a spot colour that gets a printing plate or tool of its own. */
export type Ink = Cmyk | { spot: string; look: Cmyk }

/** Every plate at once, for the crosses that printers line plates up with. */
export const REGISTRATION: Ink = { spot: 'All', look: [100, 100, 100, 100] }

/** Widths of the printable ASCII characters in Helvetica, in thousandths of the type size. */
const WIDTHS = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584]
/** Characters that this kind of text keeps in a different place than Unicode does. */
const MOVED: Record<string, number> = { '€': 0x80, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97 }

/** Keeps what the built-in font can show. Other scripts are left out rather than printed as nonsense. */
const readable = (s: string) =>
  [...s.normalize('NFC')]
    .map((c) => (MOVED[c] ? String.fromCharCode(MOVED[c]) : c.charCodeAt(0) < 256 && c.length === 1 ? c : ''))
    .join('')
    .replace(/ {2,}/g, ' ')
    .trim()
const widthOf = (s: string) => [...s].reduce((w, c) => w + (WIDTHS[c.charCodeAt(0) - 32] ?? 556), 0) / 1000
const latin = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))
/** Text about the file, which may be in any script. */
const about = (s: string) => `<FEFF${[...s].flatMap((c) => c.split('')).map((u) => u.charCodeAt(0).toString(16).padStart(4, '0')).join('')}>`
const box = (h: number, b: { minX: number; minY: number; maxX: number; maxY: number }) => `[${[b.minX, h - b.maxY, b.maxX, h - b.minY].map((v) => n(v * K)).join(' ')}]`

interface Stroke {
  ink: Ink
  /** Line width in points, as printers specify it. */
  width: number
  dash?: number[]
  closed?: boolean
}

export class PdfPage {
  readonly ops: string[] = []
  readonly images = new Set<number>()
  trim?: string
  bleed?: string
  constructor(
    private file: PdfFile,
    readonly w: number,
    readonly h: number,
  ) {}

  private at = ([x, y]: Pt) => `${n(x * K)} ${n((this.h - y) * K)}`

  boxes(trim: { minX: number; minY: number; maxX: number; maxY: number }, bleed: typeof trim) {
    this.trim = box(this.h, trim)
    this.bleed = box(this.h, bleed)
  }

  /** Everything drawn in `draw` belongs to this layer. A layer can carry on over several pages. */
  layer(name: string, draw: () => void, prints = true) {
    this.ops.push(`/OC /L${this.file.layer(name, prints)} BDC`)
    draw()
    this.ops.push('EMC')
  }

  private path = (pts: Pt[], closed: boolean) => pts.map((p, i) => `${this.at(p)} ${i ? 'l' : 'm'}`).join(' ') + (closed ? ' h' : '')

  /**
   * Lines. Spot colours overprint: they are printed on top of the artwork, or used by a tool, without leaving a
   * white gap in the colours below.
   */
  lines(all: Pt[][], s: Stroke) {
    if (!all.length) return
    const ends = (p: Pt[]) => s.closed || (p.length > 2 && Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 1e-6)
    const paths = all.map((p) => this.path(p, ends(p))).join('\n')
    this.ops.push(`q ${this.file.ink(s.ink, true)} ${'spot' in s.ink ? '/Over gs ' : ''}${n(s.width)} w 1 j [${(s.dash ?? []).map((d) => n(d * K)).join(' ')}] 0 d\n${paths} S Q`)
  }

  /** Solid areas. White is real white here: it removes the ink below, so the bare board shows. */
  areas(all: Pt[][], ink: Ink) {
    if (all.length) this.ops.push(`q /Knock gs ${this.file.ink(ink, false)}\n${all.map((p) => this.path(p, true)).join('\n')} f Q`)
  }

  text(words: string, [x, y]: Pt, size: number, ink: Ink, { centre = false, turn = 0 } = {}) {
    const s = readable(words)
    if (!s) return
    const a = (-turn * Math.PI) / 180
    const [c, d] = [Math.cos(a), Math.sin(a)]
    const back = centre ? (widthOf(s) * size) / 2 : 0
    this.ops.push(`BT ${this.file.ink(ink, false)} /F1 ${n(size * K)} Tf ${n(c)} ${n(d)} ${n(-d)} ${n(c)} ${this.at([x - back * c, y + back * d])} Tm (${s.replace(/[\\()]/g, '\\$&')}) Tj ET`)
  }

  /** A picture, cut off at the edges of `shape`. */
  picture(id: number, x: number, y: number, w: number, h: number, shape?: Pt[][]) {
    this.images.add(id)
    const clip = shape?.length ? `${shape.map((p) => this.path(p, true)).join(' ')} W n ` : ''
    this.ops.push(`q ${clip}${n(w * K)} 0 0 ${n(h * K)} ${this.at([x, y + h])} cm /P${id} Do Q`)
  }
}

export class PdfFile {
  private pages: PdfPage[] = []
  private spots: { name: string; look: Cmyk }[] = []
  private layers: { name: string; prints: boolean }[] = []
  private pictures: { data: Uint8Array; w: number; h: number }[] = []

  constructor(private title: string) {}

  page(w: number, h: number): PdfPage {
    const p = new PdfPage(this, w, h)
    this.pages.push(p)
    return p
  }

  layer(name: string, prints: boolean): number {
    const i = this.layers.findIndex((l) => l.name === name)
    return i >= 0 ? i : this.layers.push({ name, prints }) - 1
  }

  /** Adds a picture once. It can then be drawn as often as needed. */
  addPicture(c: HTMLCanvasElement, quality = 0.93): number {
    const data = Uint8Array.from(atob(c.toDataURL('image/jpeg', quality).split(',')[1]), (q) => q.charCodeAt(0))
    return this.pictures.push({ data, w: c.width, h: c.height }) - 1
  }

  ink(ink: Ink, line: boolean): string {
    if (!('spot' in ink)) return `${ink.map((v) => n(v / 100)).join(' ')} ${line ? 'K' : 'k'}`
    let i = this.spots.findIndex((s) => s.name === ink.spot)
    if (i < 0) i = this.spots.push({ name: ink.spot, look: ink.look }) - 1
    return line ? `/S${i} CS 1 SCN` : `/S${i} cs 1 scn`
  }

  save(): ArrayBuffer {
    const parts: Uint8Array[] = []
    const at: number[] = []
    let length = 0
    const put = (d: Uint8Array | string) => {
      const b = typeof d === 'string' ? latin(d) : d
      parts.push(b)
      length += b.length
    }
    const object = (id: number, body: string, stream?: Uint8Array) => {
      at[id] = length
      put(`${id} 0 obj\n${stream ? body.replace(/>>$/, `/Length ${stream.length} >>`) : body}\n`)
      if (stream) {
        put('stream\n')
        put(stream)
        put('\nendstream\n')
      }
      put('endobj\n')
    }
    // 1 catalogue, 2 pages, 3 about, 4 font, then layers, spot colours, pictures, and two for every page.
    const L = 5
    const S = L + this.layers.length
    const P = S + this.spots.length
    const G = P + this.pictures.length
    const total = G + this.pages.length * 2
    const refs = (from: number, count: number) => Array.from({ length: count }, (_, i) => `${from + i} 0 R`).join(' ')

    // The second line tells other programs that this isn't plain text.
    put('%PDF-1.6\n%\xE2\xE3\xCF\xD3\n')
    const all = refs(L, this.layers.length)
    object(1, `<< /Type /Catalog /Pages 2 0 R /PageMode /UseOC /OCProperties << /OCGs [${all}] /D << /Name (Layers) /Order [${all}] /ON [${all}] /AS [<< /Event /Print /Category [/Print] /OCGs [${all}] >>] >> >> >>`)
    object(2, `<< /Type /Pages /Count ${this.pages.length} /Kids [${this.pages.map((_, i) => `${G + i * 2} 0 R`).join(' ')}] >>`)
    object(3, `<< /Title ${about(this.title)} /Creator (Pack it Maurice) /Producer (Pack it Maurice) >>`)
    object(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
    this.layers.forEach((l, i) => object(L + i, `<< /Type /OCG /Name (${l.name.replace(/[\\()]/g, '\\$&')}) /Usage << /Print << /PrintState /${l.prints ? 'ON' : 'OFF'} >> >> >>`))
    this.spots.forEach((s, i) =>
      object(S + i, `[/Separation /${s.name.replace(/[^A-Za-z0-9_-]/g, (c) => `#${c.charCodeAt(0).toString(16).padStart(2, '0')}`)} /DeviceCMYK << /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [${s.look.map((v) => n(v / 100)).join(' ')}] /N 1 >>]`),
    )
    this.pictures.forEach((p, i) => object(P + i, `<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode >>`, p.data))
    const shared = `/Font << /F1 4 0 R >> /ExtGState << /Over << /Type /ExtGState /OP true /op true /OPM 1 >> /Knock << /Type /ExtGState /OP false /op false >> >> /ColorSpace << ${this.spots.map((_, i) => `/S${i} ${S + i} 0 R`).join(' ')} >> /Properties << ${this.layers.map((_, i) => `/L${i} ${L + i} 0 R`).join(' ')} >>`
    this.pages.forEach((p, i) => {
      const media = `[0 0 ${n(p.w * K)} ${n(p.h * K)}]`
      const xo = [...p.images].map((k) => `/P${k} ${P + k} 0 R`).join(' ')
      object(G + i * 2, `<< /Type /Page /Parent 2 0 R /MediaBox ${media} ${p.bleed ? `/BleedBox ${p.bleed} /TrimBox ${p.trim} ` : ''}/Resources << ${shared} /XObject << ${xo} >> >> /Contents ${G + i * 2 + 1} 0 R >>`)
      object(G + i * 2 + 1, '<< >>', latin(p.ops.join('\n')))
    })
    const start = length
    put(`xref\n0 ${total}\n0000000000 65535 f \n${Array.from({ length: total - 1 }, (_, i) => `${String(at[i + 1]).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${total} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${start}\n%%EOF\n`)
    const out = new Uint8Array(length)
    let o = 0
    for (const p of parts) {
      out.set(p, o)
      o += p.length
    }
    return out.buffer
  }
}
