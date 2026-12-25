import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { boardSize, onBoard, rotate } from '../artwork/placement'
import type { DielineGeometry } from '../dieline/geometry'
import type { Pt } from '../dieline/types'
import { buildSvg, LINE } from '../export/svg'
import { useStore, type LayerKey } from '../store'
import { ArtworkHandles } from './ArtworkHandles'
import { LockIcon } from './icons'

const CHIPS: { key: LayerKey; label: string; color: string }[] = [
  { key: 'cut', label: 'Cut', color: LINE.cut.color },
  { key: 'fold', label: 'Fold', color: LINE.fold.color },
  { key: 'bleed', label: 'Bleed', color: LINE.bleed.color },
  { key: 'safe', label: 'Safe zone', color: LINE.safe.color },
  { key: 'glue', label: 'Glue', color: LINE.glue.color },
  { key: 'guides', label: 'Guides', color: LINE.guide.color },
  { key: 'labels', label: 'Names', color: LINE.text.color },
]
const PADDING = 24 // the same as .dieline-sheet in styles.css

/** Flat dieline with pan (drag) and zoom (scroll, or two fingers). */
function DielineView({ geom }: { geom: DielineGeometry }) {
  const hidden = useStore((s) => s.hiddenLayers)
  const toggle = useStore((s) => s.toggleLayer)
  const artwork = useStore((s) => s.artwork)
  const placement = useStore((s) => s.placement)
  const unlocked = useStore((s) => s.unlocked) && artwork !== null
  const marks = useStore((s) => s.marks)
  const showArt = useStore((s) => s.showArtworkOn2D)
  const set = useStore((s) => s.set)
  const [view, setView] = useState({ x: 0, y: 0, k: 1 })
  const [box, setBox] = useState({ w: 0, h: 0 })
  const fingers = useRef(new Map<number, Pt>())
  const canvas = useRef<HTMLDivElement>(null)

  const svg = useMemo(() => buildSvg(geom, { forExport: false, hidden, marks }), [geom, hidden, marks])
  const { doc } = geom
  const { w: W, h: H } = boardSize(doc)
  const frame = `${doc.minX} ${doc.minY} ${W} ${H}`

  // Reset zoom when the shape changes.
  useEffect(() => setView({ x: 0, y: 0, k: 1 }), [geom.dieline.panels.length, geom.dieline.mode])

  useLayoutEffect(() => {
    const el = canvas.current!
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  const zoomAt = useCallback((clientX: number, clientY: number, by: number, moveX = 0, moveY = 0) => {
    const rect = canvas.current!.getBoundingClientRect()
    const mx = clientX - rect.left - rect.width / 2
    const my = clientY - rect.top - rect.height / 2
    setView((v) => {
      const k = Math.min(20, Math.max(0.05, v.k * by))
      const f = k / v.k
      return { k, x: mx - (mx - v.x) * f + moveX, y: my - (my - v.y) * f + moveY }
    })
  }, [])

  useEffect(() => {
    const el = canvas.current!
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAt])

  /** Screen pixels per mm. */
  const scale = view.k * Math.max(0.001, Math.min((box.w - 2 * PADDING) / W, (box.h - 2 * PADDING) / H))
  // Both work with mm measured from the middle of the artboard, like placements do.
  const toScreen = ([x, y]: Pt): Pt => [box.w / 2 + view.x + x * scale, box.h / 2 + view.y + y * scale]
  const toSheet = (clientX: number, clientY: number): Pt => {
    const rect = canvas.current!.getBoundingClientRect()
    return [(clientX - rect.left - box.w / 2 - view.x) / scale, (clientY - rect.top - box.h / 2 - view.y) / scale]
  }

  const p = onBoard(placement, doc)

  // Handles that are out of sight can't be used, so step back far enough to see the whole picture.
  const adjusting = useStore((s) => s.adjusting)
  useEffect(() => {
    if (!box.w) return
    if (!unlocked) return setView((v) => (v.k < 1 ? { x: 0, y: 0, k: 1 } : v))
    if (adjusting) return
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => rotate([(sx * p.w) / 2, (sy * p.h) / 2], p.angle))
    const reachX = Math.max(W / 2, ...corners.map(([x]) => Math.abs(p.x + x)))
    const reachY = Math.max(H / 2, ...corners.map(([, y]) => Math.abs(p.y + y)))
    const base = Math.min((box.w - 2 * PADDING) / W, (box.h - 2 * PADDING) / H)
    setView((v) => {
      const now = v.k * base
      const seen = Math.abs(v.x) + reachX * now < box.w / 2 - 12 && Math.abs(v.y) + reachY * now < box.h / 2 - 48
      // 54 px leaves room for the turning handle.
      const k = Math.max(0.05, Math.min(1, Math.min((box.w / 2 - 26) / reachX, (box.h / 2 - 54) / reachY) / base))
      // Come back in as well, once a much closer view would do.
      return seen && k < v.k * 1.4 ? v : { x: 0, y: 0, k }
    })
  }, [unlocked, adjusting, p.x, p.y, p.w, p.h, p.angle, box.w, box.h, W, H])

  const [cx, cy] = [(doc.minX + doc.maxX) / 2 + p.x, (doc.minY + doc.maxY) / 2 + p.y]
  const picture = artwork && (
    <image href={artwork.url} x={cx - p.w / 2} y={cy - p.h / 2} width={p.w} height={p.h} preserveAspectRatio="none" transform={`rotate(${p.angle} ${cx} ${cy})`} />
  )

  return (
    <div className="dieline-view">
      <div
        ref={canvas}
        className="dieline-canvas"
        onPointerDown={(e) => {
          fingers.current.set(e.pointerId, [e.clientX, e.clientY])
          ;(e.target as Element).setPointerCapture?.(e.pointerId)
        }}
        onPointerMove={(e) => {
          const before = fingers.current.get(e.pointerId)
          if (!before) return
          const others = [...fingers.current].filter(([id]) => id !== e.pointerId).map(([, q]) => q)
          fingers.current.set(e.pointerId, [e.clientX, e.clientY])
          if (!others.length) return setView((v) => ({ ...v, x: v.x + e.clientX - before[0], y: v.y + e.clientY - before[1] }))
          const o = others[0]
          const gap = (q: Pt) => Math.max(20, Math.hypot(q[0] - o[0], q[1] - o[1]))
          zoomAt((o[0] + before[0]) / 2, (o[1] + before[1]) / 2, gap([e.clientX, e.clientY]) / gap(before), (e.clientX - before[0]) / 2, (e.clientY - before[1]) / 2)
        }}
        onPointerUp={(e) => fingers.current.delete(e.pointerId)}
        onPointerCancel={(e) => fingers.current.delete(e.pointerId)}
        onDoubleClick={() => setView({ x: 0, y: 0, k: 1 })}
      >
        <div className="dieline-sheet" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
          {picture && (showArt || unlocked) && (
            <svg viewBox={frame}>
              {/* While it is unlocked, the parts that fall outside the artboard show faintly. */}
              {unlocked && <g opacity={0.3}>{picture}</g>}
              <svg x={doc.minX} y={doc.minY} width={W} height={H} viewBox={frame} style={{ overflow: 'hidden' }}>
                {picture}
              </svg>
            </svg>
          )}
          <div className="lines" dangerouslySetInnerHTML={{ __html: svg }} />
        </div>
        {unlocked && box.w > 0 && <ArtworkHandles geom={geom} toScreen={toScreen} toSheet={toSheet} scale={scale} />}
      </div>
      {artwork && (
        <button className={`btn small unlock ${unlocked ? 'primary' : ''}`} onClick={() => set({ unlocked: !unlocked, showArtworkOn2D: true })}>
          <LockIcon open={unlocked} />
          {unlocked ? 'Lock artwork' : 'Unlock artwork'}
        </button>
      )}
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
        <span className="hint">{unlocked ? 'Drag the picture to move it · drag the handles to resize or turn it' : 'Scroll to zoom · drag to move · double-click to reset'}</span>
      </div>
    </div>
  )
}

export default memo(DielineView)
