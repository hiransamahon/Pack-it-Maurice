import { useMemo, useState } from 'react'
import type { DielineGeometry } from '../dieline/geometry'
import { useStore, type FoilStyle, type Relief } from '../store'
import { alike, palette } from '../surface/compose'
import { effectSlot, type Effect } from '../surface/types'
import { FOILS } from '../three/finish'
import { ArtworkDrop } from './ArtworkDrop'
import { Section, Segmented, SliderField } from './fields'

const STARTERS: { name: string; hint: string; look: string; foil: FoilStyle; relief: Relief }[] = [
  { name: 'Foil', hint: 'Shiny gold, silver, rose, copper or holographic', look: 'foil', foil: 'gold', relief: 'flat' },
  { name: 'Spot gloss', hint: 'Glossy on part of a matte box', look: 'gloss', foil: 'spot', relief: 'flat' },
  { name: 'Emboss', hint: 'Raised from the board', look: 'raised', foil: 'none', relief: 'raised' },
  { name: 'Deboss', hint: 'Pressed into the board', look: 'pressed', foil: 'none', relief: 'pressed' },
]
const MOST = 6

const title = (e: Effect) => {
  const foil = e.foil === 'none' ? '' : FOILS.find((f) => f.id === e.foil)!.name + (['spot', 'dull', 'holo'].includes(e.foil) ? '' : ' foil')
  const relief = { flat: '', raised: 'Embossed', pressed: 'Debossed' }[e.relief]
  return [foil, foil ? relief.toLowerCase() : relief].filter(Boolean).join(', ') || 'No effect yet'
}

/** Foil, spot gloss and embossing. Several can be used at once, each on its own part of the artwork. */
export function Finishes({ geom, step }: { geom: DielineGeometry; step: number }) {
  const { effects, artwork, finish, picking, set, setEffect, removeEffect } = useStore()
  const [open, setOpen] = useState<string | null>(null)
  const colours = useMemo(() => (artwork ? palette(artwork) : []), [artwork])

  const add = (s: (typeof STARTERS)[number]) => {
    const id = Math.random().toString(36).slice(2, 8)
    // The most used colour is usually the background, so start with the next one that isn't taken yet.
    const now = useStore.getState().effects
    const taken = now.map((e) => e.colour)
    const colour = [...colours.slice(1), ...colours].find((c) => !taken.includes(c)) ?? '#000000'
    set({ effects: [...now, { id, foil: s.foil, relief: s.relief, from: artwork ? 'colour' : 'file', colour, reach: 18 }], ...(s.foil === 'spot' && finish === 'gloss' ? { finish: 'matte' as const } : {}) })
    setOpen(id)
  }

  return (
    <Section step={step} title="Shine, foil and embossing">
      <p className="muted small">Add an effect, then choose which colour of your artwork gets it.</p>
      <div className="starters">
        {STARTERS.map((s) => (
          <button key={s.name} className="starter" aria-label={`Add ${s.name.toLowerCase()}`} title={s.hint} disabled={effects.length >= MOST} onClick={() => add(s)}>
            <i aria-hidden className={s.look}>M</i>
            {s.name}
          </button>
        ))}
      </div>
      {effects.map((e) => (
        <div key={e.id} className={`effect ${open === e.id ? 'open' : ''}`}>
          <header>
            <button className="name" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? null : e.id)}>
              <i style={{ background: e.foil === 'none' ? (e.from === 'colour' ? e.colour : '#dfe7ee') : FOILS.find((f) => f.id === e.foil)!.css }} />
              {title(e)}
            </button>
            <button className="close" aria-label={`Remove ${title(e)}`} title="Remove" onClick={() => removeEffect(e.id)}>
              ×
            </button>
          </header>
          {open === e.id && <EffectForm effect={e} colours={colours} geom={geom} picking={picking === e.id} onChange={(patch) => setEffect(e.id, patch)} />}
        </div>
      ))}
    </Section>
  )
}

function EffectForm({ effect: e, colours, geom, picking, onChange }: { effect: Effect; colours: string[]; geom: DielineGeometry; picking: boolean; onChange: (patch: Partial<Effect>) => void }) {
  const { artwork, pictures, view, set, setPicture } = useStore()
  const slot = effectSlot(e.id)
  const { doc } = geom
  const swatches = e.from !== 'colour' ? colours : [e.colour, ...colours.filter((c) => !alike(c, e.colour))]
  return (
    <div className="body">
      <div className="field">
        <span className="field-label">Shine</span>
        <div className="foils">
          {FOILS.map((f) => (
            <button key={f.id} className={`foil ${e.foil === f.id ? 'active' : ''}`} onClick={() => onChange({ foil: f.id })}>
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
          value={e.relief}
          onChange={(relief) => onChange({ relief })}
          options={[
            { value: 'flat', label: 'Flat' },
            { value: 'raised', label: 'Embossed', title: 'Raised' },
            { value: 'pressed', label: 'Debossed', title: 'Pressed in' },
          ]}
        />
      </div>
      <div className="field">
        <span className="field-label">Where</span>
        <Segmented<Effect['from']>
          fill
          value={e.from}
          onChange={(from) => onChange({ from })}
          options={[
            { value: 'colour', label: 'A colour' },
            { value: 'file', label: 'A separate layer' },
          ]}
        />
      </div>
      {e.from === 'file' ? (
        <>
          <p className="muted small">In Illustrator, draw these areas in solid black on the <b>Foil</b> layer and export that layer on its own.</p>
          <ArtworkDrop compact value={pictures[slot] ?? null} onChange={(a) => setPicture(slot, a)} title="Drop the layer here" hint="Black areas get the effect" added="Effect added" docW={doc.maxX - doc.minX} docH={doc.maxY - doc.minY} />
        </>
      ) : !artwork ? (
        <p className="muted small">Add your artwork first, or use a separate layer.</p>
      ) : (
        <>
          <div className="swatches">
            {swatches.map((c) => (
              <button key={c} className={c === e.colour ? 'active' : ''} style={{ background: c }} aria-label={`Colour ${c}`} title={c} onClick={() => onChange({ colour: c })} />
            ))}
          </div>
          <button className={`btn wide ${picking ? 'primary' : ''}`} onClick={() => set({ picking: picking ? null : e.id, unlocked: false, held: null, showArtworkOn2D: true, ...(view === '3d' ? { view: 'split' as const } : {}) })}>
            {picking ? 'Tap a colour on the dieline…' : 'Pick a colour from the dieline'}
          </button>
          <SliderField label="Similar colours" value={e.reach} min={2} max={60} onChange={(reach) => onChange({ reach })} low="Only this one" high="Many" />
        </>
      )}
    </div>
  )
}
