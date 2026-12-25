import { useEffect, useRef, type PointerEvent as Press } from 'react'
import { onBoard, rotate, tidyAngle, type Placement } from '../artwork/placement'
import type { DielineGeometry } from '../dieline/geometry'
import type { Pt } from '../dieline/types'
import { useStore } from '../store'

/** What the handles hold: the artwork, or the sticker with this id. */
export type Held = 'artwork' | string

const placed = (held: Held, doc: DielineGeometry['doc']): Placement => {
  const s = useStore.getState()
  return held === 'artwork' ? onBoard(s.placement, doc) : (s.stickers.find((q) => q.id === held)?.placement ?? onBoard(null, doc))
}
const put = (held: Held, placement: Placement) => {
  const s = useStore.getState()
  if (held === 'artwork') s.set({ placement })
  else s.setSticker(held, { placement })
}

/** Placements to go back to, newest last. */
const history: Placement[] = []
const same = (a: Placement, b: Placement) => (['x', 'y', 'w', 'h', 'angle'] as const).every((k) => Math.abs(a[k] - b[k]) < 0.01)

/** Changes the placement and remembers the old one for Undo. */
export function place(held: Held, next: Placement, doc: DielineGeometry['doc']) {
  remember(placed(held, doc))
  put(held, next)
}
function remember(p: Placement) {
  if (history.length && same(history[history.length - 1], p)) return
  history.push(p)
  if (history.length > 60) history.shift()
}
export function undoPlacement(held: Held) {
  const last = history.pop()
  if (last) put(held, last)
}
export const canUndo = () => history.length > 0

const MIN = 5 // mm
const HANDLES: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [1, 0], [0, 1], [-1, 0]]
type Grip = { kind: 'move' } | { kind: 'turn' } | { kind: 'size'; sx: number; sy: number }

/** Frame with handles round the artwork or a sticker. Works with a mouse, a pen or fingers. */
export function ArtworkHandles({ held, geom, toScreen, toSheet, scale }: { held: Held; geom: DielineGeometry; toScreen: (p: Pt) => Pt; toSheet: (clientX: number, clientY: number) => Pt; scale: number }) {
  const placement = useStore((s) => (held === 'artwork' ? s.placement : (s.stickers.find((q) => q.id === held)?.placement ?? null)))
  const adjusting = useStore((s) => s.adjusting)
  const set = useStore((s) => s.set)
  const p = onBoard(placement, geom.doc)
  const grip = useRef<{ grip: Grip; from: Placement; at: Pt } | null>(null)
  const fingers = useRef(new Map<number, Pt>())
  const pinch = useRef<{ from: Placement; a: Pt; b: Pt } | null>(null)

  useEffect(() => {
    history.length = 0
    // Arrow keys nudge by 1 mm, or 10 mm with Shift.
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.matches?.('input, textarea, select')) return
      if (e.key === 'z' && (e.ctrlKey || e.metaKey)) return e.preventDefault(), undoPlacement(held)
      if (e.key === 'Escape') return set({ unlocked: false, held: null })
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
      if (!step) return
      e.preventDefault()
      const now = placed(held, geom.doc)
      const by = e.shiftKey ? 10 : 1
      place(held, { ...now, x: now.x + step[0] * by, y: now.y + step[1] * by }, geom.doc)
    }
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('keydown', key)
      set({ adjusting: false })
    }
  }, [geom.doc, set, held])

  const corner = (sx: number, sy: number): Pt => {
    const [dx, dy] = rotate([(sx * p.w) / 2, (sy * p.h) / 2], p.angle)
    return toScreen([p.x + dx, p.y + dy])
  }
  const frame = HANDLES.slice(0, 4).map(([sx, sy]) => corner(sx, sy))
  const top = corner(0, -1)
  const [ux, uy] = rotate([0, -1], p.angle)
  const knob: Pt = [top[0] + ux * 34, top[1] + uy * 34]

  const start = (g: Grip) => (e: Press) => {
    e.stopPropagation()
    e.preventDefault()
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    const at = toSheet(e.clientX, e.clientY)
    // One finger on the artwork and a second one anywhere: pinch to resize, twist to turn.
    if (fingers.current.size === 1) {
      fingers.current.set(e.pointerId, at)
      const [a, b] = [...fingers.current.values()]
      pinch.current = { from: placed(held, geom.doc), a, b }
      grip.current = null
      return
    }
    if (fingers.current.size > 1) return
    if (g.kind === 'move') fingers.current.set(e.pointerId, at)
    remember(p)
    grip.current = { grip: g, from: p, at }
    set({ adjusting: true })
  }

  const move = (e: Press) => {
    e.stopPropagation()
    const now = toSheet(e.clientX, e.clientY)
    if (fingers.current.has(e.pointerId)) fingers.current.set(e.pointerId, now)
    if (pinch.current && fingers.current.size === 2) {
      const { from, a, b } = pinch.current
      const [c, d] = [...fingers.current.values()]
      const before: Pt = [b[0] - a[0], b[1] - a[1]]
      const after: Pt = [d[0] - c[0], d[1] - c[1]]
      const k = Math.max(MIN / Math.min(from.w, from.h), Math.hypot(...after) / Math.max(1e-6, Math.hypot(...before)))
      const turn = ((Math.atan2(after[1], after[0]) - Math.atan2(before[1], before[0])) * 180) / Math.PI
      // The spot between the fingers stays between the fingers.
      const [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
      const [rx, ry] = rotate([(from.x - mx) * k, (from.y - my) * k], turn)
      return put(held, { x: (c[0] + d[0]) / 2 + rx, y: (c[1] + d[1]) / 2 + ry, w: from.w * k, h: from.h * k, angle: tidyAngle(from.angle + turn) })
    }
    const g = grip.current
    if (!g) return
    const { from, at } = g
    if (g.grip.kind === 'move') return put(held, { ...from, x: from.x + now[0] - at[0], y: from.y + now[1] - at[1] })
    if (g.grip.kind === 'turn') {
      const angleOf = (q: Pt) => (Math.atan2(q[1] - from.y, q[0] - from.x) * 180) / Math.PI
      let angle = from.angle + angleOf(now) - angleOf(at)
      // Settles on straight angles; with Shift, on every 15 degrees.
      const step = e.shiftKey ? 15 : 90
      const near = Math.round(angle / step) * step
      if (e.shiftKey || Math.abs(angle - near) < 2.5) angle = near
      return put(held, { ...from, angle: tidyAngle(angle) })
    }
    const { sx, sy } = g.grip
    // The opposite corner or side stays where it is.
    const [ox, oy] = rotate([(-sx * from.w) / 2, (-sy * from.h) / 2], from.angle)
    const [fx, fy] = [from.x + ox, from.y + oy]
    const [vx, vy] = rotate([now[0] - fx, now[1] - fy], -from.angle)
    const [gx, gy] = rotate([at[0] - fx, at[1] - fy], -from.angle)
    let w = from.w
    let h = from.h
    if (sx && sy && !e.shiftKey) {
      const k = Math.max(MIN / Math.min(from.w, from.h), (vx * gx + vy * gy) / (gx * gx + gy * gy))
      w *= k
      h *= k
    } else {
      if (sx) w = Math.max(MIN, from.w * (vx / gx))
      if (sy) h = Math.max(MIN, from.h * (vy / gy))
    }
    const [cx, cy] = rotate([(sx * w) / 2, (sy * h) / 2], from.angle)
    put(held, { ...from, w, h, x: fx + cx, y: fy + cy })
  }

  const end = (e: Press) => {
    e.stopPropagation()
    fingers.current.delete(e.pointerId)
    if (fingers.current.size < 2) pinch.current = null
    grip.current = null
    // After a pinch, wait until both fingers are off before finishing.
    if (fingers.current.size === 0) set({ adjusting: false })
  }
  const on = (g: Grip) => ({ onPointerDown: start(g), onPointerMove: move, onPointerUp: end, onPointerCancel: end })

  /** Mouse pointer that matches the direction a handle moves in, whichever way the artwork is turned. */
  const cursor = (sx: number, sy: number) => {
    const a = (((Math.atan2(sy, sx) * 180) / Math.PI + p.angle) % 180 + 180) % 180
    return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][Math.round(a / 45) % 4]
  }
  // On a small frame the side handles would cover the corner ones, and those would cover the middle.
  const least = Math.min(p.w, p.h) * scale
  const roomy = least > 80
  const reach = Math.min(20, Math.max(11, least * 0.26))
  const aside = Math.max(0, (52 - least) / 3)

  return (
    <svg className={`handles ${adjusting ? 'held' : ''}`} {...on({ kind: 'move' })}>
      <polygon className="body" points={frame.map((q) => q.join(',')).join(' ')} {...on({ kind: 'move' })} />
      <line x1={top[0]} y1={top[1]} x2={knob[0]} y2={knob[1]} />
      {HANDLES.map(([sx, sy]) => {
        if ((!sx || !sy) && !roomy) return null
        const [px, py] = corner(sx, sy)
        const [ax, ay] = rotate([sx * aside, sy * aside], p.angle)
        const [x, y] = [px + ax, py + ay]
        return (
          <g key={`${sx},${sy}`} style={{ cursor: cursor(sx, sy) }} {...on({ kind: 'size', sx, sy })}>
            <circle className="reach" cx={x} cy={y} r={reach} />
            {sx && sy ? <rect className="grip" x={x - 7} y={y - 7} width={14} height={14} rx={3} /> : <circle className="grip" cx={x} cy={y} r={6} />}
          </g>
        )
      })}
      <g style={{ cursor: 'grab' }} {...on({ kind: 'turn' })}>
        <circle className="reach" cx={knob[0]} cy={knob[1]} r={22} />
        <circle className="grip turn" cx={knob[0]} cy={knob[1]} r={11} />
        <path className="arrow" transform={`translate(${knob[0]} ${knob[1]})`} d="M4.6 -2.6 A5.2 5.2 0 1 0 5.2 1.2 M5.6 -5.6 L4.8 -2.3 L1.6 -3.1" />
      </g>
    </svg>
  )
}
