import type { ReactNode } from 'react'
import { ProjectName } from '../projects/Home'
import { goHome } from '../projects/store'
import { useStore, type Units, type ViewMode } from '../store'
import { Segmented } from './fields'
import { Logo } from './icons'

/** The bar along the top of the editor: home, views, name and units. */
export function TopBar({ views, units = true }: { views: { value: ViewMode; label: ReactNode }[]; units?: boolean }) {
  const s = useStore()
  return (
    <header className="topbar">
      <button className="brand" onClick={goHome} title="Back to all your packaging">
        <Logo />
        <span className="name">
          Pack it <em>Maurice</em>
        </span>
        <span className="to-home">Home</span>
      </button>
      <Segmented<ViewMode> value={s.view} onChange={(view) => s.set({ view })} options={views} />
      <ProjectName />
      <div className="topbar-right">
        {units && (
          <Segmented<Units>
            small
            value={s.units}
            onChange={(u) => s.set({ units: u })}
            options={[
              { value: 'mm', label: 'mm' },
              { value: 'in', label: 'in' },
            ]}
          />
        )}
      </div>
    </header>
  )
}
