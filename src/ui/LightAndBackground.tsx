import { useStore, type Lighting } from '../store'
import { LIGHTING } from '../three/Lights'
import { SelectField } from './fields'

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

/** Lighting and background, for single packagings and scenes alike. */
export function LightAndBackground() {
  const s = useStore()
  const custom = !BACKDROPS.some(([c]) => c === s.backdrop)
  return (
    <>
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
          <label className={`swatch custom ${custom ? 'active' : ''}`} style={custom ? { background: s.backdrop } : undefined} title="Choose your own colour">
            {!custom && '+'}
            <input
              type="color"
              aria-label="Choose your own background colour"
              value={s.backdrop === 'transparent' ? '#ffffff' : s.backdrop}
              onChange={(e) => s.set({ backdrop: e.target.value })}
            />
          </label>
        </div>
      </div>
    </>
  )
}
