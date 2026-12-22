/** Reads PNGs a strip at a time while shrinking them, so even huge ones open on tablets with little memory. */

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }

export function pngSize(b: Uint8Array): [number, number] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  return [v.getUint32(16), v.getUint32(20)]
}

export async function decodePng(bytes: Uint8Array, maxSide: number): Promise<HTMLCanvasElement> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const [W, H] = pngSize(bytes)
  const depth = bytes[24]
  const type = bytes[25]
  if (bytes[28] !== 0) throw new Error('interlaced PNG')
  const channels = CHANNELS[type]
  if (!channels || !W || !H) throw new Error('unknown kind of PNG')

  let palette: Uint8Array | null = null
  let clear: Uint8Array | null = null
  const packed: Uint8Array[] = []
  for (let at = 8; at + 12 <= bytes.length; ) {
    const len = view.getUint32(at)
    const name = String.fromCharCode(...bytes.subarray(at + 4, at + 8))
    const body = bytes.subarray(at + 8, at + 8 + len)
    if (name === 'PLTE') palette = body
    else if (name === 'tRNS') clear = body
    else if (name === 'IDAT') packed.push(body)
    else if (name === 'IEND') break
    at += 12 + len
  }

  const scale = Math.min(1, maxSide / Math.max(W, H))
  const tw = Math.max(1, Math.round(W * scale))
  const th = Math.max(1, Math.round(H * scale))
  const canvas = document.createElement('canvas')
  canvas.width = tw
  canvas.height = th
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('not enough memory')

  // Each source pixel is shared between the one or two target pixels it covers.
  const share = (n: number, t: number) => {
    const first = new Uint32Array(n)
    const part = new Float32Array(n)
    const f = t / n
    for (let i = 0; i < n; i++) {
      const a = i * f
      const b = Math.min(t, (i + 1) * f)
      first[i] = Math.min(t - 1, Math.floor(a + 1e-9))
      part[i] = Math.min(b, first[i] + 1) - a
    }
    return { first, part, f }
  }
  const sx = share(W, tw)
  const sy = share(H, th)

  const bpp = Math.max(1, (channels * depth) >> 3)
  const stride = Math.ceil((W * channels * depth) / 8)
  let prev = new Uint8Array(stride)
  let line = new Uint8Array(stride)
  const row = new Float32Array((tw + 1) * 4)
  let now = new Float32Array(tw * 4)
  let next = new Float32Array(tw * 4)
  const out = ctx.createImageData(tw, 1)
  let y = 0
  let ty = 0

  const flush = () => {
    const d = out.data
    for (let i = 0; i < tw * 4; i += 4) {
      const a = now[i + 3]
      const k = a > 0 ? 1 / a : 0
      d[i] = now[i] * k + 0.5
      d[i + 1] = now[i + 1] * k + 0.5
      d[i + 2] = now[i + 2] * k + 0.5
      d[i + 3] = a * 255 + 0.5
    }
    ctx.putImageData(out, 0, ty)
    const done = now
    now = next
    next = done.fill(0)
    ty++
  }

  const max = (1 << Math.min(depth, 8)) - 1
  const bytesEach = depth === 16 ? 2 : 1
  const clearGrey = clear && type === 0 ? (depth === 16 ? clear[0] : clear[1]) : -1
  const clearRgb = clear && type === 2 ? (depth === 16 ? [clear[0], clear[2], clear[4]] : [clear[1], clear[3], clear[5]]) : null
  const useLine = () => {
    row.fill(0)
    for (let x = 0; x < W; x++) {
      let r = 0
      let g = 0
      let b = 0
      let a = 1
      if (depth < 8) {
        const v = (line[(x * depth) >> 3] >> (8 - depth - ((x * depth) & 7))) & max
        if (type === 3) {
          r = palette![v * 3]
          g = palette![v * 3 + 1]
          b = palette![v * 3 + 2]
          if (clear && v < clear.length) a = clear[v] / 255
        } else {
          r = g = b = (v * 255) / max
          if (v === clearGrey) a = 0
        }
      } else {
        const p = x * channels * bytesEach
        if (type === 3) {
          const v = line[p]
          r = palette![v * 3]
          g = palette![v * 3 + 1]
          b = palette![v * 3 + 2]
          if (clear && v < clear.length) a = clear[v] / 255
        } else if (type === 0 || type === 4) {
          r = g = b = line[p]
          if (type === 4) a = line[p + bytesEach] / 255
          else if (r === clearGrey) a = 0
        } else {
          r = line[p]
          g = line[p + bytesEach]
          b = line[p + 2 * bytesEach]
          if (type === 6) a = line[p + 3 * bytesEach] / 255
          else if (clearRgb && r === clearRgb[0] && g === clearRgb[1] && b === clearRgb[2]) a = 0
        }
      }
      if (a === 0) continue
      const t = sx.first[x] * 4
      let w = sx.part[x] * a
      row[t] += r * w
      row[t + 1] += g * w
      row[t + 2] += b * w
      row[t + 3] += w
      w = (sx.f - sx.part[x]) * a
      if (w > 1e-7) {
        row[t + 4] += r * w
        row[t + 5] += g * w
        row[t + 6] += b * w
        row[t + 7] += w
      }
    }
    while (ty < sy.first[y]) flush()
    const w0 = sy.part[y]
    const w1 = sy.f - w0
    for (let i = 0; i < tw * 4; i++) now[i] += row[i] * w0
    if (w1 > 1e-7) for (let i = 0; i < tw * 4; i++) next[i] += row[i] * w1
  }

  const unfilter = (filter: number) => {
    if (filter === 1) for (let i = bpp; i < stride; i++) line[i] += line[i - bpp]
    else if (filter === 2) for (let i = 0; i < stride; i++) line[i] += prev[i]
    else if (filter === 3) for (let i = 0; i < stride; i++) line[i] += ((i >= bpp ? line[i - bpp] : 0) + prev[i]) >> 1
    else if (filter === 4)
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? line[i - bpp] : 0
        const b = prev[i]
        const c = i >= bpp ? prev[i - bpp] : 0
        const pa = Math.abs(b - c)
        const pb = Math.abs(a - c)
        const pc = Math.abs(a + b - 2 * c)
        line[i] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
  }

  const reader = new Blob(packed as BlobPart[]).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
  let filter = -1
  let have = 0
  while (y < H) {
    const { done, value } = await reader.read()
    if (done) break
    let i = 0
    while (i < value.length && y < H) {
      if (filter < 0) {
        filter = value[i++]
        have = 0
        continue
      }
      const n = Math.min(stride - have, value.length - i)
      line.set(value.subarray(i, i + n), have)
      have += n
      i += n
      if (have === stride) {
        unfilter(filter)
        useLine()
        const old = prev
        prev = line
        line = old
        filter = -1
        y++
      }
    }
  }
  if (y < H) throw new Error('the picture is cut short')
  reader.cancel().catch(() => {})
  while (ty < th) flush()
  return canvas
}
