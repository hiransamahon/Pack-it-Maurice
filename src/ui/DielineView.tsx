import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { boardSize, onBoard, rotate } from '../artwork/placement'
import type { DielineGeometry } from '../dieline/geometry'
import type { Grain } from '../dieline/grain'
import type { Pt } from '../dieline/types'
import { buildSvg, LINE } from '../export/svg'
import { useStore, type LayerKey } from '../store'
import { colourAt } from '../surface/compose'
import { stickerSlot, type Sticker } from '../surface/types'
import { BOARD } from '../three/textures'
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
function DielineView({ geom, bare, grain }: { geom: DielineGeometry; bare: Pt[][]; grain: Grain | null }) {
  const hidden = useStore((s) => s.hiddenLayers)
  const toggle = useStore((s) => s.toggleLayer)
  const artwork = useStore((s) => s.artwork)
  const placement = useStore((s) => s.placement)
  const stickers = useStore((s) => s.stickers)
  const pictures = useStore((s) => s.pictures)
  const sticker = useStore((s) => s.stickers.find((q) => q.id === s.held))
  const picking = useStore((s) => s.picking) !== null && artwork !== null
  const setEffect = useStore((s) => s.setEffect)
  const unlocked = useStore((s) => s.unlocked) && artwork !== null && !sticker
  const holding = unlocked || !!sticker
  const marks = useStore((s) => s.marks)
  const showArt = useStore((s) => s.showArtworkOn2D)
  const set = useStore((s) => s.set)
  const [view, setView] = useState({ x: 0, y: 0, k: 1 })
  const [box, setBox] = useState({ w: 0, h: 0 })
  const fingers = useRef(new Map<number, Pt>())
  const canvas = useRef<HTMLDivElement>(null)

  // Only worth showing where there is ink to keep away.
  const board = useStore((s) => (s.look === 'kraft' ? BOARD.kraft : BOARD.white).outside)
  const inked = artwork !== null && showArt
  const svg = useMemo(() => buildSvg(geom, { forExport: false, hidden, marks, grain, bare: inked ? { areas: bare, board } : undefined }), [geom, hidden, marks, bare, board, inked, grain])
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

  const art = onBoard(placement, doc)
  const p = sticker?.placement ?? art

  // Handles that are out of sight can't be used, so step back far enough to see the whole picture.
  const adjusting = useStore((s) => s.adjusting)
  // A sticker is small next to the whole sheet, so come closer while it is being placed.
  const stickerId = sticker?.id
  useEffect(() => {
    if (!stickerId || !box.w) return
    const { w, h, x, y } = p
    const base = Math.min((box.w - 2 * PADDING) / W, (box.h - 2 * PADDING) / H)
    const k = Math.min(6, Math.max(1, (Math.min(box.w, box.h) * 0.42) / Math.max(w, h) / base))
    setView({ k, x: -x * k * base, y: -y * k * base })
    return () => setView({ x: 0, y: 0, k: 1 })
  }, [stickerId, box.w, box.h]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!box.w || sticker) return
    if (!holding) return setView((v) => (v.k < 1 ? { x: 0, y: 0, k: 1 } : v))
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
  }, [holding, adjusting, p.x, p.y, p.w, p.h, p.angle, box.w, box.h, W, H])

  const [mx, my] = [(doc.minX + doc.maxX) / 2, (doc.minY + doc.maxY) / 2]
  const [cx, cy] = [mx + art.x, my + art.y]
  const picture = artwork && (
    <image href={artwork.url} x={cx - art.w / 2} y={cy - art.h / 2} width={art.w} height={art.h} preserveAspectRatio="none" transform={`rotate(${art.angle} ${cx} ${cy})`} />
  )

  /** While a colour is being picked, a tap on the artwork chooses it. */
  const pick = (e: { clientX: number; clientY: number }) => {
    const s = useStore.getState()
    const found = artwork && colourAt(artwork, placement, doc, toSheet(e.clientX, e.clientY))
    if (found && s.picking) setEffect(s.picking, { colour: found })
    if (found) set({ picking: null })
  }

  return (
    <div className="dieline-view">
      <div
        ref={canvas}
        className={`dieline-canvas ${picking ? 'picking' : ''}`}
        onClick={picking ? pick : undefined}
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
          {stickers.length > 0 && (
            <svg viewBox={frame}>
              {stickers.map((q) => {
                const file = pictures[stickerSlot(q.id)]
                return file && <Stuck key={q.id} sticker={q} url={file.url} at={[mx + q.placement.x, my + q.placement.y]} />
              })}
            </svg>
          )}
          <div className="lines" dangerouslySetInnerHTML={{ __html: svg }} />
        </div>
        {holding && box.w > 0 && <ArtworkHandles key={sticker?.id ?? 'artwork'} held={sticker?.id ?? 'artwork'} geom={geom} toScreen={toScreen} toSheet={toSheet} scale={scale} />}
      </div>
      {picking ? (
        <button className="btn small unlock" onClick={() => set({ picking: null })}>
          Cancel
        </button>
      ) : sticker ? (
        <button className="btn small unlock primary" onClick={() => set({ held: null })}>
          Done with sticker
        </button>
      ) : (
        artwork && (
          <button className={`btn small unlock ${unlocked ? 'primary' : ''}`} onClick={() => set({ unlocked: !unlocked, showArtworkOn2D: true })}>
            <LockIcon open={unlocked} />
            {unlocked ? 'Lock artwork' : 'Unlock artwork'}
          </button>
        )
      )}
      <div className="chips">
        {(grain ? [...CHIPS, { key: 'grain' as LayerKey, label: grain.word, color: LINE.grain.color }] : CHIPS).map((c) => (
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
        <span className="hint">{picking ? 'Tap a colour in the artwork' : holding ? 'Drag the picture to move it · drag the handles to resize or turn it' : 'Scroll to zoom · drag to move · double-click to reset'}</span>
      </div>
    </div>
  )
}

/** A sticker as it lies on the flat sheet. */
function Stuck({ sticker: q, url, at: [x, y] }: { sticker: Sticker; url: string; at: Pt }) {
  const { w, h, angle } = q.placement
  const back = { paper: '#ffffff', gloss: '#ffffff', clear: 'none', kraft: '#c39a6b', gold: '#f0cf85', silver: '#e3e8ec' }[q.material]
  const round = q.shape === 'round'
  const edge = Math.min(w, h) * 0.05
  const clip = `cut-${q.id}`
  return (
    <g transform={`translate(${x} ${y}) rotate(${angle})`}>
      {q.shape !== 'picture' && (
        <>
          <clipPath id={clip}>{round ? <ellipse rx={w / 2} ry={h / 2} /> : <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={edge} />}</clipPath>
          {round ? <ellipse rx={w / 2} ry={h / 2} fill={back} /> : <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={edge} fill={back} />}
        </>
      )}
      <image href={url} x={-w / 2} y={-h / 2} width={w} height={h} preserveAspectRatio="none" clipPath={q.shape === 'picture' ? undefined : `url(#${clip})`} />
    </g>
  )
}

export default memo(DielineView)
