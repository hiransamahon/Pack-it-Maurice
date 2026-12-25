import { useStore } from '../store'
import { BUMP, type Paper } from '../surface/types'
import { PAPERS } from '../three/paper'
import { ArtworkDrop } from './ArtworkDrop'
import { LengthField, SelectField, SliderField } from './fields'

/** The feel of the board: its texture, and how deep that is. */
export function PaperField() {
  const { paper, paperDepth, paperSize, pictures, units, set, setPicture } = useStore()
  const own = pictures[BUMP] ?? null
  return (
    <>
      <SelectField label="Paper texture" value={paper} onChange={(v) => set({ paper: v as Paper })} options={PAPERS.map((p) => ({ value: p.id, label: p.name }))} />
      <p className="muted small under">{PAPERS.find((p) => p.id === paper)?.hint}.</p>
      {paper === 'own' && (
        <ArtworkDrop free compact value={own} onChange={(a) => setPicture(BUMP, a)} title="Drop a bump map here" hint="A black and white picture: light areas stand up" added="Your texture is on the board" />
      )}
      {(paper !== 'own' || own) && <SliderField label="Texture depth" value={paperDepth} min={0} max={100} onChange={(v) => set({ paperDepth: v })} low="Flat" high="Deep" />}
      {paper === 'own' && own && <LengthField label="Width of one repeat" units={units} valueMm={paperSize} minMm={2} maxMm={500} onChange={(v) => set({ paperSize: v })} help="How wide one copy of your picture is on the real board." />}
    </>
  )
}
