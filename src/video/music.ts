import type { Music } from './store'

let ctx: AudioContext | undefined
let source: AudioBufferSourceNode | undefined
let gain: GainNode | undefined

export async function loadMusic(file: File): Promise<Music> {
  ctx ??= new AudioContext()
  try {
    return { name: file.name, buffer: await ctx.decodeAudioData(await file.arrayBuffer()) }
  } catch {
    throw new Error(`Could not open "${file.name}" as music. MP3, M4A and WAV files work best.`)
  }
}

export function startMusic(music: Music | null, at: number, volume: number) {
  stopMusic()
  if (!music || !ctx) return
  ctx.resume()
  source = ctx.createBufferSource()
  source.buffer = music.buffer
  source.loop = true
  gain = ctx.createGain()
  gain.gain.value = volume
  source.connect(gain).connect(ctx.destination)
  source.start(0, at % music.buffer.duration)
}

export function setMusicVolume(volume: number) {
  if (gain) gain.gain.value = volume
}

export function stopMusic() {
  try {
    source?.stop()
  } catch {
    /* already stopped */
  }
  source = undefined
}

/** The soundtrack for the finished video: repeated if too short, cut to length, with a gentle fade at the end. */
export async function renderSoundtrack(music: Music, duration: number, volume: number): Promise<AudioBuffer> {
  const rate = 48000
  const off = new OfflineAudioContext(2, Math.max(1, Math.ceil(duration * rate)), rate)
  const src = off.createBufferSource()
  src.buffer = music.buffer
  src.loop = true
  const g = off.createGain()
  const fade = Math.min(1.5, duration / 4)
  g.gain.setValueAtTime(volume, 0)
  g.gain.setValueAtTime(volume, duration - fade)
  g.gain.linearRampToValueAtTime(0, duration)
  src.connect(g).connect(off.destination)
  src.start()
  return off.startRendering()
}
