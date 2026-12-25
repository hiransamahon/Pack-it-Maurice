import { useEffect, useRef, useState } from 'react'
import type { DielineGeometry } from '../dieline/geometry'
import { useStore } from '../store'
import { Section } from '../ui/fields'
import { printCheck, type Finding } from './analyse'

const VERDICT = {
  bad: 'Fix this before printing',
  warn: 'Nearly there. Have a look at these',
  fine: 'Ready to print',
}

/** The print check in the right-hand panel. Once started, it keeps up with every change. */
export function PrintCheck({ geom, step }: { geom: DielineGeometry; step: number }) {
  const artwork = useStore((s) => s.artwork)
  const placement = useStore((s) => s.placement)
  const adjusting = useStore((s) => s.adjusting)
  const bleed = useStore((s) => s.bleed)
  const safe = useStore((s) => s.safe)
  const view = useStore((s) => s.view)
  const set = useStore((s) => s.set)
  const notify = useStore((s) => s.notify)
  const [on, setOn] = useState(false)
  const [found, setFound] = useState<Finding[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [shown, setShown] = useState<string | null>(null)
  const latest = useRef(0)

  useEffect(() => {
    setOn(false)
    setFound(null)
  }, [artwork])

  useEffect(() => {
    if (!on || !artwork || adjusting) return
    const id = ++latest.current
    setBusy(true)
    const timer = setTimeout(
      () =>
        printCheck({ geom, artwork, placement, bleed, safe }).then(
          (r) => {
            if (id !== latest.current) return
            setFound(r)
            setBusy(false)
            setShown(null)
            // Point out everything that needs fixing straight away.
            set({ marks: r.filter((f) => f.level === 'bad' || f.level === 'warn').flatMap((f) => f.marks) })
          },
          () => {
            if (id !== latest.current) return
            setBusy(false)
            setOn(false)
            notify('The check could not finish on this device. Close other tabs and try again.', 'error')
          },
        ),
      found ? 500 : 30,
    )
    return () => clearTimeout(timer)
  }, [on, artwork, placement, adjusting, geom, bleed, safe]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => useStore.getState().set({ marks: [] }), [])

  const stop = () => {
    latest.current++
    setOn(false)
    setFound(null)
    setBusy(false)
    set({ marks: [] })
  }
  const show = (f: Finding) => {
    const next = shown === f.id ? null : f.id
    setShown(next)
    set({
      marks: next ? f.marks : (found ?? []).filter((x) => x.level === 'bad' || x.level === 'warn').flatMap((x) => x.marks),
      ...(next && view === '3d' ? { view: 'split' as const } : {}),
    })
  }

  const worst = found?.[0]?.level
  const verdict = worst === 'bad' || worst === 'warn' ? worst : 'fine'
  return (
    <Section
      step={step}
      title="Print check"
      aside={
        on && (
          <button className="link" onClick={stop}>
            Close
          </button>
        )
      }
    >
      {!on || !found ? (
        <>
          <p className="muted small">
            {artwork ? 'Looks for blurry pictures, missing bleed and text too close to an edge.' : 'Add your artwork first. The app then checks it for common printing mistakes.'}
          </p>
          <button className="btn wide" disabled={!artwork || busy} onClick={() => setOn(true)}>
            {busy ? 'Checking…' : 'Check my artwork'}
          </button>
        </>
      ) : (
        <div className={busy ? 'findings busy' : 'findings'}>
          <b className={`verdict ${verdict}`}>{VERDICT[verdict]}</b>
          {found.map((f) => {
            const body = (
              <>
                <i className={`light ${f.level}`} aria-label={{ good: 'Fine', note: 'Good to know', warn: 'Worth a look', bad: 'Fix this' }[f.level]} />
                <span>
                  <b>{f.title}</b>
                  {f.detail}
                  {f.marks.length > 0 && <em>{shown === f.id ? 'Show everything' : 'Show where'}</em>}
                </span>
              </>
            )
            return f.marks.length ? (
              <button key={f.id} className={`finding ${shown === f.id ? 'active' : ''}`} onClick={() => show(f)}>
                {body}
              </button>
            ) : (
              <div key={f.id} className="finding">
                {body}
              </div>
            )
          })}
        </div>
      )}
    </Section>
  )
}
