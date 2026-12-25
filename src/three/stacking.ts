import * as THREE from 'three'
import { overlapArea, polyCentroid } from '../dieline/geometry'
import type { PanelKind, Pt } from '../dieline/types'

/** A panel as the stacking sees it. `angle` and `z` are adjusted in place. */
export interface Sheet {
  kind: PanelKind
  /** Outline in the panel's own frame, y up. */
  outline: Pt[]
  group: THREE.Group
  /** Fold line in the parent's frame, or null for the panel everything hangs from. */
  axis: THREE.Vector3 | null
  angle: number
  /** How far the board is drawn from its true plane, towards the printed side. */
  z: number
}

/** Which of two touching panels stays put when one has to give way. */
const FIRMNESS: Record<PanelKind, number> = { wall: 5, lid: 4, flap: 3, tuck: 2, dust: 1, glue: 0 }
const INNER = (k: PanelKind) => k === 'tuck' || k === 'dust' || k === 'glue'
/** Moments looked back to, to see which side a panel closed from. */
const LOOK_BACK = [0.98, 0.95, 0.91, 0.86, 0.8, 0.72, 0.62, 0.5, 0.35]

interface Frame {
  matrix: THREE.Matrix4
  normal: THREE.Vector3
  centre: THREE.Vector3
}

/**
 * Sorts out panels that end up flat against each other once folded, such as an envelope's flap on its front.
 * Without this they would share one plane and flicker, or a closing flap could sink inside the box.
 * Whatever closes from the outside ends up outside, exactly as with real board.
 */
export function stackLayers(sheets: Sheet[], pose: (progress: number) => void, { thickness, air }: { thickness: number; air: number }, reach: number) {
  const centres = sheets.map((s) => polyCentroid(s.outline))
  const areas = sheets.map((s) => overlapArea(s.outline, s.outline))
  const radii = sheets.map((s, i) => Math.max(...s.outline.map((p) => Math.hypot(p[0] - centres[i][0], p[1] - centres[i][1]))))
  const look = (progress: number): Frame[] => {
    pose(progress)
    return sheets.map((s, i) => ({
      matrix: s.group.matrixWorld.clone(),
      normal: new THREE.Vector3(0, 0, 1).transformDirection(s.group.matrixWorld),
      centre: new THREE.Vector3(centres[i][0], centres[i][1], 0).applyMatrix4(s.group.matrixWorld),
    }))
  }
  /** Height of panel b's middle above panel a, on a's printed side. */
  const above = (f: Frame[], a: number, b: number) => f[b].centre.clone().sub(f[a].centre).dot(f[a].normal)

  /** Pairs of panels that lie on each other, within `degrees` of parallel. */
  const touching = (f: Frame[], degrees: number) => {
    const limit = Math.cos(THREE.MathUtils.degToRad(degrees))
    const out: { a: number; b: number; same: number; area: number }[] = []
    for (let a = 0; a < sheets.length; a++)
      for (let b = a + 1; b < sheets.length; b++) {
        const dot = f[a].normal.dot(f[b].normal)
        if (Math.abs(dot) < limit || Math.min(Math.abs(above(f, a, b)), Math.abs(above(f, b, a))) > reach) continue
        const toA = f[a].matrix.clone().invert().multiply(f[b].matrix)
        const flat = sheets[b].outline.map(([x, y]): Pt => {
          const p = new THREE.Vector3(x, y, 0).applyMatrix4(toA)
          return [p.x, p.y]
        })
        const area = overlapArea(sheets[a].outline, flat)
        if (area > 15 && area > Math.min(areas[a], areas[b]) * 0.02) out.push({ a, b, same: Math.sign(dot), area })
      }
    return out
  }
  const firmer = (a: number, b: number) => FIRMNESS[sheets[a].kind] - FIRMNESS[sheets[b].kind] || areas[a] - areas[b]

  // 1. Lay flaps that are a few degrees off perfectly flat, or part of them would poke through.
  let now = look(1)
  const settled = new Set<number>()
  for (const { a, b, same } of touching(now, 7).sort((p, q) => q.area - p.area)) {
    const [firm, loose] = firmer(a, b) >= 0 ? [a, b] : [b, a]
    const s = sheets[loose]
    if (settled.has(loose) || s.kind === 'wall' || !s.axis) continue
    settled.add(loose)
    const axis = s.axis.clone().transformDirection(s.group.parent!.matrixWorld)
    const from = now[loose].normal
    const to = now[firm].normal.clone().multiplyScalar(same)
    const turn = Math.atan2(axis.dot(from.clone().cross(to)), from.dot(to) - axis.dot(from) * axis.dot(to))
    if (Math.abs(turn) < 1e-5 || Math.abs(turn) > THREE.MathUtils.degToRad(7)) continue
    const before = s.angle
    s.angle += turn
    const next = look(1)
    if (Math.abs(next[loose].normal.dot(next[firm].normal)) > 0.999999) now = next
    else {
      s.angle = before // its fold line runs the wrong way for that, so leave it as designed
      now = look(1)
    }
  }

  // 2. For every pair, find out which one is outside by looking at how they came together.
  const pairs = touching(now, 1)
  if (!pairs.length) return
  const past = new Map<number, Frame[]>()
  /** Pairs as [inner, outer], as seen from the first panel's printed side. */
  const order = pairs.map(({ a, b, same }): { a: number; b: number; same: number; bOutside: boolean } => {
    const [ka, kb] = [sheets[a].kind, sheets[b].kind]
    // Glue, tuck and dust flaps are made to go inside, however they swing into place.
    if (same > 0 && INNER(ka) !== INNER(kb)) return { a, b, same, bOutside: INNER(ka) }
    for (const p of LOOK_BACK) {
      if (!past.has(p)) past.set(p, look(p))
      const f = past.get(p)!
      const gone = above(f, a, b) - same * above(f, b, a)
      if (Math.abs(gone) > 2) return { a, b, same, bOutside: gone > 0 }
    }
    return { a, b, same, bOutside: sheets[b].z >= sheets[a].z }
  })
  pose(1)

  // 3. Move the boards apart, keeping the firmest one of every stack where it is.
  const group = sheets.map((_, i) => i)
  const find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i])))
  for (const { a, b } of order) {
    const [ra, rb] = [find(a), find(b)]
    if (ra !== rb) group[firmer(ra, rb) >= 0 ? rb : ra] = firmer(ra, rb) >= 0 ? ra : rb
  }
  const facing = sheets.map((_, i) => Math.sign(now[i].normal.dot(now[find(i)].normal)))
  const base = sheets.map((_, i) => above(now, find(i), i))
  const height = sheets.map((s, i) => base[i] + facing[i] * s.z)
  /** The printed side is what gets moved, with the board's thickness behind it. So the room two layers need depends on how they face. */
  const room = (low: number, high: number) => {
    // Layers that aren't quite parallel need a little more, or one end would poke through.
    const tilt = Math.acos(Math.min(1, Math.abs(now[low].normal.dot(now[high].normal))))
    return (facing[low] < 0 ? thickness : 0) + (facing[high] > 0 ? thickness : 0) + air + tilt * Math.min(radii[low], radii[high])
  }
  for (let round = 0; round < 40; round++) {
    let moved = false
    for (const { a, b, bOutside } of order) {
      const [low, high] = bOutside === facing[a] > 0 ? [a, b] : [b, a]
      const gap = room(low, high)
      if (height[high] - height[low] > gap - 1e-6) continue
      moved = true
      const anchor = find(a)
      // Outer layers move out, inner layers move in; between two loose ones, the looser gives way.
      if (low === anchor || (high !== anchor && height[low] >= -1e-6)) height[high] = height[low] + gap
      else if (high === anchor || height[high] <= 1e-6) height[low] = height[high] - gap
      else if (firmer(high, low) > 0) height[low] = height[high] - gap
      else height[high] = height[low] + gap
    }
    if (!moved) break
  }
  sheets.forEach((s, i) => (s.z = facing[i] * (height[i] - base[i])))
}
