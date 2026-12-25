import { useEffect, useState, type ReactNode } from 'react'
import { fromDisplay, toDisplay, type Units } from '../store'

export function LengthField(props: {
  label: string
  valueMm: number
  minMm: number
  maxMm: number
  units: Units
  help?: string
  onChange: (mm: number) => void
}) {
  const { label, valueMm, minMm, maxMm, units, help, onChange } = props
  const [text, setText] = useState(String(toDisplay(valueMm, units)))
  useEffect(() => setText(String(toDisplay(valueMm, units))), [valueMm, units])

  const commit = (raw: string) => {
    const v = parseFloat(raw.replace(',', '.'))
    if (!isFinite(v)) return setText(String(toDisplay(valueMm, units)))
    const mm = Math.min(maxMm, Math.max(minMm, fromDisplay(v, units)))
    onChange(mm)
    setText(String(toDisplay(mm, units)))
  }

  return (
    <label className="field" title={help}>
      <span className="field-label">{label}</span>
      <span className="field-input">
        <input
          type="number"
          step={units === 'mm' ? 1 : 0.05}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            const v = parseFloat(e.target.value)
            const mm = fromDisplay(v, units)
            if (isFinite(v) && mm >= minMm && mm <= maxMm) onChange(mm)
          }}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && commit((e.target as HTMLInputElement).value)}
        />
        <span className="unit">{units}</span>
      </span>
    </label>
  )
}

/** A whole number, such as a quantity. */
export function NumberField(props: { label: string; value: number; min: number; max: number; unit?: string; help?: string; onChange: (n: number) => void }) {
  const { label, value, min, max, unit, help, onChange } = props
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
  const commit = (raw: string) => {
    const v = Math.round(parseFloat(raw.replace(/[\s,]/g, '')))
    if (!isFinite(v)) return setText(String(value))
    const n = Math.min(max, Math.max(min, v))
    onChange(n)
    setText(String(n))
  }
  return (
    <label className="field" title={help}>
      <span className="field-label">{label}</span>
      <span className="field-input">
        <input type="number" inputMode="numeric" step={1} value={text} onChange={(e) => setText(e.target.value)} onBlur={(e) => commit(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && commit(e.currentTarget.value)} />
        {unit && <span className="unit">{unit}</span>}
      </span>
    </label>
  )
}

/** An angle in degrees, from -180 to 180. */
export function AngleField({ label, value, onChange }: { label: string; value: number; onChange: (degrees: number) => void }) {
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
  const commit = (raw: string) => {
    const v = parseFloat(raw.replace(',', '.'))
    if (isFinite(v) && v !== value) onChange(v)
    else setText(String(value))
  }
  return (
    <label className="field angle">
      <span className="field-label">{label}</span>
      <span className="field-input">
        <input type="number" step={1} value={text} onChange={(e) => setText(e.target.value)} onBlur={(e) => commit(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && commit(e.currentTarget.value)} />
        <span className="unit">°</span>
      </span>
      <input type="range" min={-180} max={180} step={1} value={value} aria-label={`${label} slider`} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  )
}

/** A slider for things that have no unit. */
export function SliderField(props: { label: string; value: number; min: number; max: number; low: string; high: string; onChange: (v: number) => void }) {
  return (
    <label className="field slider">
      <span className="field-label">{props.label}</span>
      <input type="range" min={props.min} max={props.max} step={1} value={props.value} onChange={(e) => props.onChange(Number(e.target.value))} />
      <span className="ends">
        <span>{props.low}</span>
        <span>{props.high}</span>
      </span>
    </label>
  )
}

export function SelectField(props: {
  label: string
  value: string
  options: { value: string; label: string }[]
  onChange: (v: string) => void
}) {
  return (
    <label className="field">
      <span className="field-label">{props.label}</span>
      <select value={props.value} onChange={(e) => props.onChange(e.target.value)}>
        {props.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
}

export function Segmented<T extends string>(props: {
  value: T
  options: { value: T; label: ReactNode; title?: string }[]
  onChange: (v: T) => void
  small?: boolean
  /** Stretch across the panel. */
  fill?: boolean
}) {
  return (
    <div className={`segmented ${props.small ? 'small' : ''} ${props.fill ? 'fill' : ''}`}>
      {props.options.map((o) => (
        <button
          key={o.value}
          title={o.title}
          className={o.value === props.value ? 'active' : ''}
          onClick={() => props.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Section(props: { step?: number; title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="section">
      <header>
        {props.step !== undefined && <span className="step">{props.step}</span>}
        <h3>{props.title}</h3>
        {props.aside}
      </header>
      {props.children}
    </section>
  )
}
