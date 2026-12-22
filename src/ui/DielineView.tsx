import { useEffect, useMemo, useRef, useState } from 'react'
import type { DielineGeometry } from '../dieline/geometry'
import { buildSvg, LINE } from '../export/svg'
import { useStore, type LayerKey } from '../store'

const CHIPS: { key: LayerKey; label: string; color: string }[] = [
  { key: 'cut', label: 'Cut', color: LINE.cut.color },
  { key: 'fold', label: 'Fold', color: LINE.fold.color },
  { key: 'bleed', label: 'Bleed', color: LINE.bleed.color },
  { key: 'safe', label: 'Safe zone', color: LINE.safe.color },
  { key: 'glue', label: 'Glue', color: LINE.glue.color },
  { key: 'guides', label: 'Guides', color: LINE.guide.color },
  { key: 'labels', label: 'Names', color: LINE.text.color },
]

/** Flat dieline with pan (drag) and zoom (scroll). */
export default function DielineView({ geom }: { geom: DielineGeometry }) {
  const hidden = useStore((s) => s.hiddenLayers)
  const toggle = useStore((s) => s.toggleLayer)
  const artwork = useStore((s) => s.artwork)
  const showArt = useStore((s) => s.showArtworkOn2D)
  const set = useStore((s) => s.set)
  const [view, setView] = useState({ x: 0, y: 0, k: 1 })
  const drag = useRef<{ x: number; y: number } | null>(null)
  const box = useRef<HTMLDivElement>(null)

  const svg = useMemo(
    () => buildSvg(geom, { forExport: false, hidden, artworkUrl: showArt ? artwork?.url : undefined }),
    [geom, hidden, artwork, showArt],
  )

  // Reset zoom when the shape changes.
  useEffect(() => setView({ x: 0, y: 0, k: 1 }), [geom.dieline.panels.length, geom.dieline.mode])

  useEffect(() => {
    const el = box.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      const mx = e.clientX - rect.left - rect.width / 2
      const my = e.clientY - rect.top - rect.height / 2
      setView((v) => {
        const k = Math.min(20, Math.max(0.3, v.k * Math.exp(-e.deltaY * 0.0015)))
        const f = k / v.k
        return { k, x: mx - (mx - v.x) * f, y: my - (my - v.y) * f }
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  return (
    <div className="dieline-view">
      <div
        ref={box}
        className="dieline-canvas"
        onPointerDown={(e) => {
          drag.current = { x: e.clientX - view.x, y: e.clientY - view.y }
          ;(e.target as Element).setPointerCapture?.(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (drag.current) setView((v) => ({ ...v, x: e.clientX - drag.current!.x, y: e.clientY - drag.current!.y }))
        }}
        onPointerUp={() => (drag.current = null)}
        onDoubleClick={() => setView({ x: 0, y: 0, k: 1 })}
      >
        <div
          className="dieline-sheet"
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </div>
      <div className="chips">
        {CHIPS.map((c) => (
          <button
            key={c.key}
            className={`chip ${hidden[c.key] ? 'off' : ''}`}
            onClick={() => toggle(c.key)}
            title={hidden[c.key] ? 'Show' : 'Hide'}
          >
            <span className="dot" style={{ background: c.color }} />
            {c.label}
          </button>
        ))}
        {artwork && (
          <button className={`chip ${showArt ? '' : 'off'}`} onClick={() => set({ showArtworkOn2D: !showArt })}>
            <span className="dot art" />
            Artwork
          </button>
        )}
        <span className="hint">Scroll to zoom · drag to move · double-click to reset</span>
      </div>
    </div>
  )
}
