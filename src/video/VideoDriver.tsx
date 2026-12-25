import { useFrame, useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import * as THREE from 'three'
import { placeCamera, viewerApi } from '../three/camera'
import { useStore } from '../store'
import { startMusic, stopMusic } from './music'
import { sampleRecording, seek, showView, usePlay, useVideo } from './store'
import { compile, fromVec, viewAt, type Clip } from './timeline'

/** Lives inside the 3D view: plays the timeline, records camera moves and draws the shot thumbnails. */
export function VideoDriver() {
  const inStudio = useStore((s) => s.view === 'video')

  useFrame((_, dt) => {
    const p = usePlay.getState()
    if (p.exporting) return
    if (p.recording === 'on') return sampleRecording()
    if (!p.playing) return
    const { clips } = useVideo.getState()
    const { duration } = compile(clips)
    // After a hiccup, carry on from where we were rather than jumping ahead.
    const time = Math.min(duration, p.time + Math.min(dt, 0.25))
    usePlay.setState({ time, playing: time < duration })
    showView(viewAt(clips, time))
  })

  // Music follows the play button.
  useEffect(
    () =>
      usePlay.subscribe((now, before) => {
        if (now.playing && !before.playing) startMusic(now.music, now.time, useVideo.getState().volume)
        if (!now.playing && before.playing) stopMusic()
      }),
    [],
  )

  // Entering the studio shows the video at the playhead; leaving stops everything.
  useEffect(() => {
    if (!inStudio) return
    if (useVideo.getState().clips.length) seek(usePlay.getState().time)
    return () => usePlay.setState({ playing: false, recording: 'off' })
  }, [inStudio])

  return inStudio ? <Thumbnails /> : null
}

const firstView = (c: Clip) => (c.kind === 'shot' ? c.view : fromVec(c.samples[Math.floor(c.samples.length / 2)]))

function Thumbnails() {
  const get = useThree((s) => s.get)
  const clips = useVideo((s) => s.clips)
  const aspect = useVideo((s) => s.aspect)
  const busy = usePlay((s) => s.playing || s.recording !== 'off' || s.exporting !== null)
  // Anything that changes how the product looks should refresh the pictures.
  const look = useStore((s) =>
    [s.templateId, JSON.stringify(s.params[s.templateId]), s.look, s.finish, s.lighting, s.backdrop, s.artwork?.url, s.paper, s.paperDepth, s.paperSize, JSON.stringify([s.effects, s.stickers]), Object.values(s.pictures).map((p) => p?.url).join()].join('|'),
  )

  useEffect(() => {
    if (busy || !clips.length) return
    const timer = setTimeout(() => {
      const built = viewerApi.built
      if (!built || usePlay.getState().playing) return
      const { gl, scene, camera, size } = get()
      const cam = (camera as THREE.PerspectiveCamera).clone()
      const h = 116
      const w = Math.round((h * size.width) / size.height)
      const out = document.createElement('canvas')
      out.width = w
      out.height = h
      const ctx = out.getContext('2d')!
      ctx.imageSmoothingQuality = 'high'
      const thumbs: Record<string, string> = {}
      const dpr = gl.getPixelRatio()
      gl.setPixelRatio(Math.min(dpr, (h * 2) / size.height))
      for (const c of clips) {
        const v = firstView(c)
        built.setFold(v.fold)
        placeCamera(cam, v)
        gl.render(scene, cam)
        ctx.clearRect(0, 0, w, h)
        ctx.drawImage(gl.domElement, 0, 0, w, h)
        thumbs[c.id] = out.toDataURL('image/png')
      }
      // Everything happens within one frame, so the user never sees the camera jump.
      gl.setPixelRatio(dpr)
      built.setFold(useStore.getState().fold)
      gl.render(scene, camera)
      usePlay.setState({ thumbs })
    }, 350)
    return () => clearTimeout(timer)
  }, [clips, aspect, busy, look, get])
  return null
}
