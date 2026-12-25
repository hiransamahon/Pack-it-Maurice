import { Suspense, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { boundsOf, computeGeometry, type DielineGeometry } from './dieline/geometry'
import { TEMPLATES, defaultParams } from './dieline/templates'
import { specOf } from './design/build'
import { DescribeDialog } from './design/DescribeDialog'
import { iconFor } from './design/icon'
import { Home, ProjectName } from './projects/Home'
import { goHome, startProject, startUp, useProjects } from './projects/store'
import { ACCEPTED, loadArtwork } from './artwork/load'
import { composeArtwork, fillShape, matchesBoard, sharpSide, type Placement } from './artwork/placement'
import { PrintCheck } from './check/PrintCheck'
import { SheetDialog } from './sheet/SheetDialog'
import { buildSvg } from './export/svg'
import { buildIllustratorScript } from './export/illustrator'
import { buildPdf } from './export/pdf'
import { safeName, saveFile, showInFolder } from './export/save'
import { findTemplate, isDark, useStore, type Finish, type Lighting, type Look, type Relief, type Units, type ViewMode } from './store'
import type { LoadedArtwork } from './artwork/load'
import { captureImage, viewerApi } from './three/camera'
import { FOILS } from './three/finish'
import { LIGHTING } from './three/Lights'
import Viewer from './three/Viewer'
import { ExportDialog, MovesPanel, pickMusic, RecordingOverlay, Timeline, VideoPanel } from './video/Studio'
import { ASPECTS, useVideo } from './video/store'
import { BOARD } from './three/textures'
import { ArtworkPlacement } from './ui/ArtworkPlacement'
import DielineView from './ui/DielineView'
import { LengthField, Section, Segmented, SelectField } from './ui/fields'
import { Logo, ShapeIcon } from './ui/icons'

const BACKDROPS: [string, string][] = [
  ['#eef5fc', 'Pale blue'],
  ['#ffffff', 'White'],
  ['#cfe5fc', 'Sky'],
  ['#037ef3', 'Bright blue'],
  ['#f4ece1', 'Cream'],
  ['#f9dfe3', 'Blush'],
  ['#dcecdf', 'Sage'],
  ['#1b232c', 'Charcoal'],
  ['transparent', 'Transparent (for saving PNG images)'],
]

const fmt = (n: number) => String(Math.round(n * 10) / 10)

export default function App() {
  const screen = useProjects((s) => s.screen)
  useEffect(() => {
    void startUp()
  }, [])

  // A file dropped outside a drop zone must never replace the app's page.
  useEffect(() => {
    const over = (e: DragEvent) => e.preventDefault()
    const drop = (e: DragEvent) => {
      e.preventDefault()
      const file = e.dataTransfer?.files?.[0]
      if (file?.type.startsWith('audio/') && useStore.getState().view === 'video') pickMusic(file)
    }
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [])

  return (
    <>
      {screen === 'home' && <Home />}
      {screen === 'editor' && <Editor />}
      <DescribeDialog />
      <Toast />
    </>
  )
}

function Editor() {
  const s = useStore()
  const name = useProjects((p) => p.current?.name)
  const template = findTemplate(s.templateId, s.designs) ?? TEMPLATES[0]
  const params = s.params[template.id] ?? defaultParams(template)
  const design = s.designs.find((d) => d.id === template.id)
  const spec = design ? specOf(design) : null

  // While she types a size that can't work, keep showing the last version that did.
  const last = useRef<{ id: string; geom: DielineGeometry } | null>(null)
  const { geom, broken } = useMemo(() => {
    try {
      const made = computeGeometry(template.build(params), s.bleed, s.safe)
      last.current = { id: template.id, geom: made }
      return { geom: made, broken: null }
    } catch (err) {
      const fallback = last.current?.id === template.id ? last.current.geom : computeGeometry(TEMPLATES[0].build(defaultParams(TEMPLATES[0])), s.bleed, s.safe)
      return { geom: fallback, broken: (err as Error).message }
    }
  }, [template, params, s.bleed, s.safe])
  const problems = broken ? [broken] : (geom.dieline.problems ?? [])

  const title = useMemo(() => {
    const p = params
    const flat = `${fmt(geom.flat.width)} × ${fmt(geom.flat.height)} mm`
    const dims = design
      ? `flat size ${flat}`
      : geom.dieline.mode === 'wrap'
        ? `label ${flat} for Ø${fmt(Number(p.diameter))} mm ${p.container}`
        : `${fmt(Number(p.length))} × ${fmt(Number(p.width))} × ${fmt(Number(p.height))} mm`
    return `${name || template.name} · ${dims} · bleed ${s.bleed} mm`
  }, [name, template, params, design, geom, s.bleed])

  const fileBase = useMemo(() => {
    const p = params
    const dims =
      design || geom.dieline.mode === 'wrap'
        ? `${Math.round(geom.flat.width)}x${Math.round(geom.flat.height)}`
        : `${Math.round(Number(p.length))}x${Math.round(Number(p.width))}x${Math.round(Number(p.height))}`
    return `${safeName(name || template.name) || 'design'}_${dims}`
  }, [name, template, params, design, geom])

  const docW = geom.doc.maxX - geom.doc.minX
  const docH = geom.doc.maxY - geom.doc.minY
  const inStudio = s.view === 'video'
  const [planning, setPlanning] = useState(false)
  const aspect = useVideo((v) => v.aspect)
  const foldable = geom.dieline.mode === 'fold'

  /** A picture that isn't the template's shape is laid over the whole box instead of being squashed to fit. */
  const placeNew = (art: LoadedArtwork): Placement | null => {
    if (matchesBoard(art, geom.doc)) return null
    const b = boundsOf(geom.bleed)
    return fillShape(art, { width: b.maxX - b.minX, height: b.maxY - b.minY })
  }

  const exportFile = async (kind: 'jsx' | 'svg' | 'pdf' | 'print' | 'png3d') => {
    try {
      let path: string | null = null
      if (kind === 'jsx') path = await saveFile(`${fileBase}.jsx`, buildIllustratorScript(geom, title))
      if (kind === 'svg')
        path = await saveFile(`${fileBase}.svg`, buildSvg(geom, { forExport: true, title }))
      if (kind === 'pdf') path = await saveFile(`${fileBase}.pdf`, buildPdf(geom, title))
      if (kind === 'print' && s.artwork) {
        const board = (s.look === 'kraft' ? BOARD.kraft : BOARD.white).outside
        path = await saveFile(`${fileBase}_artwork.pdf`, buildPdf(geom, title, composeArtwork(s.artwork.canvas, s.placement, geom.doc, s.look === 'kraft' ? board : '#ffffff', sharpSide(s.artwork, s.placement, geom.doc))))
      }
      if (kind === 'png3d') path = await saveFile(`${fileBase}_mockup.png`, await captureImage(2))
      if (path) s.notify(`Saved ${path.split(/[\\/]/).pop()}`, 'ok', path.includes('\\') || path.includes('/') ? path : undefined)
    } catch (err) {
      s.notify(`Could not save: ${(err as Error).message}`, 'error')
    }
  }

  return (
    <div className={`app ${inStudio ? 'video' : ''}`}>
      <header className="topbar">
        <button className="brand" onClick={goHome} title="Back to all your packaging">
          <Logo />
          <span className="name">
            Pack it <em>Maurice</em>
          </span>
          <span className="to-home">Home</span>
        </button>
        <Segmented<ViewMode>
          value={s.view}
          onChange={(view) => s.set({ view })}
          options={[
            { value: 'split', label: 'Side by side' },
            { value: 'dieline', label: 'Dieline' },
            { value: '3d', label: '3D' },
            { value: 'video', label: 'Video' },
          ]}
        />
        <ProjectName />
        <div className="topbar-right">
          <Segmented<Units>
            small
            value={s.units}
            onChange={(units) => s.set({ units })}
            options={[
              { value: 'mm', label: 'mm' },
              { value: 'in', label: 'in' },
            ]}
          />
        </div>
      </header>

      {inStudio ? (
        <MovesPanel foldable={foldable} />
      ) : (
        <aside className="panel left">
          <Section title="Shape">
            <div className="shapes">
              {TEMPLATES.map((t) => (
                <button
                  key={t.id}
                  className={`shape ${t.id === template.id ? 'active' : ''}`}
                  onClick={() => t.id !== template.id && switchShape(t.id)}
                  title={t.description}
                >
                  <ShapeIcon id={t.id} />
                  <span>{t.name}</span>
                </button>
              ))}
              {spec && (
                <button className="shape active" title={spec.about}>
                  <ShapeIcon id={iconFor(spec)} />
                  <span>{spec.name}</span>
                </button>
              )}
            </div>
            <p className="muted small">{template.description}</p>
            <button className="btn wide idea" onClick={() => s.setIdea({ mode: 'new' })}>
              Describe or sketch your own
            </button>
          </Section>

          {spec && (
            <Section title="Your design">
              {problems.length > 0 && (
                <div className="reading warn">
                  <b>Check this before printing</b>
                  <ul>
                    {problems.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </div>
              )}
              {spec.tips.length > 0 && (
                <ul className="tips">
                  {spec.tips.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              )}
              <button className="btn wide" onClick={() => s.setIdea({ mode: 'change' })}>
                Change with Claude
              </button>
            </Section>
          )}

          <Section
            title="Size"
            aside={
              <button className="link" onClick={s.resetParams}>
                Reset
              </button>
            }
          >
            {template.params.map((d) =>
              d.type === 'length' ? (
                <LengthField
                  key={d.key}
                  label={d.label}
                  help={d.help}
                  units={s.units}
                  valueMm={Number(params[d.key])}
                  minMm={d.min}
                  maxMm={d.max}
                  onChange={(v) => s.setParam(d.key, v)}
                />
              ) : (
                <SelectField
                  key={d.key}
                  label={d.label}
                  value={String(params[d.key])}
                  options={d.options}
                  onChange={(v) => s.setParam(d.key, v)}
                />
              ),
            )}
            <div className="flat-size">
              Flat sheet: <strong>{fmt(geom.flat.width)} × {fmt(geom.flat.height)} mm</strong>
            </div>
          </Section>

          <Section title="Print settings">
            <LengthField label="Bleed" units={s.units} valueMm={s.bleed} minMm={0} maxMm={10} onChange={(bleed) => s.set({ bleed })} help="Artwork must extend this far past the cut line." />
            <LengthField label="Safe zone" units={s.units} valueMm={s.safe} minMm={0} maxMm={15} onChange={(safe) => s.set({ safe })} help="Keep text and logos inside this margin." />
          </Section>
        </aside>
      )}

      <main className={`stage view-${s.view}`} style={{ '--ar': ASPECTS[aspect].ratio } as CSSProperties}>
        {(s.view === 'split' || s.view === 'dieline') && (
          <div className="pane">
            <DielineView geom={geom} />
          </div>
        )}
        {s.view !== 'dieline' && (
          <div
            className={`pane viewer ${s.backdrop === 'transparent' ? 'backdrop-transparent' : ''} ${isDark(s.backdrop) ? 'dark' : ''}`}
            style={s.backdrop === 'transparent' ? undefined : { background: s.backdrop }}
          >
            <Suspense fallback={<div className="loading">Loading 3D…</div>}>
              <Viewer geom={geom} />
            </Suspense>
            <ViewerOverlay foldable={foldable && !inStudio} hint={!inStudio} onSnapshot={() => exportFile('png3d')} />
            {inStudio && <RecordingOverlay />}
          </div>
        )}
      </main>

      {inStudio ? (
        <>
          <Timeline />
          <VideoPanel baseName={fileBase} />
        </>
      ) : (
        <aside className="panel right">
          <Section step={1} title="Get the template">
            <p className="muted small">Open it in Illustrator and design on the <b>Artwork</b> layer.</p>
            <button className="btn primary wide" onClick={() => exportFile('jsx')}>
              Illustrator script (.jsx)
            </button>
            <div className="row">
              <button className="btn wide" onClick={() => exportFile('pdf')}>
                PDF
              </button>
              <button className="btn wide" onClick={() => exportFile('svg')}>
                SVG
              </button>
            </div>
            <details className="howto">
              <summary>How do I open the .jsx in Illustrator?</summary>
              <ol>
                <li>In Illustrator choose <b>File › Scripts › Other Script…</b></li>
                <li>Pick the .jsx file you just saved.</li>
                <li>A new document opens with locked layers: Cut, Fold, Bleed, Safe zone, Glue and Panel names. Cut and Fold use the <i>CutContour</i> and <i>Crease</i> spot colours printers expect.</li>
                <li>Design on the <b>Artwork</b> layer, letting backgrounds run to the green bleed line.</li>
              </ol>
            </details>
          </Section>

          <Section step={2} title="Add your artwork">
            <ArtworkDrop
              value={s.artwork}
              onChange={s.setArtwork}
              whole
              title="Drop artwork here"
              hint="PDF, PNG, JPG or AI · any picture works, or export from the template"
              added="Artwork added"
              place={placeNew}
              docW={docW}
              docH={docH}
            />
            <ArtworkPlacement geom={geom} onPrintPdf={() => exportFile('print')} />
          </Section>

          <Section step={3} title="Make it look real">
            <SelectField
              label={s.artwork ? 'Board (shows where there is no artwork)' : 'Board'}
              value={s.artwork && s.look === 'names' ? 'white' : s.look}
              onChange={(v) => s.set({ look: v as Look })}
              options={[
                ...(s.artwork ? [] : [{ value: 'names', label: 'White with panel names' }]),
                { value: 'white', label: 'Plain white board' },
                { value: 'kraft', label: 'Kraft / brown board' },
              ]}
            />
            <div className="field">
              <span className="field-label">Finish</span>
              <Segmented<Finish>
                fill
                value={s.finish}
                onChange={(finish) => s.set({ finish })}
                options={[
                  { value: 'matte', label: 'Matte' },
                  { value: 'satin', label: 'Satin' },
                  { value: 'gloss', label: 'Gloss' },
                  { value: 'metallic', label: 'Metallic', title: 'Artwork printed on silver board: white areas shine silver' },
                ]}
              />
            </div>
            <SelectField
              label="Lighting"
              value={s.lighting}
              onChange={(v) => s.set({ lighting: v as Lighting })}
              options={(Object.keys(LIGHTING) as Lighting[]).map((k) => ({ value: k, label: `${LIGHTING[k].name}: ${LIGHTING[k].hint.toLowerCase()}` }))}
            />
            <div className="field">
              <span className="field-label">Background</span>
              <div className="swatches">
                {BACKDROPS.map(([color, name]) => (
                  <button
                    key={color}
                    className={`swatch ${color === 'transparent' ? 'sw-transparent' : ''} ${s.backdrop === color ? 'active' : ''}`}
                    style={color === 'transparent' ? undefined : { background: color }}
                    title={name}
                    aria-label={name}
                    onClick={() => s.set({ backdrop: color })}
                  />
                ))}
                <label
                  className={`swatch custom ${BACKDROPS.some(([c]) => c === s.backdrop) ? '' : 'active'}`}
                  style={BACKDROPS.some(([c]) => c === s.backdrop) ? undefined : { background: s.backdrop }}
                  title="Choose your own colour"
                >
                  {BACKDROPS.some(([c]) => c === s.backdrop) && '+'}
                  <input
                    type="color"
                    aria-label="Choose your own background colour"
                    value={s.backdrop === 'transparent' ? '#ffffff' : s.backdrop}
                    onChange={(e) => s.set({ backdrop: e.target.value })}
                  />
                </label>
              </div>
            </div>
          </Section>

          <Section step={4} title="Foil and embossing">
            <p className="muted small">
              Optional. In Illustrator, draw the special areas in solid black on the <b>Foil</b> layer, then export that layer on its own.
            </p>
            <ArtworkDrop
              value={s.foilMask}
              onChange={s.setFoilMask}
              compact
              title="Drop foil layer here"
              hint="Black areas get the effect"
              added="Special finish added"
              docW={docW}
              docH={docH}
            />
            {s.foilMask && (
              <>
                <div className="field">
                  <span className="field-label">Foil</span>
                  <div className="foils">
                    {FOILS.map((f) => (
                      <button key={f.id} className={`foil ${s.foilStyle === f.id ? 'active' : ''}`} onClick={() => s.set({ foilStyle: f.id })}>
                        <i style={{ background: f.css }} />
                        {f.name}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="field">
                  <span className="field-label">Surface</span>
                  <Segmented<Relief>
                    fill
                    value={s.relief}
                    onChange={(relief) => s.set({ relief })}
                    options={[
                      { value: 'flat', label: 'Flat' },
                      { value: 'raised', label: 'Embossed', title: 'Raised' },
                      { value: 'pressed', label: 'Debossed', title: 'Pressed in' },
                    ]}
                  />
                </div>
              </>
            )}
          </Section>
          <PrintCheck geom={geom} step={5} />

          <Section step={6} title="Sheet layout">
            <p className="muted small">See how many copies fit on a printing sheet and how many sheets to order.</p>
            <button className="btn wide" onClick={() => setPlanning(true)}>
              Plan a printing sheet
            </button>
          </Section>
        </aside>
      )}

      <ExportDialog />
      {planning && <SheetDialog geom={geom} name={name || template.name} onClose={() => setPlanning(false)} />}
    </div>
  )
}

/** Another shape is another packaging, so what was open stays safe on the home screen. */
async function switchShape(id: string) {
  const { current, status } = useProjects.getState()
  await startProject(id)
  if (current && status !== 'new') useStore.getState().notify(`Started a new packaging. "${current.name}" is on the home screen.`, 'ok')
}

function ViewerOverlay({ foldable, hint, onSnapshot }: { foldable: boolean; hint: boolean; onSnapshot: () => void }) {
  const fold = useStore((s) => s.fold)
  const playing = useStore((s) => s.playing)
  const set = useStore((s) => s.set)
  return (
    <>
      <div className="viewer-tools">
        <button className="btn small" onClick={() => viewerApi.resetView?.()} title="Put the camera back">
          Reset view
        </button>
        <button className="btn small primary" onClick={onSnapshot} title="Save a high-resolution PNG of this view">
          Save image
        </button>
      </div>
      {foldable && (
        <div className="fold-bar">
          <button
            className="btn small"
            onClick={() => set({ fold: fold >= 0.999 ? 0 : fold, playing: !playing })}
          >
            {playing ? 'Pause' : 'Play fold'}
          </button>
          <span className="small muted">Flat</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.001}
            value={fold}
            onChange={(e) => set({ fold: Number(e.target.value), playing: false })}
          />
          <span className="small muted">Folded</span>
        </div>
      )}
      {hint && <div className="viewer-hint small">Drag to rotate · right-drag to pan · scroll to zoom</div>}
    </>
  )
}

function ArtworkDrop(props: {
  value: LoadedArtwork | null
  onChange: (a: LoadedArtwork | null, placement?: Placement | null) => void
  /** Works out where a new picture should lie. */
  place?: (a: LoadedArtwork) => Placement | null
  title: string
  hint: string
  added: string
  docW: number
  docH: number
  compact?: boolean
  /** Also accept files dropped anywhere else in the window. */
  whole?: boolean
}) {
  const { value: artwork, onChange, docW, docH, whole } = props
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

function Toast() {
  const toast = useStore((s) => s.toast)
  const set = useStore((s) => s.set)
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => set({ toast: null }), toast.tone === 'ok' ? 3500 : 9000)
    return () => clearTimeout(t)
  }, [toast, set])
  if (!toast) return null
  return (
    <div className={`toast ${toast.tone}`}>
      <span>{toast.text}</span>
      {toast.path && window.packit && (
        <button className="link" onClick={() => showInFolder(toast.path!)}>
          Show in folder
        </button>
      )}
      <button className="close" onClick={() => set({ toast: null })} aria-label="Close">
        ×
      </button>
    </div>
  )
}
