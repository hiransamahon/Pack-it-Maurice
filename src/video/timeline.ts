/**
 * Camera moves for the video studio.
 *
 * A view is stored relative to the product rather than in absolute positions: the zoom is a multiple
 * of "the distance at which the product fits the frame", and the target is measured in product radii.
 * That way a video still frames correctly after changing the box size or switching to a vertical video.
 */
export interface CamView {
  /** Angle around the product in radians. Not wrapped, so a full spin is +2π. 0 = straight at the front. */
  az: number
  /** Angle down from directly overhead, in radians. π/2 = eye level. */
  polar: number
  /** Camera distance; 1 = product fits the frame, smaller = closer. */
  zoom: number
  /** What the camera looks at, relative to the product's centre, in product radii. */
  target: [number, number, number]
  /** 0 = flat sheet, 1 = folded. */
  fold: number
}

interface ClipBase {
  id: string
  name: string
  /** Seconds spent moving here from the previous clip. Ignored on the first clip; 0 = hard cut. */
  travel: number
  /** smooth = eases in and out, flowing through shots without a pause. linear = constant speed. */
  ease: 'smooth' | 'linear'
}
export interface ShotClip extends ClipBase {
  kind: 'shot'
  view: CamView
  /** Seconds to stay on this view. */
  hold: number
}
export interface TakeClip extends ClipBase {
  kind: 'take'
  /** Recorded camera movement, evenly spaced, `rate` samples a second. */
  samples: number[][]
  rate: number
  /** Playback length in seconds (changing it speeds the take up or slows it down). */
  length: number
}
export type Clip = ShotClip | TakeClip

// Interpolation works on plain vectors. Zoom is handled as a logarithm so zooming feels even.
export const toVec = (v: CamView): number[] => [v.az, v.polar, Math.log(Math.max(0.02, v.zoom)), ...v.target, v.fold]
export const fromVec = (a: number[]): CamView => ({
  az: a[0],
  polar: Math.min(Math.PI * 0.95, Math.max(0.03, a[1])),
  zoom: Math.exp(a[2]),
  target: [a[3], a[4], a[5]],
  fold: Math.min(1, Math.max(0, a[6])),
})

const clipStart = (c: Clip) => (c.kind === 'shot' ? toVec(c.view) : c.samples[0])
const clipEnd = (c: Clip) => (c.kind === 'shot' ? toVec(c.view) : c.samples[c.samples.length - 1])
export const contentLength = (c: Clip) => (c.kind === 'shot' ? c.hold : c.length)
export const endView = (c: Clip) => fromVec(clipEnd(c))

interface Seg {
  kind: 'travel' | 'hold' | 'take'
  t0: number
  t1: number
  from: number[]
  to: number[]
  linear: boolean
  m0: number[]
  m1: number[]
  take?: TakeClip
}

export interface CompiledTimeline {
  segs: Seg[]
  duration: number
  /** For each clip: when the camera starts moving towards it, arrives, and leaves. */
  marks: { start: number; arrive: number; end: number }[]
}

const cache = new WeakMap<Clip[], CompiledTimeline>()

export function compile(clips: Clip[]): CompiledTimeline {
  const hit = cache.get(clips)
  if (hit) return hit
  const segs: Seg[] = []
  const marks: CompiledTimeline['marks'] = []
  let t = 0
  clips.forEach((c, i) => {
    const start = t
    if (i > 0 && c.travel > 0) {
      const from = clipEnd(clips[i - 1])
      segs.push({ kind: 'travel', t0: t, t1: t + c.travel, from, to: clipStart(c), linear: c.ease === 'linear', m0: [], m1: [] })
      t += c.travel
    }
    const arrive = t
    const len = contentLength(c)
    if (len > 0) {
      segs.push({
        kind: c.kind === 'shot' ? 'hold' : 'take',
        t0: t,
        t1: t + len,
        from: clipStart(c),
        to: clipEnd(c),
        linear: false,
        m0: [],
        m1: [],
        take: c.kind === 'take' ? c : undefined,
      })
      t += len
    }
    marks.push({ start, arrive, end: t })
  })

  // Speeds at the joins. Shots without a pause are passed through at speed; the limits keep each value
  // from overshooting (the fold must stay between flat and folded, the camera must not dip inside the box).
  const slope = (s: Seg) => s.to.map((v, k) => (v - s.from[k]) / (s.t1 - s.t0))
  const takeSpeed = (s: Seg, atEnd: boolean) => {
    const { samples, length } = s.take!
    const n = samples.length
    if (n < 2) return s.from.map(() => 0)
    const step = length / (n - 1)
    const [a, b] = atEnd ? [samples[n - 2], samples[n - 1]] : [samples[0], samples[1]]
    return a.map((v, k) => (b[k] - v) / step)
  }
  const same = (a: number[], b: number[]) => a.every((v, k) => Math.abs(v - b[k]) < 1e-9)
  const limit = (m: number, own: number) => (m * own <= 0 ? 0 : Math.sign(own) * Math.min(Math.abs(m), 3 * Math.abs(own)))

  const joinSpeed = (own: Seg, other: Seg | undefined, otherIsBefore: boolean): number[] => {
    const v = slope(own)
    if (!other) return v.map(() => 0)
    if (!same(otherIsBefore ? other.to : other.from, otherIsBefore ? own.from : own.to)) return v.map(() => 0) // hard cut
    if (other.kind === 'hold') return v.map(() => 0)
    if (other.kind === 'take') return takeSpeed(other, otherIsBefore).map((m, k) => limit(m, v[k]))
    const o = slope(other)
    if (other.linear) return o.map((m, k) => limit(m, v[k]))
    const d = own.t1 - own.t0
    const e = other.t1 - other.t0
    const w1 = d + 2 * e
    const w2 = 2 * d + e
    return v.map((a, k) => (a * o[k] <= 0 ? 0 : (w1 + w2) / (w1 / a + w2 / o[k])))
  }
  segs.forEach((s, i) => {
    if (s.kind !== 'travel' || s.linear) return
    s.m0 = joinSpeed(s, segs[i - 1], true)
    s.m1 = joinSpeed(s, segs[i + 1], false)
  })

  const out = { segs, duration: t, marks }
  cache.set(clips, out)
  return out
}

/** Where the camera is at time `t`. */
export function viewAt(clips: Clip[], t: number): CamView | null {
  if (!clips.length) return null
  const { segs, duration } = compile(clips)
  if (!segs.length || t >= duration) return fromVec(clipEnd(clips[clips.length - 1]))
  if (t <= 0) return fromVec(clipStart(clips[0]))
  let s = segs[0]
  for (const x of segs) {
    if (t >= x.t0) s = x
    else break
  }
  const d = s.t1 - s.t0
  const u = Math.min(1, Math.max(0, (t - s.t0) / d))
  if (s.kind === 'hold') return fromVec(s.from)
  if (s.kind === 'take') {
    const { samples } = s.take!
    const x = u * (samples.length - 1)
    const i = Math.min(samples.length - 2, Math.floor(x))
    if (i < 0) return fromVec(samples[0])
    return fromVec(samples[i].map((v, k) => v + (samples[i + 1][k] - v) * (x - i)))
  }
  if (s.linear) return fromVec(s.from.map((v, k) => v + (s.to[k] - v) * u))
  const u2 = u * u
  const u3 = u2 * u
  const h00 = 2 * u3 - 3 * u2 + 1
  const h10 = u3 - 2 * u2 + u
  const h01 = -2 * u3 + 3 * u2
  const h11 = u3 - u2
  return fromVec(s.from.map((v, k) => h00 * v + h10 * d * s.m0[k] + h01 * s.to[k] + h11 * d * s.m1[k]))
}

/** Shifts an angle by whole turns so it is the nearest equivalent to `ref`. */
export const nearestTurn = (az: number, ref: number) => az + Math.round((ref - az) / (2 * Math.PI)) * 2 * Math.PI

export const newId = () => Math.random().toString(36).slice(2, 9)

const RATE = 30

/** Turns raw recorded samples (uneven timing, shaky mouse) into an even, steadied take. */
export function makeTake(raw: { t: number; view: CamView }[], name: string): TakeClip | null {
  if (raw.length < 4) return null
  // Drop the pause before the first movement and after the last one, keeping a short beat at each end.
  const still = (a: number[], b: number[]) => a.every((v, k) => Math.abs(v - b[k]) < 0.004)
  const all = raw.map((r) => toVec(r.view))
  let first = 0
  let last = all.length - 1
  while (first < last && still(all[first], all[0])) first++
  if (first === last) return null
  while (last > first && still(all[last], all[all.length - 1])) last--
  const beat = 0.25
  const from = raw.findIndex((r) => r.t >= raw[first].t - beat)
  const to = raw.findLastIndex((r) => r.t <= raw[last].t + beat)
  raw = raw.slice(from, to + 1)

  const t0 = raw[0].t
  const length = raw[raw.length - 1].t - t0
  if (length < 0.3) return null
  const vecs = all.slice(from, to + 1)
  for (let i = 1; i < vecs.length; i++) vecs[i][0] = nearestTurn(vecs[i][0], vecs[i - 1][0])

  const n = Math.max(2, Math.round(length * RATE) + 1)
  const even: number[][] = []
  let j = 0
  for (let i = 0; i < n; i++) {
    const t = t0 + (i / (n - 1)) * length
    while (j < raw.length - 2 && raw[j + 1].t < t) j++
    const u = Math.min(1, Math.max(0, (t - raw[j].t) / Math.max(1e-6, raw[j + 1].t - raw[j].t)))
    even.push(vecs[j].map((v, k) => v + (vecs[j + 1][k] - v) * u))
  }

  // Gaussian smoothing, about a sixth of a second either side.
  const sigma = 5
  const reach = 12
  const samples = even.map((_, i) => {
    const sum = even[0].map(() => 0)
    let weight = 0
    for (let o = -reach; o <= reach; o++) {
      const s = even[Math.min(n - 1, Math.max(0, i + o))]
      const w = Math.exp(-(o * o) / (2 * sigma * sigma))
      weight += w
      for (let k = 0; k < sum.length; k++) sum[k] += s[k] * w
    }
    return sum.map((v) => Math.round((v / weight) * 1e5) / 1e5)
  })
  return { id: newId(), kind: 'take', name, travel: 0.8, ease: 'smooth', samples, rate: RATE, length: Math.round(length * 10) / 10 }
}
