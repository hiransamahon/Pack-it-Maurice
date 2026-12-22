import type { DesignSpec } from './spec'

/** Picks the drawing that suits one of her designs. */
export function iconFor(spec: DesignSpec): string {
  const { shape } = spec
  if (shape.type === 'folded') {
    if (shape.pieces.some((p) => p.face === 'down' || p.face === 'up')) return 'tray'
    return /bag/i.test(spec.name) ? 'bag' : 'box'
  }
  if (shape.type === 'round') return shape.parts.some((p) => p.open) ? 'cup' : 'bottle'
  return shape.type
}
