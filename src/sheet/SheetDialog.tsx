import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { composeArtwork, sharpSide } from '../artwork/placement'
import { boundsOf, overlapArea, type DielineGeometry } from '../dieline/geometry'
import { safeName, saveFile } from '../export/save'
import type { Axis, Grain } from '../dieline/grain'
import type { Pt } from '../dieline/types'
import { toDisplay, useStore } from '../store'
import { BOARD } from '../three/textures'
import { LengthField, NumberField, Segmented, SelectField } from '../ui/fields'
import { onSheet, sheetPdf, sheetSvg, type Sheet } from './files'
import { nester, type Copy, type Nester } from './nest'

interface Size {
  id: string
  name: string
  /** The size in words, for the menu and the files. */
  size: string
  w: number
  h: number
}
type Region = 'metric' | 'us'

const mm = (id: string, name: string, w: number, h: number): Size => ({ id, name, size: `${w} × ${h} mm`, w, h })
/** American sizes are named by their inches, short side first. */
const inch = (a: number, b: number, name = `${a} × ${b} in`): Size => ({ id: `us${a}x${b}`, name, size: `${a} × ${b} in`, w: b * 25.4, h: a * 25.4 })

/** Common sheet sizes, longest side first so that boxes lie the way a press takes them. */
const SIZES: Record<Region, Size[]> = {
  metric: [
    mm('a4', 'A4', 297, 210),
    mm('a3', 'A3', 420, 297),
    mm('sra3', 'SRA3', 450, 320),
    mm('a2', 'A2', 594, 420),
    mm('sra2', 'SRA2', 640, 450),
    mm('b2', 'B2', 707, 500),
    mm('b2plus', 'B2+', 750, 530),
    mm('b1', 'B1', 1000, 707),
    mm('b1plus', 'B1+', 1020, 720),
    mm('b1xl', 'B1 XL', 1050, 750),
    { ...mm('mat', 'Cutting mat', 305, 305), size: '30 × 30 cm' },
  ],
  us: [
    inch(12, 18),
    inch(13, 19),
    inch(19, 25),
    inch(20, 26),
    inch(23, 35),
    inch(25, 38),
    inch(26, 40),
    inch(28, 40),
    inch(48, 96),
    { ...mm('usmat', 'Cutting mat', 305, 305), size: '12 × 12 in' },
  ],
}
const USUAL: Record<Region, string> = { metric: 'sra3', us: 'us13x19' }
/** The size list to show: the one she picked, or else the one that goes with her units. */
const regionOf = (plan: { region?: Region; size: string }, units: string): Region => plan.region ?? (units === 'in' ? 'us' : 'metric')

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`

interface Row extends Size {
  copies: Copy[]
  used: number
  /** Which way the grain or flutes of the sheet have to run for this layout. */
  grain: Axis | null
  /** How many would fit if copies could be turned any way. */
  loose: number
}

/** Shows how many copies fit on a printing sheet, and how many sheets a job takes. */
export function SheetDialog({ geom, bare, grain, name, onClose }: { geom: DielineGeometry; bare: Pt[][]; grain: Grain | null; name: string; onClose: () => void }) {
  const { sheet: plan, units, artwork, placement, look, set, notify } = useStore()
  const change = (patch: Partial<typeof plan>) => set({ sheet: { ...useStore.getState().sheet, ...patch } })
  const region = regionOf(plan, units)
  const chosen = plan.size === 'custom' || SIZES[region].some((q) => q.id === plan.size) ? plan.size : USUAL[region]
  const own: Size = { id: 'custom', name: 'Your own size', size: units === 'in' ? `${toDisplay(plan.w, 'in')} × ${toDisplay(plan.h, 'in')} in` : `${toDisplay(plan.w, 'mm')} × ${toDisplay(plan.h, 'mm')} mm`, w: plan.w, h: plan.h }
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
      const all = [own, ...SIZES[region]]
      // The chosen size first.
      all.sort((a, b) => Number(b.id === chosen) - Number(a.id === chosen))
      const found: Row[] = []
      nest = nester(geom.bleed, plan.gap)
      for (const s of all) {
        await pause()
        if (!live) return
        const [W, H] = [s.w - 2 * plan.margin, s.h - 2 * plan.margin]
        const any = nest.fit(W, H)
        let copies = any
        let runs: Axis | null = null
        if (grain) {
          // Try the ways the sheet's own grain may run, along its long side first.
          const long: Axis = s.w >= s.h ? 'x' : 'y'
          const ways: Axis[] = s.w === s.h || plan.run === 'long' ? [long] : plan.run === 'short' ? [long === 'x' ? 'y' : 'x'] : long === 'x' ? ['x', 'y'] : ['y', 'x']
          copies = []
          for (const way of ways) {
            const got = nest.fit(W, H, way === grain.axis ? 0 : 90)
            if (!runs || got.length > copies.length) [copies, runs] = [got, way]
          }
        }
        found.push({ ...s, copies, used: (copies.length * boxArea) / (s.w * s.h), grain: runs, loose: Math.max(any.length, copies.length) })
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
  }, [geom, plan.gap, plan.margin, plan.w, plan.h, plan.run, grain, region, boxArea]) // eslint-disable-line react-hooks/exhaustive-deps

  const row = rows.find((r) => r.id === chosen)
  const needed = Math.ceil(plan.quantity * (1 + plan.spare / 100))
  const sheets = (r: Row) => (r.copies.length ? Math.ceil(needed / r.copies.length) : 0)
  // The size that wastes the least board, among those that hold at least one copy.
  const best = working ? null : [...rows].filter((r) => r.copies.length).sort((a, b) => b.used - a.used)[0]

  const sheet: Sheet | null = row ? { w: row.w, h: row.h, margin: plan.margin, grain: row.grain } : null
  const board = look === 'kraft' ? BOARD.kraft.outside : '#ffffff'
  const lines = useMemo(() => (row && sheet ? sheetSvg(geom, sheet, row.copies, false, { areas: artwork ? bare : [], board }) : ''), [geom, row, plan.margin, bare, artwork, board]) // eslint-disable-line react-hooks/exhaustive-deps

  const picture = useMemo(() => (artwork ? composeArtwork(artwork.canvas, placement, geom.doc, board, 700).toDataURL('image/jpeg', 0.85) : null), [artwork, placement, geom, board])

  const inches = chosen === 'custom' ? units === 'in' : region === 'us'
  /** For example "Flutes along the 1000 mm side": plain words, because suppliers don't agree on which number comes first. */
  const direction = (r: Row) => {
    if (!grain || !r.grain) return ''
    if (Math.abs(r.w - r.h) < 0.5) return `${grain.word} along one side`
    const side = r.grain === 'x' ? r.w : r.h
    return `${grain.word} along the ${inches ? `${toDisplay(side, 'in')} in` : `${toDisplay(side, 'mm')} mm`} side`
  }

  const save = async (kind: 'pdf' | 'svg') => {
    if (!row || !sheet) return
    setSaving(true)
    try {
      await new Promise((r) => setTimeout(r, 30))
      const note = `${name} · ${row.copies.length} per sheet · ${row.size}${row.grain ? ` · ${direction(row).toLowerCase()}` : ''}`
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
                  {grain && row.loose > 0
                    ? `This only fits on ${row.name} the other way round, which would turn the ${grain.word.toLowerCase()} in the box. Let the sheet run the other way, or choose a larger one.`
                    : `This is too big for ${row.name}. It needs at least ${Math.ceil(b.maxX - b.minX + 2 * plan.margin)} × ${Math.ceil(b.maxY - b.minY + 2 * plan.margin)} mm. Choose a larger sheet.`}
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
            {row && row.copies.length > 0 && grain && (
              <p className="muted small">
                <b>{direction(row)} of the sheet.</b> Every copy lies the right way round.
                {row.loose > row.copies.length && ` If the direction didn't matter, ${row.loose} would fit.`}
              </p>
            )}
            <div className="pair">
              <NumberField label="Copies needed" value={plan.quantity} min={1} max={1000000} onChange={(quantity) => change({ quantity })} />
              <NumberField label="Spare" unit="%" value={plan.spare} min={0} max={50} onChange={(spare) => change({ spare })} help="Extra copies, because some are always lost while setting up the press." />
            </div>
            <Segmented fill small value={region} onChange={(next) => change({ region: next, size: chosen === 'custom' ? 'custom' : USUAL[next] })} options={[{ value: 'metric', label: 'Metric sheets' }, { value: 'us', label: 'US sheets' }]} />
            <SelectField label="Sheet" value={chosen} onChange={(size) => change({ size })} options={[...SIZES[region].map((s) => ({ value: s.id, label: s.name === s.size ? s.name : `${s.name} · ${s.size}` })), { value: 'custom', label: 'Your own size' }]} />
            {grain && (
              <SelectField
                label={`${grain.word} of the sheet run`}
                value={plan.run}
                onChange={(run) => change({ run: run as typeof plan.run })}
                options={[
                  { value: 'best', label: 'Whichever way fits more' },
                  { value: 'long', label: 'Along the long side' },
                  { value: 'short', label: 'Along the short side' },
                ]}
              />
            )}
            {chosen === 'custom' && (
              <div className="pair">
                <LengthField label="Width" units={units} valueMm={plan.w} minMm={50} maxMm={2500} onChange={(w) => change({ w })} />
                <LengthField label="Height" units={units} valueMm={plan.h} minMm={50} maxMm={2500} onChange={(h) => change({ h })} />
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
                {[...SIZES[region], ...(chosen === 'custom' ? [own] : [])].map((s) => {
                  const r = rows.find((q) => q.id === s.id)
                  return (
                    <tr key={s.id} className={`${s.id === chosen ? 'active' : ''} ${r && !r.copies.length ? 'none' : ''}`} onClick={() => change({ size: s.id })}>
                      <td>
                        {s.name}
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
