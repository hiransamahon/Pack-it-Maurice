import { fillShape, fitShape, onBoard, tidyAngle } from '../artwork/placement'
import type { DielineGeometry } from '../dieline/geometry'
import { boundsOf } from '../dieline/geometry'
import { useStore } from '../store'
import { canUndo, place, undoPlacement } from './ArtworkHandles'
import { AngleField, LengthField } from './fields'
import { LockIcon } from './icons'

/** Exact size and angle of the artwork, for when the handles aren't precise enough. */
export function ArtworkPlacement({ geom, onPrintPdf }: { geom: DielineGeometry; onPrintPdf: () => void }) {
  const { artwork, placement, unlocked, units, view, set } = useStore()
  if (!artwork) return null
  const p = onBoard(placement, geom.doc)
  const b = boundsOf(geom.bleed)
  const area = { width: b.maxX - b.minX, height: b.maxY - b.minY }
  const put = (next: Partial<typeof p>) => place('artwork', { ...p, ...next }, geom.doc)
  return (
    <>
      <button
        className={`btn wide ${unlocked ? 'primary' : ''}`}
        onClick={() => set({ unlocked: !unlocked, held: null, showArtworkOn2D: true, ...(!unlocked && view !== 'dieline' ? { view: 'split' as const } : {}) })}
      >
        <LockIcon open={unlocked} />
        {unlocked ? 'Lock artwork' : 'Unlock to move, resize or turn'}
      </button>
      {unlocked && (
        <div className="placing">
          <div className="pair">
            <LengthField label="Width" units={units} valueMm={p.w} minMm={5} maxMm={5000} onChange={(w) => put({ w, h: (p.h * w) / p.w })} />
            <LengthField label="Height" units={units} valueMm={p.h} minMm={5} maxMm={5000} onChange={(h) => put({ h, w: (p.w * h) / p.h })} />
          </div>
          <AngleField label="Angle" value={p.angle} onChange={(angle) => put({ angle: tidyAngle(angle) })} />
          <div className="quick">
            <button className="btn small" onClick={() => put(fillShape(artwork, area, p.angle))} title="Cover the whole box, keeping the picture's proportions">
              Fill
            </button>
            <button className="btn small" onClick={() => put(fitShape(artwork, area, p.angle))} title="Show the whole picture, keeping its proportions">
              Fit
            </button>
            <button className="btn small" onClick={() => put({ x: 0, y: 0 })}>
              Centre
            </button>
            <button className="btn small" disabled={!canUndo()} onClick={() => undoPlacement('artwork')}>
              Undo
            </button>
          </div>
        </div>
      )}
      <button className="btn wide print-pdf" onClick={onPrintPdf} title="Your artwork with the cut and fold lines on top, at real size">
        Save PDF with artwork
      </button>
    </>
  )
}
