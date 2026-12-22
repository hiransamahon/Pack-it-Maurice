import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import { saveFile } from '../export/save'
import { Section, Segmented } from '../ui/fields'
import { loadMusic, setMusicVolume } from './music'
import { PRESETS } from './presets'
import { cancelExport, exportVideo } from './render'
import {
  addCurrentView,
  addPreset,
  ASPECTS,
  clearAll,
  followFold,
  moveClip,
  outputSize,
  patchClip,
  pause,
  play,
  removeClip,
  seek,
  selectClip,
  startRecording,
  stopRecording,
  undo,
  updateView,
  usePlay,
  useVideo,
  type Aspect,
  type Format,
} from './store'
import { compile, type Clip } from './timeline'

const secs = (n: number) => `${Math.round(n * 10) / 10}\u00a0s`
const clock = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`

export async function pickMusic(file?: File) {
  if (!file) return
  try {
    pause()
    const music = await loadMusic(file)
    usePlay.setState({ music })
  } catch (err) {
    useStore.getState().notify((err as Error).message, 'error')
  }
}

/** Left panel: ways to add movement. */
export function MovesPanel({ foldable }: { foldable: boolean }) {
  const recording = usePlay((s) => s.recording)
  return (
    <aside className="panel left">
      <Section title="Make your own">
        <button className="btn wide" onClick={recording === 'off' ? startRecording : stopRecording}>
          <span className="record-dot" />
          {recording === 'off' ? 'Record my own move' : 'Stop recording'}
        </button>
        <p className="muted small" style={{ margin: '6px 0 12px' }}>
          Turn the product with your mouse while it records. Shaky movement is smoothed out.
        </p>
        <button className="btn wide" disabled={recording !== 'off'} onClick={addCurrentView}>
          Add this view
        </button>
        <p className="muted small" style={{ margin: '6px 0 12px' }}>
          Place the camera, add the view, repeat. The video glides between them.
        </p>
        {foldable && <FoldControl />}
      </Section>
      <Section title="Ready-made moves">
        <div className="moves">
          {PRESETS.filter((p) => foldable || !p.foldOnly).map((p) => (
            <button key={p.id} className="move" disabled={recording !== 'off'} onClick={() => addPreset(p)}>
              <strong>{p.name}</strong>
              <span>{p.hint}</span>
              <b className="plus" aria-hidden>
                +
              </b>
            </button>
          ))}
        </div>
      </Section>
    </aside>
  )
}

/** Sits in the side panel here, so nothing covers the picture being filmed. */
function FoldControl() {
  const fold = useStore((s) => s.fold)
  const playing = useStore((s) => s.playing)
  const set = useStore((s) => s.set)
  const change = (patch: { fold: number; playing: boolean }) => {
    const { recording } = usePlay.getState()
    usePlay.setState({ playing: false })
    if (recording === 'off') followFold()
    set(patch)
  }
  return (
    <div className="slider-field" style={{ marginBottom: 0 }}>
      <span className="field-label">Fold the box</span>
      <button className="link" onClick={() => change({ fold: fold >= 0.999 ? 0 : fold, playing: !playing })}>
        {playing ? 'Pause' : 'Play fold'}
      </button>
      <input type="range" aria-label="Fold the box" min={0} max={1} step={0.001} value={fold} onChange={(e) => change({ fold: Number(e.target.value), playing: false })} />
    </div>
  )
}

function SecondsSlider(p: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <label className="slider-field">
      <span className="field-label">{p.label}</span>
      <output>{secs(p.value)}</output>
      <input type="range" min={p.min} max={p.max} step={0.1} value={p.value} onChange={(e) => p.onChange(Number(e.target.value))} />
    </label>
  )
}

function ShotSettings({ clip, index, count }: { clip: Clip; index: number; count: number }) {
  return (
    <Section title={clip.kind === 'shot' ? 'Selected view' : 'Selected recording'}>
      <input className="name-input" aria-label="Name" value={clip.name} onChange={(e) => patchClip(clip.id, { name: e.target.value }, 'name')} />
      {index > 0 && (
        <>
          <SecondsSlider label="Time to get here" value={clip.travel} min={0} max={12} onChange={(travel) => patchClip(clip.id, { travel }, 'travel')} />
          {clip.travel === 0 ? (
            <p className="muted small">At 0 seconds the video cuts straight to this view.</p>
          ) : (
            <div className="field">
              <span className="field-label">Movement</span>
              <Segmented<Clip['ease']>
                fill
                value={clip.ease}
                onChange={(ease) => patchClip(clip.id, { ease })}
                options={[
                  { value: 'smooth', label: 'Smooth', title: 'Starts and stops gently' },
                  { value: 'linear', label: 'Steady', title: 'Same speed all the way' },
                ]}
              />
            </div>
          )}
        </>
      )}
      {clip.kind === 'shot' ? (
        <>
          <SecondsSlider label="Stay here for" value={clip.hold} min={0} max={8} onChange={(hold) => patchClip(clip.id, { hold }, 'hold')} />
          <button className="btn wide" onClick={() => updateView(clip.id)} title="Move the camera first, then press this">
            Use the camera’s current view
          </button>
        </>
      ) : (
        <SecondsSlider label="Length (longer = slower)" value={clip.length} min={0.5} max={60} onChange={(length) => patchClip(clip.id, { length }, 'length')} />
      )}
      <div className="row">
        <button className="btn small" disabled={index === 0} onClick={() => moveClip(clip.id, -1)}>
          Earlier
        </button>
        <button className="btn small" disabled={index === count - 1} onClick={() => moveClip(clip.id, 1)}>
          Later
        </button>
        <button className="btn small" style={{ marginLeft: 'auto' }} onClick={() => removeClip(clip.id)}>
          Delete
        </button>
      </div>
    </Section>
  )
}

/** Right panel: the selected shot, video format, music and export. */
export function VideoPanel({ baseName }: { baseName: string }) {
  const v = useVideo()
  const selected = usePlay((s) => s.selected)
  const music = usePlay((s) => s.music)
  const busy = usePlay((s) => s.recording !== 'off' || s.exporting !== null)
  const input = useRef<HTMLInputElement>(null)
  const index = v.clips.findIndex((c) => c.id === selected)
  const [w, h] = outputSize(v.aspect, v.quality)
  const { duration } = compile(v.clips)

  return (
    <aside className="panel right">
      {index >= 0 && <ShotSettings clip={v.clips[index]} index={index} count={v.clips.length} />}
      <Section title="Video format">
        <div className="field">
          <span className="field-label">Shape</span>
          <Segmented<Aspect> fill value={v.aspect} onChange={(aspect) => v.set({ aspect })} options={(Object.keys(ASPECTS) as Aspect[]).map((a) => ({ value: a, label: a }))} />
          <span className="muted small">{ASPECTS[v.aspect].use}</span>
        </div>
        <div className="field">
          <span className="field-label">Quality</span>
          <Segmented
            fill
            value={String(v.quality)}
            onChange={(q) => v.set({ quality: Number(q) as typeof v.quality })}
            options={[
              { value: '720', label: '720p' },
              { value: '1080', label: '1080p' },
              { value: '2160', label: '4K' },
            ]}
          />
        </div>
        <div className="field">
          <span className="field-label">Smoothness</span>
          <Segmented
            fill
            value={String(v.fps)}
            onChange={(f) => v.set({ fps: Number(f) as typeof v.fps })}
            options={[
              { value: '30', label: '30 fps' },
              { value: '60', label: '60 fps' },
            ]}
          />
        </div>
        <div className="field">
          <span className="field-label">File type</span>
          <Segmented<Format>
            fill
            value={v.format}
            onChange={(format) => v.set({ format })}
            options={[
              { value: 'mp4', label: 'MP4', title: 'Plays everywhere' },
              { value: 'webm', label: 'WebM', title: 'For websites' },
            ]}
          />
        </div>
      </Section>

      <Section title="Music">
        {music ? (
          <>
            <div className="file-row">
              <span title={music.name}>{music.name}</span>
              <button className="link" onClick={() => (pause(), usePlay.setState({ music: null }))}>
                Remove
              </button>
            </div>
            <label className="slider-field">
              <span className="field-label">Volume</span>
              <output>{Math.round(v.volume * 100)}%</output>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={v.volume}
                onChange={(e) => {
                  const volume = Number(e.target.value)
                  v.set({ volume })
                  setMusicVolume(volume)
                }}
              />
            </label>
            <p className="muted small">Cut to the length of the video, with a fade-out at the end.</p>
          </>
        ) : (
          <>
            <button className="btn wide" onClick={() => input.current?.click()}>
              Add music
            </button>
            <p className="muted small" style={{ marginTop: 8 }}>
              Optional. Use music you have the rights to if you’ll post the video.
            </p>
          </>
        )}
        <input
          ref={input}
          type="file"
          accept="audio/*,.mp3,.m4a,.wav,.ogg,.flac"
          hidden
          onChange={(e) => {
            pickMusic(e.target.files?.[0])
            e.target.value = ''
          }}
        />
      </Section>

      <Section title="Finish">
        <button className="btn primary wide" disabled={duration <= 0 || busy} onClick={() => exportVideo(baseName)}>
          Make the video
        </button>
        <p className="muted small" style={{ marginTop: 8 }}>
          {duration > 0 ? `${secs(duration)} · ${w} × ${h} pixels` : 'Add at least one move first.'}
        </p>
      </Section>
    </aside>
  )
}

/** Bottom strip: play button, scrubber and one card per shot. */
export function Timeline() {
  const clips = useVideo((s) => s.clips)
  const { time, playing, selected, recording, thumbs, undo: history } = usePlay()
  const { duration, marks } = compile(clips)
  const busy = recording !== 'off'
  const strip = useRef<HTMLDivElement>(null)
  // The clip the playhead is in (its travel counts as part of it).
  const current = clips.length ? Math.max(0, marks.findLastIndex((m, i) => time >= m.start && (i === 0 || time > m.start))) : -1

  useEffect(() => {
    if (playing) strip.current?.children[current]?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [current, playing])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      const typing = el.matches?.('input:not([type=range]), select, textarea')
      const p = usePlay.getState()
      if (typing || p.exporting || p.result) return
      if (e.code === 'Space') {
        e.preventDefault()
        if (p.recording !== 'off') stopRecording()
        else if (p.playing) pause()
        else play()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && p.selected) removeClip(p.selected)
      else if (e.key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey)) undo()
    }
    // Space would otherwise also press whichever button was clicked last.
    const onKeyUp = (e: KeyboardEvent) => e.code === 'Space' && (e.target as HTMLElement).tagName === 'BUTTON' && e.preventDefault()
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [])

  return (
    <section className="timeline" aria-label="Timeline">
      <div className="transport">
        <button className="play" disabled={duration <= 0 || busy} onClick={() => (playing ? pause() : play())} aria-label={playing ? 'Pause' : 'Play'} title="Space">
          <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden>
            {playing ? <path d="M3.5 2h3v12h-3zM9.5 2h3v12h-3z" /> : <path d="M4.5 2 L13.5 8 L4.5 14 Z" />}
          </svg>
        </button>
        <span className="clock">
          {clock(time)} <span className="muted">/ {clock(duration)}</span>
        </span>
        <div className="scrub">
          <input type="range" aria-label="Position" min={0} max={Math.max(0.01, duration)} step={0.01} value={time} disabled={duration <= 0 || busy} onChange={(e) => seek(Number(e.target.value))} />
        </div>
        <button className="btn small" disabled={!history.length || busy} onClick={undo}>
          Undo
        </button>
        <button className="btn small" disabled={!clips.length || busy} onClick={clearAll}>
          Clear
        </button>
      </div>
      {clips.length ? (
        <div className="shots" ref={strip}>
          {clips.map((c, i) => {
            const { start, end } = marks[i]
            const inside = i === current && end > start ? Math.min(1, (time - start) / (end - start)) : 0
            const move = i > 0 ? (c.travel > 0 ? `moves\u00a0${secs(c.travel)}` : 'cuts here') : 'start'
            const stay = c.kind === 'take' ? `plays\u00a0${secs(c.length)}` : c.hold > 0 ? `stays\u00a0${secs(c.hold)}` : ''
            return (
              <button key={c.id} className={`shot ${c.id === selected ? 'selected' : ''}`} disabled={busy} onClick={() => selectClip(c.id)}>
                <span className="thumb" style={thumbs[c.id] ? { backgroundImage: `url(${thumbs[c.id]})` } : undefined}>
                  {inside > 0 && <span className="bar" style={{ width: `${inside * 100}%` }} />}
                </span>
                <span className="cap">
                  <b>{c.name}</b>
                  {[move, stay].filter(Boolean).join(' · ')}
                </span>
              </button>
            )
          })}
        </div>
      ) : (
        <div className="shots empty">Your video is empty. Pick a ready-made move on the left, or record your own.</div>
      )}
    </section>
  )
}

/** Drawn over the 3D view while recording. */
export function RecordingOverlay() {
  const recording = usePlay((s) => s.recording)
  const recordClock = usePlay((s) => s.recordClock)
  if (recording === 'countdown')
    return (
      <div className="countdown">
        <b>{recordClock}</b>
        Get ready to drag the product
      </div>
    )
  if (recording === 'on')
    return (
      <div className="recording-badge">
        <span className="record-dot" />
        Recording {clock(recordClock)}
        <button className="btn small" style={{ color: 'var(--ink)' }} onClick={stopRecording}>
          Stop
        </button>
      </div>
    )
  return null
}

/** Progress while the video is being made, then a preview of the finished file. */
export function ExportDialog() {
  const exporting = usePlay((s) => s.exporting)
  const result = usePlay((s) => s.result)
  const aspect = useVideo((s) => s.aspect)
  const notify = useStore((s) => s.notify)
  const [started, setStarted] = useState(0)
  useEffect(() => {
    if (exporting) setStarted((t) => t || Date.now())
    else setStarted(0)
  }, [exporting])

  if (exporting) {
    const elapsed = started ? (Date.now() - started) / 1000 : 0
    const left = exporting.progress > 0.05 && elapsed > 2 ? (elapsed / exporting.progress) * (1 - exporting.progress) : null
    return (
      <div className="modal-back">
        <div className="modal" role="dialog" aria-label="Making your video">
          <h2>Making your video</h2>
          <div className="progress">
            <i style={{ width: `${exporting.progress * 100}%` }} />
          </div>
          <p className="muted small">
            {exporting.note}
            {left !== null && ` · about ${left < 60 ? `${Math.max(1, Math.round(left))} seconds` : `${Math.ceil(left / 60)} minutes`} left`}
          </p>
          <div className="row">
            <button className="btn" onClick={cancelExport}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    )
  }
  if (!result) return null

  const close = () => {
    URL.revokeObjectURL(result.url)
    usePlay.setState({ result: null })
  }
  const save = async () => {
    try {
      const path = await saveFile(result.name, result.blob)
      if (!path) return // she pressed Cancel; keep the video so it can still be saved
      close()
      notify(`Saved ${path.split(/[\\/]/).pop()}`, 'ok', /[\\/]/.test(path) ? path : undefined)
    } catch (err) {
      notify(`Could not save: ${(err as Error).message}`, 'error')
    }
  }
  return (
    <div className="modal-back">
      <div className="modal" role="dialog" aria-label="Your video is ready">
        <h2>Your video is ready</h2>
        <span className="muted small">{(result.blob.size / 1048576).toFixed(1)} MB</span>
        <video src={result.url} controls autoPlay loop style={{ aspectRatio: ASPECTS[aspect].ratio }} />
        <div className="row">
          <button className="btn" onClick={close}>
            Close without saving
          </button>
          <button className="btn primary" onClick={save}>
            Save video
          </button>
        </div>
      </div>
    </div>
  )
}
