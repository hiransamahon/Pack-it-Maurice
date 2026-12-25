import { useEffect, useRef, useState } from 'react'
import { ACCEPTED, loadArtwork, type LoadedArtwork } from '../artwork/load'
import type { Placement } from '../artwork/placement'
import { useStore } from '../store'

const fmt = (n: number) => String(Math.round(n * 10) / 10)

/** A place to drop or choose a picture. */
export function ArtworkDrop(props: {
  value: LoadedArtwork | null
  onChange: (a: LoadedArtwork | null, placement?: Placement | null) => void
  /** Works out where a new picture should lie. */
  place?: (a: LoadedArtwork) => Placement | null
  title: string
  hint: string
  added: string
  docW?: number
  docH?: number
  compact?: boolean
  /** Any shape of picture is fine, so don't compare it with the template. */
  free?: boolean
  /** Also accept files dropped anywhere else in the window. */
  whole?: boolean
}) {
  const { value: artwork, onChange, docW = 1, docH = 1, whole } = props
  const notify = useStore((s) => s.notify)
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const open = async (file?: File) => {
    if (!file) return
    setBusy(true)
    try {
      const a = await loadArtwork(file)
      const now = useStore.getState()
      // A new version of the same artwork goes where the old one was.
      const sameShape = artwork && now.placement && Math.abs(a.width / a.height / (artwork.width / artwork.height) - 1) < 0.005
      const placement = props.place ? (sameShape ? now.placement : props.place(a)) : null
      onChange(a, placement)
      if (props.place) return notify(placement && !sameShape ? "This picture isn't the template's shape, so it was laid over the whole box. Unlock it to move, resize or turn it." : props.added, 'ok')
      if (props.free) return notify(props.added, 'ok')
      const expected = docW / docH
      const actual = a.width / a.height
      if (Math.abs(actual / expected - 1) > 0.02)
        notify(
          `This file's shape doesn't match the template (${fmt(docW)} × ${fmt(docH)} mm artboard), so it may look shifted. Keep the artboard exactly as the template made it when exporting.`,
          'warn',
        )
      else notify(props.added, 'ok')
    } catch (err) {
      notify((err as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  // Dropping anywhere in the window also works.
  useEffect(() => {
    if (!whole) return
    const drop = (e: DragEvent) => {
      open(e.dataTransfer?.files?.[0])
    }
    window.addEventListener('drop', drop)
    return () => window.removeEventListener('drop', drop)
  }) // re-bind so `open` sees current sizes

  return (
    <div>
      <div
        className={`drop ${props.compact ? 'compact' : ''} ${over ? 'over' : ''} ${artwork ? 'has' : ''}`}
        onClick={() => input.current?.click()}
        onDragEnter={() => setOver(true)}
        onDragLeave={() => setOver(false)}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          setOver(false)
          if (whole) return // the window listener takes it
          e.preventDefault()
          e.stopPropagation()
          open(e.dataTransfer.files?.[0])
        }}
      >
        {busy ? (
          <span>Reading file…</span>
        ) : artwork ? (
          <>
            <img src={artwork.url} alt="" />
            <span className="file">{artwork.name}</span>
            <span className="muted small">Click or drop to replace</span>
          </>
        ) : (
          <>
            <strong>{props.title}</strong>
            <span className="muted small">{props.hint}</span>
          </>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept={ACCEPTED}
        hidden
        onChange={(e) => {
          open(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      {artwork && (
        <button className="link" style={{ marginBottom: 12 }} onClick={() => onChange(null)}>
          Remove
        </button>
      )}
    </div>
  )
}
