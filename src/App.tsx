import { Suspense, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { caption, grainOf, hasGrain, isCorrugated, upright, type GrainChoice } from './dieline/grain'
import { boundsOf, computeGeometry, inkFree, isGlued, type DielineGeometry } from './dieline/geometry'
import { TEMPLATES, defaultParams } from './dieline/templates'
import { specOf } from './design/build'
import { DescribeDialog } from './design/DescribeDialog'
import { iconFor } from './design/icon'
import { Home } from './projects/Home'
import { startProject, startUp, useProjects } from './projects/store'
import { composeArtwork, fillShape, matchesBoard, sharpSide, type Placement } from './artwork/placement'
import { PrintCheck } from './check/PrintCheck'
import { SceneEditor } from './scene/SceneEditor'
import { SheetDialog } from './sheet/SheetDialog'
import { buildSvg } from './export/svg'
import { buildIllustratorScript } from './export/illustrator'
import { buildPdf } from './export/pdf'
import { safeName, saveFile, showInFolder } from './export/save'
import { findTemplate, isDark, useStore, type Finish, type Look } from './store'
import type { LoadedArtwork } from './artwork/load'
import { captureImage } from './three/camera'
import Viewer from './three/Viewer'
import { ExportDialog, MovesPanel, pickMusic, RecordingOverlay, Timeline, VideoPanel } from './video/Studio'
import { ASPECTS, useVideo } from './video/store'
import { BOARD } from './three/textures'
import { ArtworkDrop } from './ui/ArtworkDrop'
import { ArtworkPlacement } from './ui/ArtworkPlacement'
import DielineView from './ui/DielineView'
import { Finishes } from './ui/Finishes'
import { PaperField } from './ui/PaperField'
import { Stickers } from './ui/Stickers'
import { LengthField, Section, Segmented, SelectField } from './ui/fields'
import { ShapeIcon } from './ui/icons'
import { LightAndBackground } from './ui/LightAndBackground'
import { TopBar } from './ui/TopBar'
import { ViewerOverlay } from './ui/ViewerOverlay'

const fmt = (n: number) => String(Math.round(n * 10) / 10)

export default function App() {
  const screen = useProjects((s) => s.screen)
  const scene = useStore((s) => s.scene !== null)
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
      {screen === 'editor' && (scene ? <SceneEditor /> : <Editor />)}
      <DescribeDialog />
      <Toast />
    </>
  )
}

/** Which way the grain or flutes should run, with what that means for this shape. */
function GrainField({ geom, choice, paper, onChange }: { geom: DielineGeometry; choice: GrainChoice; paper: string; onChange: (g: GrainChoice) => void }) {
  const waves = isCorrugated(geom.dieline, paper)
  const walls = useMemo(() => upright(geom.dieline), [geom])
  const on = walls ? 'the box' : 'the template'
  const [first, second] = walls ? ['Up and down', 'Around'] : ['Down', 'Across']
  // Corrugated board stands up by default. For thin board nothing is marked by default, so 'auto' means different things.
  const value = waves ? (choice === 'up' ? 'auto' : choice) : choice === 'free' ? 'auto' : choice
  const share = Math.round((walls?.share ?? 0) * 100)
  const lying = waves && value === 'around' && walls
  const hint = waves
    ? value === 'free'
      ? 'No direction is marked, so tell the printer if the box has to carry weight.'
      : !walls
        ? 'An arrow on the template shows the direction, and Sheet layout keeps to it.'
        : lying
          ? 'Most of the flutes would lie on their side. That makes a box much easier to crush.'
          : share > 95
            ? 'The flutes stand upright in every wall, which resists crushing best.'
            : `The flutes stand upright in about ${share}% of the walls. That is the most this shape allows.`
    : value === 'auto'
      ? 'For thin board, printers want different directions. Ask yours, then choose it here to mark it on the template.'
      : 'An arrow on the template shows the direction, and Sheet layout keeps to it.'
  return (
    <>
      <SelectField
        label={caption({ axis: 'y', word: waves ? 'Flutes' : 'Grain' })}
        value={value}
        onChange={(v) => onChange(v as GrainChoice)}
        options={
          waves
            ? [{ value: 'auto', label: `${first} ${on}${walls ? ' (strongest)' : ''}` }, { value: 'around', label: `${second} ${on}` }, { value: 'free', label: 'Leave it to the printer' }]
            : [{ value: 'auto', label: 'Leave it to the printer' }, { value: 'up', label: `${first} ${on}` }, { value: 'around', label: `${second} ${on}` }]
        }
      />
      <p className={lying ? 'small caution' : 'muted small'}>{hint}</p>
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
  const bare = useMemo(() => (s.glueFree ? inkFree(geom, s.bleed, s.glueInk) : []), [geom, s.glueFree, s.bleed, s.glueInk])
  const grain = useMemo(() => grainOf(geom.dieline, s.grain, s.paper), [geom, s.grain, s.paper])
  const problems = broken ? [broken] : (geom.dieline.problems ?? [])

  const title = useMemo(() => {
    const p = params
    const flat = `${fmt(geom.flat.width)} × ${fmt(geom.flat.height)} mm`
    const dims = design
      ? `flat size ${flat}`
      : geom.dieline.mode === 'wrap'
        ? `label ${flat} for Ø${fmt(Number(p.diameter))} mm ${p.container}`
        : `${fmt(Number(p.length))} × ${fmt(Number(p.width))} × ${fmt(Number(p.height))} mm ${{ inside: 'inside', outside: 'outside' }[String(p.sizing)] ?? 'crease to crease'} · board ${fmt(Number(p.thickness))} mm`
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
      if (kind === 'jsx') path = await saveFile(`${fileBase}.jsx`, buildIllustratorScript(geom, title, bare, grain))
      if (kind === 'svg')
        path = await saveFile(`${fileBase}.svg`, buildSvg(geom, { forExport: true, title, grain, bare: { areas: bare, board: '#ffffff' } }))
      if (kind === 'pdf') path = await saveFile(`${fileBase}.pdf`, buildPdf(geom, title, { bare, grain }))
      if (kind === 'print' && s.artwork) {
        const board = (s.look === 'kraft' ? BOARD.kraft : BOARD.white).outside
        path = await saveFile(`${fileBase}_artwork.pdf`, buildPdf(geom, title, { bare, grain, art: composeArtwork(s.artwork.canvas, s.placement, geom.doc, s.look === 'kraft' ? board : '#ffffff', sharpSide(s.artwork, s.placement, geom.doc)) }))
      }
      if (kind === 'png3d') path = await saveFile(`${fileBase}_mockup.png`, await captureImage(2))
      if (path) s.notify(`Saved ${path.split(/[\\/]/).pop()}`, 'ok', path.includes('\\') || path.includes('/') ? path : undefined)
    } catch (err) {
      s.notify(`Could not save: ${(err as Error).message}`, 'error')
    }
  }

  return (
    <div className={`app ${inStudio ? 'video' : ''}`}>
      <TopBar
        views={[
          { value: 'split', label: 'Side by side' },
          { value: 'dieline', label: 'Dieline' },
          { value: '3d', label: '3D' },
          { value: 'video', label: 'Video' },
        ]}
      />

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
              {geom.dieline.real && (
                <>
                  <br />
                  Inside: <strong>{geom.dieline.real.inside.map(fmt).join(' × ')} mm</strong>
                  <br />
                  Outside: <strong>{geom.dieline.real.outside.map(fmt).join(' × ')} mm</strong>
                </>
              )}
            </div>
          </Section>

          <Section title="Print settings">
            <LengthField label="Bleed" units={s.units} valueMm={s.bleed} minMm={0} maxMm={10} onChange={(bleed) => s.set({ bleed })} help="Artwork must extend this far past the cut line." />
            <LengthField label="Safe zone" units={s.units} valueMm={s.safe} minMm={0} maxMm={15} onChange={(safe) => s.set({ safe })} help="Keep text and logos inside this margin." />
            {isGlued(geom) && (
              <>
                <label className="check">
                  <input type="checkbox" checked={s.glueFree} onChange={(e) => s.set({ glueFree: e.target.checked })} />
                  Keep glue areas free of ink
                </label>
                {s.glueFree && <LengthField label="Ink past the fold" units={s.units} valueMm={s.glueInk} minMm={0} maxMm={10} onChange={(glueInk) => s.set({ glueInk })} help="A little ink runs on round the fold, so that no white line shows at the corner." />}
              </>
            )}
            {hasGrain(geom.dieline) && <GrainField geom={geom} choice={s.grain} paper={s.paper} onChange={(grain) => s.set({ grain })} />}
          </Section>
        </aside>
      )}

      <main className={`stage view-${s.view}`} style={{ '--ar': ASPECTS[aspect].ratio } as CSSProperties}>
        {(s.view === 'split' || s.view === 'dieline') && (
          <div className="pane">
            <DielineView geom={geom} bare={bare} grain={grain} />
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
            <ViewerOverlay foldable={foldable && !inStudio} hint={inStudio ? null : 'Drag to rotate · right-drag to pan · scroll to zoom'} onSnapshot={() => exportFile('png3d')} />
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
            <PaperField />
            <LightAndBackground />
          </Section>

          <Finishes geom={geom} step={4} />
          <Stickers geom={geom} step={5} />
          <PrintCheck geom={geom} step={6} />

          <Section step={7} title="Sheet layout">
            <p className="muted small">See how many copies fit on a printing sheet and how many sheets to order.</p>
            <button className="btn wide" onClick={() => setPlanning(true)}>
              Plan a printing sheet
            </button>
          </Section>
        </aside>
      )}

      <ExportDialog />
      {planning && <SheetDialog geom={geom} bare={bare} grain={grain} name={name || template.name} onClose={() => setPlanning(false)} />}
    </div>
  )
}

/** Another shape is another packaging, so what was open stays safe on the home screen. */
async function switchShape(id: string) {
  const { current, status } = useProjects.getState()
  await startProject(id)
  if (current && status !== 'new') useStore.getState().notify(`Started a new packaging. "${current.name}" is on the home screen.`, 'ok')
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
