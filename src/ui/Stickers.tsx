import type { LoadedArtwork } from '../artwork/load'
import { tidyAngle } from '../artwork/placement'
import { boundsOf, type DielineGeometry } from '../dieline/geometry'
import { useStore } from '../store'
import { stickerSlot, type Sticker, type StickerMaterial, type StickerShape } from '../surface/types'
import { ArtworkDrop } from './ArtworkDrop'
import { place } from './ArtworkHandles'
import { AngleField, LengthField, Section, Segmented, SelectField } from './fields'

const MATERIALS: { value: StickerMaterial; label: string }[] = [
  { value: 'paper', label: 'Matte paper' },
  { value: 'gloss', label: 'Glossy paper' },
  { value: 'clear', label: 'Clear film' },
  { value: 'kraft', label: 'Kraft paper' },
  { value: 'gold', label: 'Gold foil' },
  { value: 'silver', label: 'Silver foil' },
]

/** The middle of the front, and how much room there is. Measured from the middle of the artboard, like placements. */
function front(geom: DielineGeometry) {
  const walls = geom.dieline.panels.filter((p) => p.kind === 'wall')
  const p = walls.find((q) => q.id === 'front') ?? walls.find((q) => /front/i.test(q.name)) ?? walls[0] ?? geom.dieline.panels[0]
  const b = boundsOf([p.poly])
  const at = p.labelAt ?? [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2]
  const { doc } = geom
  // A label that goes all the way round is much wider than what can be seen of it.
  const around = geom.dieline.round || geom.dieline.wrap ? 3 : 1
  return { x: at[0] - (doc.minX + doc.maxX) / 2, y: at[1] - (doc.minY + doc.maxY) / 2, w: (b.maxX - b.minX) / around, h: b.maxY - b.minY, turn: p.labelRotate ?? 0 }
}

/** Labels that are stuck on top of the finished packaging. */
export function Stickers({ geom, step }: { geom: DielineGeometry; step: number }) {
  const { stickers, pictures, held, units, view, set, setPicture, setSticker, removeSticker } = useStore()
  const hold = (id: string | null) => set({ held: id, unlocked: false, picking: null, ...(id && view === '3d' ? { view: 'split' as const } : {}) })

  const add = (art: LoadedArtwork | null) => {
    if (!art) return
    const id = Math.random().toString(36).slice(2, 8)
    const f = front(geom)
    const k = Math.min((f.w * 0.55) / art.width, (f.h * 0.45) / art.height)
    const sticker: Sticker = { id, name: art.name.replace(/\.\w+$/, ''), shape: art.opaque ? 'rect' : 'picture', material: 'paper', placement: { x: f.x, y: f.y, w: art.width * k, h: art.height * k, angle: Math.abs(f.turn) === 180 ? 180 : 0 } }
    setPicture(stickerSlot(id), art)
    set({ stickers: [...useStore.getState().stickers, sticker] })
    hold(id)
  }

  return (
    <Section step={step} title="Stickers and labels">
      <p className="muted small">They sit on top of the finished box and aren't printed with it, so they're left out of its PDF.</p>
      <ArtworkDrop free compact value={null} onChange={add} title={stickers.length ? 'Add another sticker' : 'Drop a sticker or label here'} hint="PNG, JPG or PDF · see-through areas are cut away" added="Sticker added. Drag it into place on the dieline." />
      {stickers.map((q) => {
        const file = pictures[stickerSlot(q.id)]
        const p = q.placement
        const put = (next: Partial<typeof p>) => place(q.id, { ...p, ...next }, geom.doc)
        return (
          <div key={q.id} className={`effect ${held === q.id ? 'open' : ''}`}>
            <header>
              <button className="name" aria-expanded={held === q.id} onClick={() => hold(held === q.id ? null : q.id)}>
                {file ? <img src={file.url} alt="" /> : <i />}
                {q.name}
              </button>
              <button className="close" aria-label={`Remove ${q.name}`} title="Remove" onClick={() => removeSticker(q.id)}>
                ×
              </button>
            </header>
            {held === q.id && (
              <div className="body">
                <div className="field">
                  <span className="field-label">Shape</span>
                  <Segmented<StickerShape>
                    fill
                    value={q.shape}
                    onChange={(shape) => setSticker(q.id, { shape })}
                    options={[
                      { value: 'picture', label: 'As drawn', title: "Follows the picture's own outline" },
                      { value: 'rect', label: 'Rectangle' },
                      { value: 'round', label: 'Round' },
                    ]}
                  />
                </div>
                <SelectField label="Made of" value={q.material} options={MATERIALS} onChange={(v) => setSticker(q.id, { material: v as StickerMaterial })} />
                <div className="pair">
                  <LengthField label="Width" units={units} valueMm={p.w} minMm={3} maxMm={2000} onChange={(w) => put({ w, h: (p.h * w) / p.w })} />
                  <LengthField label="Height" units={units} valueMm={p.h} minMm={3} maxMm={2000} onChange={(h) => put({ h, w: (p.w * h) / p.h })} />
                </div>
                <AngleField label="Angle" value={p.angle} onChange={(angle) => put({ angle: tidyAngle(angle) })} />
              </div>
            )}
          </div>
        )
      })}
    </Section>
  )
}
