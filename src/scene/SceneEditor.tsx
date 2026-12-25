import { Suspense, useEffect, useRef, useState, type CSSProperties } from 'react'
import { safeName, saveFile } from '../export/save'
import { addToScene, startScene, useProjects } from '../projects/store'
import type { Project } from '../projects/db'
import { isDark, useStore } from '../store'
import { captureImage, viewerApi } from '../three/camera'
import Viewer from '../three/Viewer'
import { AngleField, LengthField, Section } from '../ui/fields'
import { ShapeIcon } from '../ui/icons'
import { LightAndBackground } from '../ui/LightAndBackground'
import { TopBar } from '../ui/TopBar'
import { useBlobUrl } from '../ui/useBlobUrl'
import { ViewerOverlay } from '../ui/ViewerOverlay'
import { ExportDialog, MovesPanel, RecordingOverlay, Timeline, VideoPanel } from '../video/Studio'
import { ASPECTS, useVideo } from '../video/store'
import { arrange, LAYOUTS, newKey, useCast, type Layout, type Member } from './cast'

/** Where several saved packagings are photographed and filmed together. */
export function SceneEditor() {
  const s = useStore()
  const { list, current } = useProjects()
  const { actors, loading } = useCast()
  const aspect = useVideo((v) => v.aspect)
  const [adding, setAdding] = useState(false)
  const members = s.scene ?? []
  const inStudio = s.view === 'video'
  const picked = members.find((m) => m.key === s.chosen)
  const base = safeName(current?.name ?? '') || 'scene'

  const put = (scene: Member[]) => s.set({ scene })
  const edit = (change: Partial<Member>) => picked && put(members.map((m) => (m.key === picked.key ? { ...m, ...change } : m)))
  const lay = (layout: Layout) => {
    put(arrange(members, layout, (m) => actors[m.project]?.size ?? { x: 80, y: 100, z: 50 }))
    setTimeout(() => viewerApi.resetView?.(), 60) // once everything has moved
  }

  const snapshot = async () => {
    try {
      const path = await saveFile(`${base}.png`, await captureImage(2))
      if (path) s.notify(`Saved ${path.split(/[\\/]/).pop()}`, 'ok', /[\\/]/.test(path) ? path : undefined)
    } catch (err) {
      s.notify(`Could not save: ${(err as Error).message}`, 'error')
    }
  }

  return (
    <div className={`app ${inStudio ? 'video' : ''}`}>
      <TopBar
        views={[
          { value: '3d', label: 'Scene' },
          { value: 'video', label: 'Video' },
        ]}
      />
      {inStudio ? (
        <MovesPanel foldable={false} />
      ) : (
        <aside className="panel left">
          <Section title="In this scene">
            <div className="members">
              {members.map((m) => (
                <MemberRow key={m.key} project={list.find((p) => p.id === m.project)} active={m.key === s.chosen} onClick={() => s.set({ chosen: m.key === s.chosen ? null : m.key })} />
              ))}
            </div>
            <button className="btn wide idea" onClick={() => setAdding(true)}>
              Add packaging
            </button>
          </Section>
          {picked && (
            <Section title={list.find((p) => p.id === picked.project)?.name ?? 'Chosen packaging'}>
              <AngleField label="Turn" value={picked.turn} onChange={(turn) => edit({ turn })} />
              <LengthField label="Height above the floor" units={s.units} valueMm={picked.y} minMm={0} maxMm={1000} onChange={(y) => edit({ y })} help="Raise it to stand it on top of another packaging." />
              <div className="row">
                <button className="btn wide" onClick={() => put([...members, { ...picked, key: newKey(), x: picked.x + (actors[picked.project]?.size.x ?? 60) + 15 }])}>
                  Add another
                </button>
                <button
                  className="btn wide"
                  onClick={() => {
                    put(members.filter((m) => m !== picked))
                    s.set({ chosen: null })
                  }}
                >
                  Take out
                </button>
              </div>
            </Section>
          )}
          <Section title="Arrange">
            <div className="quick">
              {LAYOUTS.map((l) => (
                <button key={l.id} className="btn small" onClick={() => lay(l.id)}>
                  {l.name}
                </button>
              ))}
            </div>
            <p className="muted small note">Everything is shown at its true size, so a small jar looks small next to a tall box.</p>
          </Section>
        </aside>
      )}

      <main className={`stage view-${inStudio ? 'video' : '3d'}`} style={{ '--ar': ASPECTS[aspect].ratio } as CSSProperties}>
        <div
          className={`pane viewer ${s.backdrop === 'transparent' ? 'backdrop-transparent' : ''} ${isDark(s.backdrop) ? 'dark' : ''}`}
          style={s.backdrop === 'transparent' ? undefined : { background: s.backdrop }}
          >
          <Suspense fallback={<div className="loading">Loading 3D…</div>}>
            <Viewer family />
          </Suspense>
          <ViewerOverlay foldable={false} hint={inStudio ? null : 'Drag a packaging to move it · drag the blue knob to turn it · drag the background to look around'} onSnapshot={snapshot} />
          {loading && <div className="setting-up">Setting up the scene…</div>}
          {!loading && !members.length && <div className="setting-up">Add a packaging to begin</div>}
          {inStudio && <RecordingOverlay />}
        </div>
      </main>

      {inStudio ? (
        <>
          <Timeline />
          <VideoPanel baseName={base} />
        </>
      ) : (
        <aside className="panel right">
          <Section title="Light and background">
            <LightAndBackground />
          </Section>
          <Section title="Share it">
            <button className="btn primary wide" onClick={snapshot}>
              Save image
            </button>
            <div className="row">
              <button className="btn wide" onClick={() => s.set({ view: 'video', chosen: null })}>
                Make a video
              </button>
            </div>
          </Section>
        </aside>
      )}
      <ExportDialog />
      {adding && (
        <PickDialog
          title="Add packaging"
          action="Add to scene"
          least={1}
          onClose={() => setAdding(false)}
          onPick={(ids) => {
            setAdding(false)
            void addToScene(ids)
          }}
        />
      )}
    </div>
  )
}

function MemberRow({ project, active, onClick }: { project?: Project; active: boolean; onClick: () => void }) {
  const thumb = useBlobUrl(project?.thumb ?? null)
  return (
    <button className={`member ${active ? 'active' : ''}`} onClick={onClick}>
      {thumb ? <img src={thumb} alt="" /> : <ShapeIcon id={project?.icon ?? 'box'} />}
      <span>{project?.name ?? 'Deleted packaging'}</span>
    </button>
  )
}

/** Choose saved packagings by ticking their pictures. */
export function PickDialog({ title, action, least, onPick, onClose }: { title: string; action: string; least: number; onPick: (ids: string[]) => void; onClose: () => void }) {
  const list = useProjects((s) => s.list).filter((p) => !p.members)
  const [ids, setIds] = useState<string[]>([])
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close.current()
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  return (
    <div className="modal-back" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal pick" role="dialog" aria-label={title}>
        <header>
          <h2>{title}</h2>
          <button className="close" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>
        <div className="picks">
          {list.map((p) => (
            <Pick key={p.id} project={p} on={ids.includes(p.id)} onClick={() => setIds((now) => (now.includes(p.id) ? now.filter((i) => i !== p.id) : [...now, p.id]))} />
          ))}
        </div>
        <div className="row">
          <span className="muted small">{ids.length ? `${ids.length} chosen` : least > 1 ? 'Choose two or more' : 'Choose one or more'}</span>
          <button className="btn primary" disabled={ids.length < least} onClick={() => onPick(ids)}>
            {action}
          </button>
        </div>
      </div>
    </div>
  )
}

function Pick({ project: p, on, onClick }: { project: Project; on: boolean; onClick: () => void }) {
  const thumb = useBlobUrl(p.thumb)
  return (
    <button className={`pick-one ${on ? 'on' : ''}`} onClick={onClick} aria-pressed={on}>
      {thumb ? <img src={thumb} alt="" /> : <ShapeIcon id={p.icon} />}
      <b>{p.name}</b>
      <i>{on && '✓'}</i>
    </button>
  )
}

/** The tile on the home screen that starts a new scene. */
export function NewScene() {
  const enough = useProjects((s) => s.list.filter((p) => !p.members).length > 1)
  const [open, setOpen] = useState(false)
  if (!enough) return null
  return (
    <>
      <button className="shape scene-start" onClick={() => setOpen(true)}>
        <ShapeIcon id="scene" />
        <span>Product family scene</span>
      </button>
      {open && (
        <PickDialog
          title="Which packagings belong together?"
          action="Create scene"
          least={2}
          onClose={() => setOpen(false)}
          onPick={(ids) => {
            setOpen(false)
            void startScene(ids)
          }}
        />
      )}
    </>
  )
}
