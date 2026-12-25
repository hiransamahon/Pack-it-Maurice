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
  const own: Record<string, string[]> = {
    scene: ['M17 12 H29 V34 H17 Z', 'M29 12 L34 9 V31 L29 34 M17 12 L22 9 H34', 'M5 26 H14 V42 H5 Z M6 22 H13 V26 H6 Z', 'M24 30 H40 V43 H24 Z M40 30 L44 27 V40 L40 43 M34 27 H44'],
    box: ['M14 14 L28 10 L38 14 L24 18 Z', 'M14 14 V40 L24 44 V18', 'M24 44 L38 40 V14'],
    bag: ['M10 16 H34 V44 H10 Z', 'M34 16 L40 12 V40 L34 44', 'M10 16 L16 12 H40', 'M17 21 V12 C17 5 27 5 27 12 V21'],
    tray: ['M5 26 L27 20 L43 26 L21 33 Z', 'M5 26 V36 L21 43 V33', 'M21 43 L43 36 V26', 'M5 15 L27 9 L43 15 L21 22 Z', 'M5 15 V19 M43 15 V19 M21 22 V26'],
    bottle: ['M20 4 H28 V10 C28 14 34 16 34 22 V42 C34 44 32 45 30 45 H18 C16 45 14 44 14 42 V22 C14 16 20 14 20 10 Z', 'M14 26 H34 V37 H14 Z'],
    cup: ['M10 13 H38 L34 44 H14 Z', 'M8 8 H40 V13 H8 Z', 'M11.5 22 H36.5 M13.5 36 H34.5'],
    pouch: ['M12 5 H36 L34 40 C34 44 14 44 14 40 Z', 'M12.4 12 H35.6', 'M14 40 C18 35 30 35 34 40'],
    pillow: ['M6 14 C18 9 30 9 42 14 C38 20 38 28 42 34 C30 39 18 39 6 34 C10 28 10 20 6 14 Z', 'M6 14 C12 20 12 28 6 34 M42 14 C36 20 36 28 42 34'],
  }
  if (own[id])
    return (
      <svg viewBox="0 0 48 48" width="40" height="40">
        {own[id].map((d) => (
          <path key={d} {...common} strokeLinecap="round" d={d} />
        ))}
      </svg>
    )
  return (
    <svg viewBox="0 0 48 48" width="40" height="40">
      <path {...common} d="M20 4 H28 V10 C28 14 34 16 34 22 V42 C34 44 32 45 30 45 H18 C16 45 14 44 14 42 V22 C14 16 20 14 20 10 Z" />
      <path {...common} d="M14 24 H34 V36 H14 Z" fill="currentColor" fillOpacity="0.15" />
    </svg>
  )
}

export function LockIcon({ open }: { open: boolean }) {
  return (
    <svg className="lock" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden>
      <rect x="3" y="7" width="10" height="7" rx="1.6" fill="currentColor" stroke="none" />
      <path d={open ? 'M5.2 7 V4.6 A2.8 2.8 0 0 1 10.6 3.6' : 'M5.2 7 V4.8 A2.8 2.8 0 0 1 10.8 4.8 V7'} />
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
