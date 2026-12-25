import { useEffect, useRef, useState } from 'react'
import { TEMPLATES } from '../dieline/templates'
import { InstallButton } from '../install'
import { useStore } from '../store'
import { NewScene } from '../scene/SceneEditor'
import { Logo, ShapeIcon } from '../ui/icons'
import { useBlobUrl } from '../ui/useBlobUrl'
import type { Project } from './db'
import { duplicateProject, openProject, removeProject, renameProject, startProject, useProjects } from './store'

/** "5 minutes ago", "yesterday", "12 March". */
function when(time: number): string {
  const s = (Date.now() - time) / 1000
  const ago = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
  if (s < 60) return 'just now'
  if (s < 3600) return ago.format(-Math.floor(s / 60), 'minute')
  const day = (t: number) => new Date(t).setHours(0, 0, 0, 0)
  const days = Math.round((day(Date.now()) - day(time)) / 86400000)
  if (days === 0) return ago.format(-Math.floor(s / 3600), 'hour')
  if (days < 7) return ago.format(-days, 'day')
  const d = new Date(time)
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
}

/** Everything she has made, and ways to start something new. */
export function Home() {
  const { list, canSave } = useProjects()
  const setIdea = useStore((s) => s.setIdea)
  return (
    <div className="home">
      <header className="topbar">
        <div className="brand">
          <Logo />
          <span className="name">
            Pack it <em>Maurice</em>
          </span>
        </div>
        <div className="topbar-right">
          <InstallButton />
        </div>
      </header>
      <main>
        <section>
          <h2>Start something new</h2>
          <div className={`starts ${list.filter((p) => !p.members).length > 1 ? 'with-scene' : ''}`}>
            {TEMPLATES.map((t) => (
              <button key={t.id} className="shape" onClick={() => startProject(t.id)} title={t.description}>
                <ShapeIcon id={t.id} />
                <span>{t.name}</span>
              </button>
            ))}
            <NewScene />
            <button className="shape describe-start" onClick={() => setIdea({ mode: 'new' })}>
              <strong>Describe or sketch your own</strong>
              <span>Boxes, bags, bottles, pouches and more, or pick a ready-made design</span>
            </button>
          </div>
        </section>
        <section>
          <h2>Your packaging</h2>
          {!canSave && (
            <p className="reading warn">This browser window can't store your work, so it will be gone when you close it. Open the app in a normal window instead of a private one.</p>
          )}
          {list.length === 0 ? (
            canSave && <p className="none">Nothing here yet. Everything you make is saved here by itself, with its artwork and video.</p>
          ) : (
            <div className="cards">
              {list.map((p) => (
                <Card key={p.id} project={p} />
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  )
}

function Card({ project: p }: { project: Project }) {
  const opening = useProjects((s) => s.opening)
  const notify = useStore((s) => s.notify)
  const thumb = useBlobUrl(p.thumb)
  const [menu, setMenu] = useState<'closed' | 'open' | 'delete'>('closed')
  const [renaming, setRenaming] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const usedIn = useProjects((s) => s.list.find((q) => q.members?.some((m) => m.project === p.id))?.name)

  useEffect(() => {
    if (menu === 'closed') return
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setMenu('closed')
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setMenu('closed')
    window.addEventListener('pointerdown', away)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerdown', away)
      window.removeEventListener('keydown', key)
    }
  }, [menu])

  const attempt = (work: Promise<unknown>) => {
    setMenu('closed')
    work.catch(() => notify('That did not work. The device may be out of space.', 'error'))
  }

  return (
    <div className={`card ${opening === p.id ? 'opening' : ''}`}>
      <button className="open" onClick={() => openProject(p.id)} disabled={opening !== null} aria-label={`Open ${p.name}`}>
        {thumb ? <img src={thumb} alt="" /> : <ShapeIcon id={p.icon} />}
        {opening === p.id && <span className="badge">Opening…</span>}
      </button>
      <div className="about">
        {renaming ? (
          <input
            autoFocus
            className="name-input"
            defaultValue={p.name}
            maxLength={60}
            aria-label="Name"
            onFocus={(e) => e.target.select()}
            onBlur={(e) => {
              renameProject(p.id, e.target.value)
              setRenaming(false)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') e.currentTarget.value = p.name
              if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
            }}
          />
        ) : (
          <b title={p.name}>{p.name}</b>
        )}
        <span>
          {p.name.startsWith(p.shape) ? '' : `${p.shape} · `}
          {when(p.updated)}
        </span>
      </div>
      <div className="more" ref={box}>
        <button className="dots" onClick={() => setMenu(menu === 'closed' ? 'open' : 'closed')} aria-label={`More for ${p.name}`} aria-expanded={menu !== 'closed'}>
          <i />
          <i />
          <i />
        </button>
        {menu !== 'closed' && (
          <div className="menu" role="menu">
            <button role="menuitem" onClick={() => (setMenu('closed'), setRenaming(true))}>
              Rename
            </button>
            <button role="menuitem" onClick={() => attempt(duplicateProject(p.id))}>
              Make a copy
            </button>
            {menu === 'open' ? (
              <button role="menuitem" className="danger" onClick={() => setMenu('delete')}>
                Delete
              </button>
            ) : (
              <button role="menuitem" className="danger sure" onClick={() => attempt(removeProject(p.id))}>
                {usedIn ? `Also in "${usedIn.slice(0, 22)}". Delete?` : 'Delete for good?'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

const STATUS = { new: '', saving: 'Saving…', saved: 'Saved', failed: 'Not saved' }

/** The packaging's name in the editor's top bar, and whether it is saved. */
export function ProjectName() {
  const current = useProjects((s) => s.current)
  const status = useProjects((s) => (s.canSave ? s.status : 'failed'))
  const [text, setText] = useState(current?.name ?? '')
  useEffect(() => setText(current?.name ?? ''), [current?.name])
  if (!current) return null
  return (
    <div className="project-name">
      <input
        value={text}
        maxLength={60}
        aria-label="Name of this packaging"
        title="Rename"
        onChange={(e) => setText(e.target.value)}
        onBlur={() => (text.trim() ? renameProject(current.id, text) : setText(current.name))}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
      <span className={`status ${status}`}>{STATUS[status]}</span>
    </div>
  )
}
