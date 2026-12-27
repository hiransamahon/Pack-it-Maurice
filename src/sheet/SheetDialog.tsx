import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { composeArtwork, sharpSide } from '../artwork/placement'
import { boundsOf, overlapArea, type DielineGeometry } from '../dieline/geometry'
import { safeName, saveFile } from '../export/save'
import type { Pt } from '../dieline/types'
import { useStore } from '../store'
import { BOARD } from '../three/textures'
import { LengthField, NumberField, SelectField } from '../ui/fields'
import { onSheet, sheetPdf, sheetSvg, type Sheet } from './files'
import { nester, type Copy, type Nester } from './nest'

/** Sheet sizes in mm, longest side first so that boxes lie the way a press takes them. */
const SIZES: { id: string; name: string; w: number; h: number }[] = [
  { id: 'a4', name: 'A4', w: 297, h: 210 },
  { id: 'a3', name: 'A3', w: 420, h: 297 },
  { id: 'sra3', name: 'SRA3', w: 450, h: 320 },
  { id: 'a2', name: 'A2', w: 594, h: 420 },
  { id: 'sra2', name: 'SRA2', w: 640, h: 450 },
  { id: 'b2', name: 'B2', w: 707, h: 500 },
  { id: 'b1', name: 'B1', w: 1000, h: 707 },
  { id: 'mat', name: 'Cutting mat 30 × 30 cm', w: 305, h: 305 },
]

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`

interface Row {
  id: string
  name: string
  w: number
  h: number
  copies: Copy[]
  used: number
}

/** Shows how many copies fit on a printing sheet, and how many sheets a job takes. */
export function SheetDialog({ geom, bare, name, onClose }: { geom: DielineGeometry; bare: Pt[][]; name: string; onClose: () => void }) {
  const { sheet: plan, units, artwork, placement, look, set, notify } = useStore()
  const change = (patch: Partial<typeof plan>) => set({ sheet: { ...useStore.getState().sheet, ...patch } })
  const [rows, setRows] = useState<Row[]>([])
  const [working, setWorking] = useState(true)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])

  const boxArea = useMemo(() => geom.outline.reduce((s, p) => s + overlapArea(p, p), 0), [geom])

  // Work the sizes out one at a time, so the window stays responsive and results appear as they come.
  useEffect(() => {
    let live = true
    setWorking(true)
    const run = async () => {
      const pause = () => new Promise((r) => setTimeout(r, 16))
      await new Promise((r) => setTimeout(r, 120))
      if (!live) return
      let nest: Nester
      const all = [{ id: 'custom', name: 'Your own size', w: plan.w, h: plan.h }, ...SIZES]
      // The chosen size first.
      all.sort((a, b) => Number(b.id === plan.size) - Number(a.id === plan.size))
      const found: Row[] = []
      nest = nester(geom.bleed, plan.gap)
      for (const s of all) {
        await pause()
        if (!live) return
        const copies = nest.fit(s.w - 2 * plan.margin, s.h - 2 * plan.margin)
        found.push({ ...s, copies, used: (copies.length * boxArea) / (s.w * s.h) })
        setRows([...found])
      }
      setWorking(false)
    }
    run().catch(() => {
      if (!live) return
      setWorking(false)
      notify('This shape could not be laid out on a sheet.', 'error')
    })
    return () => {
      live = false
    }
  }, [geom, plan.gap, plan.margin, plan.w, plan.h, boxArea]) // eslint-disable-line react-hooks/exhaustive-deps

  const row = rows.find((r) => r.id === plan.size)
  const needed = Math.ceil(plan.quantity * (1 + plan.spare / 100))
  const sheets = (r: Row) => (r.copies.length ? Math.ceil(needed / r.copies.length) : 0)
  // The size that wastes the least board, among those that hold at least one copy.
  const best = working ? null : [...rows].filter((r) => r.copies.length).sort((a, b) => b.used - a.used)[0]

  const sheet: Sheet | null = row ? { w: row.w, h: row.h, margin: plan.margin } : null
  const board = look === 'kraft' ? BOARD.kraft.outside : '#ffffff'
  const lines = useMemo(() => (row && sheet ? sheetSvg(geom, sheet, row.copies, false, { areas: artwork ? bare : [], board }) : ''), [geom, row, plan.margin, bare, artwork, board]) // eslint-disable-line react-hooks/exhaustive-deps

  const picture = useMemo(() => (artwork ? composeArtwork(artwork.canvas, placement, geom.doc, board, 700).toDataURL('image/jpeg', 0.85) : null), [artwork, placement, geom, board])

  const save = async (kind: 'pdf' | 'svg') => {
    if (!row || !sheet) return
    setSaving(true)
    try {
      await new Promise((r) => setTimeout(r, 30))
      const note = `${name} · ${row.copies.length} per sheet · ${row.w} × ${row.h} mm`
      const art = kind === 'pdf' && artwork ? composeArtwork(artwork.canvas, placement, geom.doc, board, sharpSide(artwork, placement, geom.doc)) : null
      const data = kind === 'pdf' ? sheetPdf(geom, sheet, row.copies, note, art, bare) : sheetSvg(geom, sheet, row.copies, true, { areas: bare, board })
      const path = await saveFile(`${safeName(name) || 'design'}_sheet_${row.copies.length}up_${Math.round(row.w)}x${Math.round(row.h)}.${kind}`, data)
      if (path) notify(`Saved ${path.split(/[\\/]/).pop()}`, 'ok', /[\\/]/.test(path) ? path : undefined)
    } catch (err) {
      notify(`Could not save: ${(err as Error).message}`, 'error')
    } finally {
      setSaving(false)
    }
  }

  const b = boundsOf(geom.bleed)
  return (
    <div className="modal-back" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal sheet" role="dialog" aria-label="Sheet layout">
        <header>
          <h2>Sheet layout</h2>
          <button className="close" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>
        <div className="sheet-body">
          <div className="sheet-view">
            {row && sheet ? (
              row.copies.length ? (
                <div className="paper" style={{ aspectRatio: row.w / row.h, background: board, '--shape': row.w / row.h } as CSSProperties}>
                  {picture && (
                    <svg viewBox={`0 0 ${row.w} ${row.h}`}>
                      <defs>
                        <clipPath id="one-copy">
                          <path d={geom.bleed.map((ring) => `M${ring.map((p) => p.join(' ')).join('L')}Z`).join('')} />
                        </clipPath>
                      </defs>
                      {row.copies.map((c, i) => {
                        const [x, y] = onSheet(geom, sheet, c)([(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2])
                        return (
                          <g key={i} transform={`translate(${x} ${y}) rotate(${c.angle}) translate(${-(b.minX + b.maxX) / 2} ${-(b.minY + b.maxY) / 2})`}>
                            <image href={picture} x={geom.doc.minX} y={geom.doc.minY} width={geom.doc.maxX - geom.doc.minX} height={geom.doc.maxY - geom.doc.minY} preserveAspectRatio="none" clipPath="url(#one-copy)" />
                          </g>
                        )
                      })}
                    </svg>
                  )}
                  <div dangerouslySetInnerHTML={{ __html: lines }} />
                </div>
              ) : (
                <p className="muted">
                  This is too big for {row.name}. It needs at least {Math.ceil(b.maxX - b.minX + 2 * plan.margin)} × {Math.ceil(b.maxY - b.minY + 2 * plan.margin)} mm. Choose a larger sheet.
                </p>
              )
            ) : (
              <p className="muted">Working out the best layout…</p>
            )}
          </div>

          <div className="sheet-side">
            {row && row.copies.length > 0 && (
              <div className="result">
                <strong>{plural(row.copies.length, 'copy', 'copies')} per sheet</strong>
                <span>
                  {plural(sheets(row), 'sheet')} for {plan.quantity.toLocaleString('en')}
                  {plan.spare > 0 && ` plus ${plan.spare}% spare`} · {Math.round(row.used * 100)}% of the board used
                </span>
              </div>
            )}
            <div className="pair">
              <NumberField label="Copies needed" value={plan.quantity} min={1} max={1000000} onChange={(quantity) => change({ quantity })} />
              <NumberField label="Spare" unit="%" value={plan.spare} min={0} max={50} onChange={(spare) => change({ spare })} help="Extra copies, because some are always lost while setting up the press." />
            </div>
            <SelectField label="Sheet" value={plan.size} onChange={(size) => change({ size })} options={[...SIZES.map((s) => ({ value: s.id, label: s.id === 'mat' ? s.name : `${s.name} · ${s.w} × ${s.h} mm` })), { value: 'custom', label: 'Your own size' }]} />
            {plan.size === 'custom' && (
              <div className="pair">
                <LengthField label="Width" units={units} valueMm={plan.w} minMm={50} maxMm={2000} onChange={(w) => change({ w })} />
                <LengthField label="Height" units={units} valueMm={plan.h} minMm={50} maxMm={2000} onChange={(h) => change({ h })} />
              </div>
            )}
            <div className="pair">
              <LengthField label="Edge margin" units={units} valueMm={plan.margin} minMm={0} maxMm={40} onChange={(margin) => change({ margin })} help="The strip along the edge that the press can't print on. Usually about 10 mm." />
              <LengthField label="Gap" units={units} valueMm={plan.gap} minMm={0} maxMm={30} onChange={(gap) => change({ gap })} help="Space between the bleed of one copy and the next." />
            </div>

            <table>
              <thead>
                <tr>
                  <th>Sheet</th>
                  <th>Copies</th>
                  <th>Used</th>
                  <th>Sheets</th>
                </tr>
              </thead>
              <tbody>
                {[...SIZES, ...(plan.size === 'custom' ? [{ id: 'custom', name: 'Your own size' }] : [])].map((s) => {
                  const r = rows.find((q) => q.id === s.id)
                  return (
                    <tr key={s.id} className={`${s.id === plan.size ? 'active' : ''} ${r && !r.copies.length ? 'none' : ''}`} onClick={() => change({ size: s.id })}>
                      <td>
                        {s.id === 'mat' ? 'Cutting mat' : s.name}
                        {best?.id === s.id && <em>least waste</em>}
                      </td>
                      <td>{r ? r.copies.length || '–' : '…'}</td>
                      <td>{r?.copies.length ? `${Math.round(r.used * 100)}%` : ''}</td>
                      <td>{r?.copies.length ? sheets(r).toLocaleString('en') : ''}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <div className="row">
              <button className="btn" disabled={!row?.copies.length || saving} onClick={() => save('svg')}>
                Save SVG
              </button>
              <button className="btn primary" disabled={!row?.copies.length || saving} onClick={() => save('pdf')}>
                {saving ? 'Saving…' : 'Save PDF for the printer'}
              </button>
            </div>
            <p className="muted small">{artwork ? 'The PDF has two pages: one to print, one with the cutting and folding lines.' : 'Add your artwork to get a printing page as well as the cutting lines.'}</p>
          </div>
        </div>
      </div>
    </div>
  )
}
