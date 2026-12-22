import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { applyCamera, productInfo, readView, viewerApi } from '../three/camera'
import { useStore } from '../store'
import { presetClips, type Preset } from './presets'
import { compile, contentLength, endView, makeTake, nearestTurn, newId, viewAt, type CamView, type Clip } from './timeline'

export type Aspect = '16:9' | '1:1' | '4:5' | '9:16'
export type Format = 'mp4' | 'webm'
export const ASPECTS: Record<Aspect, { ratio: number; use: string }> = {
  '16:9': { ratio: 16 / 9, use: 'YouTube, websites, presentations' },
  '1:1': { ratio: 1, use: 'Instagram and Facebook posts' },
  '4:5': { ratio: 4 / 5, use: 'Tall Instagram posts' },
  '9:16': { ratio: 9 / 16, use: 'Reels, TikTok, Stories' },
}

/** The video being made. Remembered between sessions. */
interface VideoState {
  clips: Clip[]
  aspect: Aspect
  /** Short side in pixels. */
  quality: 720 | 1080 | 2160
  fps: 30 | 60
  format: Format
  volume: number
  set: (patch: Partial<VideoState>) => void
}

export const useVideo = create<VideoState>()(
  persist(
    (set) => ({
      clips: [],
      aspect: '16:9',
      quality: 1080,
      fps: 30,
      format: 'mp4',
      volume: 0.8,
      set: (patch) => set(patch),
    }),
    {
      name: 'pack-it-maurice-video',
      version: 1,
      partialize: ({ clips, aspect, quality, fps, format, volume }) => ({ clips, aspect, quality, fps, format, volume }) as VideoState,
    },
  ),
)

export interface Music {
  name: string
  buffer: AudioBuffer
}

/** Moment-to-moment state: playhead, recording, exporting. Kept apart so it is never written to disk. */
interface PlayState {
  time: number
  playing: boolean
  selected: string | null
  recording: 'off' | 'countdown' | 'on'
  /** Seconds left in the countdown, or seconds recorded so far. */
  recordClock: number
  exporting: { progress: number; note: string } | null
  result: { blob: Blob; url: string; name: string } | null
  music: Music | null
  thumbs: Record<string, string>
  undo: Clip[][]
}

export const usePlay = create<PlayState>()(() => ({
  time: 0,
  playing: false,
  selected: null,
  recording: 'off',
  recordClock: 0,
  exporting: null,
  result: null,
  music: null,
  thumbs: {},
  undo: [],
}))

export const outputSize = (aspect: Aspect, quality: number): [number, number] => {
  const r = ASPECTS[aspect].ratio
  const even = (n: number) => Math.round(n / 2) * 2
  return r >= 1 ? [even(quality * r), quality] : [quality, even(quality / r)]
}

// ---------- moving the camera ----------

/** Shows a moment of the video in the 3D view. */
export function showView(v: CamView | null) {
  if (!v) return
  applyCamera(v)
  const s = useStore.getState()
  if (Math.abs(s.fold - v.fold) > 1e-4 || s.playing) s.set({ fold: v.fold, playing: false })
}

export function seek(time: number) {
  const { clips } = useVideo.getState()
  const t = Math.min(compile(clips).duration, Math.max(0, time))
  usePlay.setState({ time: t, playing: false })
  showView(viewAt(clips, t))
}

export function play(from?: number) {
  const { clips } = useVideo.getState()
  const { duration } = compile(clips)
  if (duration <= 0) return
  const { time, recording } = usePlay.getState()
  if (recording !== 'off') return
  const start = from ?? (time >= duration - 0.02 ? 0 : time)
  useStore.getState().set({ playing: false })
  usePlay.setState({ time: start, playing: true })
}
export const pause = () => usePlay.setState({ playing: false })

// ---------- editing the timeline ----------

let lastEdit = { key: '', at: 0 }
/** Changes the clips and remembers the old ones for Undo. Edits sharing a `key` in quick succession count as one. */
function edit(clips: Clip[], key = '') {
  const before = useVideo.getState().clips
  const now = Date.now()
  if (!key || key !== lastEdit.key || now - lastEdit.at > 1200) usePlay.setState((p) => ({ undo: [...p.undo.slice(-49), before] }))
  lastEdit = { key, at: now }
  useVideo.setState({ clips })
  const { duration } = compile(clips)
  if (usePlay.getState().time > duration) usePlay.setState({ time: duration })
}

export function undo() {
  const { undo: stack, selected } = usePlay.getState()
  if (!stack.length) return
  const clips = stack[stack.length - 1]
  lastEdit = { key: '', at: 0 }
  usePlay.setState({ undo: stack.slice(0, -1), playing: false, selected: clips.some((c) => c.id === selected) ? selected : null })
  useVideo.setState({ clips })
  seek(usePlay.getState().time)
}

export function clearAll() {
  edit([])
  usePlay.setState({ selected: null, time: 0, playing: false })
}

export function addPreset(preset: Preset) {
  const { clips } = useVideo.getState()
  const added = presetClips(preset, productInfo(), clips.length ? endView(clips[clips.length - 1]) : null)
  const next = [...clips, ...added]
  edit(next)
  usePlay.setState({ selected: null })
  play(compile(next).marks[clips.length].start)
}

export function addCurrentView() {
  const { clips } = useVideo.getState()
  const v = readView(useStore.getState().fold)
  if (!v) return
  if (clips.length) v.az = nearestTurn(v.az, endView(clips[clips.length - 1]).az)
  const clip: Clip = { id: newId(), kind: 'shot', name: `View ${clips.length + 1}`, view: v, travel: 2, hold: 0.5, ease: 'smooth' }
  const next = [...clips, clip]
  edit(next)
  usePlay.setState({ selected: clip.id, playing: false, time: compile(next).marks[next.length - 1].arrive })
}

export function patchClip(id: string, patch: Partial<Clip>, key?: string) {
  const { clips } = useVideo.getState()
  edit(
    clips.map((c) => (c.id === id ? ({ ...c, ...patch } as Clip) : c)),
    key && `${id}:${key}`,
  )
}

/** Replaces a shot's camera position with what is on screen now. */
export function updateView(id: string) {
  const clip = useVideo.getState().clips.find((c) => c.id === id)
  const v = readView(useStore.getState().fold)
  if (!v || clip?.kind !== 'shot') return
  v.az = nearestTurn(v.az, clip.view.az)
  patchClip(id, { view: v })
}

export function removeClip(id: string) {
  const { clips } = useVideo.getState()
  const i = clips.findIndex((c) => c.id === id)
  if (i < 0) return
  const next = clips.filter((c) => c.id !== id)
  edit(next)
  usePlay.setState({ selected: null })
  if (next.length) seek(compile(next).marks[Math.min(i, next.length - 1)].arrive)
}

export function moveClip(id: string, by: -1 | 1) {
  const clips = [...useVideo.getState().clips]
  const i = clips.findIndex((c) => c.id === id)
  const j = i + by
  if (i < 0 || j < 0 || j >= clips.length) return
  ;[clips[i], clips[j]] = [clips[j], clips[i]]
  edit(clips)
  selectClip(id)
}

export function selectClip(id: string) {
  const { clips } = useVideo.getState()
  const i = clips.findIndex((c) => c.id === id)
  if (i < 0) return
  usePlay.setState({ selected: id })
  const m = compile(clips).marks[i]
  // Land a hair inside the clip so a hard cut shows this clip rather than the end of the previous one.
  seek(contentLength(clips[i]) > 0 ? m.arrive + 0.001 : m.arrive)
}

// ---------- recording ----------

export const MAX_TAKE = 60
const raw: { t: number; view: CamView }[] = []
let countdown: ReturnType<typeof setInterval> | undefined

export function startRecording() {
  if (usePlay.getState().recording !== 'off') return
  raw.length = 0
  usePlay.setState({ recording: 'countdown', recordClock: 3, playing: false, selected: null })
  countdown = setInterval(() => {
    const left = usePlay.getState().recordClock - 1
    if (left > 0) return usePlay.setState({ recordClock: left })
    clearInterval(countdown)
    usePlay.setState({ recording: 'on', recordClock: 0 })
  }, 800)
}

/** Called once per frame while recording. */
export function sampleRecording() {
  const v = readView(useStore.getState().fold)
  if (!v) return
  const t = performance.now() / 1000
  raw.push({ t, view: v })
  const clock = t - raw[0].t
  if (Math.floor(clock * 10) !== Math.floor(usePlay.getState().recordClock * 10)) usePlay.setState({ recordClock: clock })
  if (clock >= MAX_TAKE) stopRecording()
}

export function stopRecording() {
  clearInterval(countdown)
  const was = usePlay.getState().recording
  usePlay.setState({ recording: 'off', recordClock: 0 })
  if (was !== 'on') return
  const { clips } = useVideo.getState()
  const take = makeTake(raw, `My move ${clips.filter((c) => c.kind === 'take').length + 1}`)
  raw.length = 0
  if (!take) {
    useStore.getState().notify('Nothing moved while recording. Press Record, then drag the product to turn it.', 'warn')
    return
  }
  if (clips.length) {
    const end = endView(clips[clips.length - 1])
    const shift = nearestTurn(take.samples[0][0], end.az) - take.samples[0][0]
    take.samples = take.samples.map((s) => [s[0] + shift, ...s.slice(1)])
  }
  const next = [...clips, take]
  edit(next)
  usePlay.setState({ selected: take.id })
  play(compile(next).marks[next.length - 1].start)
}

/** Lets the camera follow the product for a moment, e.g. while the fold slider is dragged. */
export const followFold = () => {
  viewerApi.followUntil = performance.now() + 900
}
