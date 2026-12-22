/** Small line drawings for the shape picker. */
export function ShapeIcon({ id }: { id: string }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinejoin: 'round' as const }
  if (id === 'tuck-end')
    return (
      <svg viewBox="0 0 48 48" width="40" height="40">
        <path {...common} d="M14 14 L28 10 L38 14 L24 18 Z" />
        <path {...common} d="M14 14 V40 L24 44 V18" />
        <path {...common} d="M24 44 L38 40 V14" />
        <path {...common} d="M14 14 L18 6 L32 2 L28 10" strokeDasharray="0" />
      </svg>
    )
  if (id === 'sleeve')
    return (
      <svg viewBox="0 0 48 48" width="40" height="40">
        <path {...common} d="M6 18 L30 12 L42 16 L18 22 Z" />
        <path {...common} d="M6 18 V32 L18 36 V22" />
        <path {...common} d="M18 36 L42 30 V16" />
        <path {...common} d="M10 22 L30 17 L38 19" strokeDasharray="2 2" opacity="0.6" />
      </svg>
    )
  return (
    <svg viewBox="0 0 48 48" width="40" height="40">
      <path {...common} d="M20 4 H28 V10 C28 14 34 16 34 22 V42 C34 44 32 45 30 45 H18 C16 45 14 44 14 42 V22 C14 16 20 14 20 10 Z" />
      <path {...common} d="M14 24 H34 V36 H14 Z" fill="currentColor" fillOpacity="0.15" />
    </svg>
  )
}

/** The app's mark: an open box, lid lifted. The desktop icon is drawn from the same shapes (build/icon.svg). */
export function Logo() {
  return (
    <svg viewBox="0 0 64 64" width="30" height="30" aria-hidden>
      <rect width="64" height="64" rx="15" fill="#037ef3" />
      <path d="M32 29 L14 21 L20 12 L37 19 Z" fill="#9dd0ff" />
      <path d="M32 29 L50 21 L44 12 L37 15 Z" fill="#cfe7ff" />
      <path d="M14 23 L32 31 V54 L14 45 Z" fill="#d9ecff" />
      <path d="M50 23 L32 31 V54 L50 45 Z" fill="#ffffff" />
    </svg>
  )
}
