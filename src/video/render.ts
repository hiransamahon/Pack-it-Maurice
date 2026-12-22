import {
  AudioBufferSource,
  BufferTarget,
  canEncodeAudio,
  canEncodeVideo,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  Quality,
  WebMOutputFormat,
  type AudioCodec,
  type VideoCodec,
} from 'mediabunny'
import type * as THREE from 'three'
import { placeCamera, viewerApi } from '../three/camera'
import { useStore } from '../store'
import { renderSoundtrack } from './music'
import { outputSize, showView, usePlay, useVideo, type Format } from './store'
import { compile, viewAt } from './timeline'

let cancelled = false
export const cancelExport = () => {
  cancelled = true
}

/** Lets the browser breathe between frames. Unlike a timer, this isn't slowed down in background windows. */
const channel = new MessageChannel()
const nextTask = () =>
  new Promise<void>((resolve) => {
    channel.port1.onmessage = () => resolve()
    channel.port2.postMessage(0)
  })

async function pickCodecs(format: Format, width: number, height: number, quality: Quality) {
  const wanted: Record<Format, { video: VideoCodec[]; audio: AudioCodec[] }> = {
    mp4: { video: ['avc'], audio: ['aac', 'mp3', 'opus'] },
    webm: { video: ['vp9', 'vp8', 'av1'], audio: ['opus', 'vorbis'] },
  }
  // Every PC can make WebM; a few can't make MP4 at the biggest sizes, so fall back rather than fail.
  for (const f of format === 'mp4' ? (['mp4', 'webm'] as const) : (['webm'] as const)) {
    for (const video of wanted[f].video) {
      if (!(await canEncodeVideo(video, { width, height, quality }))) continue
      let audio: AudioCodec | null = null
      for (const a of wanted[f].audio) {
        if (await canEncodeAudio(a, { numberOfChannels: 2, sampleRate: 48000 })) {
          audio = a
          break
        }
      }
      return { format: f, video, audio }
    }
  }
  throw new Error('This computer cannot make a video at this size. Try 1080p or 720p.')
}

function slice(buffer: AudioBuffer, from: number, to: number): AudioBuffer {
  const a = Math.round(from * buffer.sampleRate)
  const b = Math.min(buffer.length, Math.round(to * buffer.sampleRate))
  const out = new AudioBuffer({ length: Math.max(1, b - a), numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate })
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) out.copyToChannel(buffer.getChannelData(ch).subarray(a, b), ch)
  return out
}

/**
 * Makes the video file. Every frame is drawn at full size and in order, however long each one takes,
 * so the result is perfectly smooth even on a slow computer.
 */
export async function exportVideo(baseName: string): Promise<void> {
  const { clips, aspect, quality: shortSide, fps, format: wantedFormat, volume } = useVideo.getState()
  const { duration } = compile(clips)
  const { music, result } = usePlay.getState()
  if (duration <= 0 || !viewerApi.get) return
  if (result) URL.revokeObjectURL(result.url)

  cancelled = false
  const [width, height] = outputSize(aspect, shortSide)
  const before = viewAt(clips, usePlay.getState().time)
  useStore.getState().set({ playing: false })
  usePlay.setState({ playing: false, result: null, exporting: { progress: 0, note: 'Getting ready…' } })

  const state = viewerApi.get()
  const { gl } = state
  const camera = state.camera as THREE.PerspectiveCamera
  const oldRatio = gl.getPixelRatio()
  let output: Output | undefined
  try {
    // About 0.12 bits per pixel keeps flat colours and small type clean.
    const quality = new Quality({ bitrate: Math.round(width * height * fps * 0.12), bitrateMode: 'variable' })
    const codecs = await pickCodecs(wantedFormat, width, height, quality)

    // Wait until the 3D view has handed over its render loop.
    for (let i = 0; viewerApi.get().frameloop !== 'never'; i++) {
      if (i > 200) throw new Error('The 3D view did not respond. Please try again.')
      await new Promise((r) => setTimeout(r, 10))
    }

    const target = new BufferTarget()
    output = new Output({ target, format: codecs.format === 'mp4' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat() })
    const video = new CanvasSource(gl.domElement, { codec: codecs.video, quality, keyFrameInterval: 1 })
    output.addVideoTrack(video, { frameRate: fps })

    let soundtrack: AudioBuffer | null = null
    let audio: AudioBufferSource | null = null
    if (music && codecs.audio) {
      soundtrack = await renderSoundtrack(music, duration, volume)
      audio = new AudioBufferSource({ codec: codecs.audio, quality: new Quality({ bitrate: 192_000 }) })
      output.addAudioTrack(audio)
    }
    await output.start()

    const frames = Math.max(1, Math.round(duration * fps))
    let audioDone = 0
    for (let i = 0; i < frames; i++) {
      if (cancelled) break
      const t = i / fps
      if (gl.domElement.width !== width || gl.domElement.height !== height) {
        gl.setPixelRatio(1)
        gl.setSize(width, height, false)
      }
      const view = viewAt(clips, t)!
      viewerApi.built!.setFold(view.fold)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      placeCamera(camera, view)
      state.advance(1 + t)

      // Keep the sound a second ahead of the picture.
      while (soundtrack && audio && audioDone < Math.min(duration, t + 1)) {
        const to = Math.min(duration, audioDone + 1)
        await audio.add(slice(soundtrack, audioDone, to))
        audioDone = to
      }
      await video.add(t, 1 / fps)
      if (i % 3 === 0) usePlay.setState({ exporting: { progress: i / frames, note: `Frame ${i + 1} of ${frames}` } })
      await nextTask()
    }

    if (cancelled) {
      await output.cancel()
      return
    }
    usePlay.setState({ exporting: { progress: 1, note: 'Finishing the file…' } })
    await output.finalize()
    const blob = new Blob([target.buffer!], { type: codecs.format === 'mp4' ? 'video/mp4' : 'video/webm' })
    usePlay.setState({ result: { blob, url: URL.createObjectURL(blob), name: `${baseName}_${aspect.replace(':', 'x')}.${codecs.format}` } })
    if (codecs.format !== wantedFormat) useStore.getState().notify('This computer can’t make an MP4 at this size, so the video was made as WebM instead.', 'warn')
    if (music && !codecs.audio) useStore.getState().notify('This computer can’t add sound to this kind of video. Try the WebM format.', 'warn')
  } catch (err) {
    if (output && output.state !== 'finalized' && output.state !== 'canceled') await output.cancel().catch(() => {})
    useStore.getState().notify(`Could not make the video: ${(err as Error).message}`, 'error')
  } finally {
    // Put the on-screen view back exactly as it was.
    const { size } = viewerApi.get()
    gl.setPixelRatio(oldRatio)
    gl.setSize(size.width, size.height, false)
    camera.aspect = size.width / size.height
    camera.updateProjectionMatrix()
    viewerApi.built?.setFold(useStore.getState().fold)
    usePlay.setState({ exporting: null })
    showView(before)
  }
}
