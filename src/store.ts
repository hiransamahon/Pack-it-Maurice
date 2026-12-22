import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { TEMPLATES, defaultParams } from './dieline/templates'
import type { Params } from './dieline/types'
import type { LoadedArtwork } from './artwork/load'

export type Units = 'mm' | 'in'
export type Look = 'names' | 'white' | 'kraft'
export type Finish = 'matte' | 'satin' | 'gloss' | 'metallic'
export type Lighting = 'studio' | 'soft' | 'dramatic' | 'golden'
/** A hex colour, or 'transparent'. */
export type Backdrop = string
export type ViewMode = 'split' | 'dieline' | '3d' | 'video'
export type LayerKey = 'cut' | 'fold' | 'bleed' | 'safe' | 'glue' | 'labels' | 'guides'
export type FoilStyle = 'gold' | 'silver' | 'rose' | 'copper' | 'holo' | 'spot' | 'none'
export type Relief = 'flat' | 'raised' | 'pressed'

export const DEFAULT_BACKDROP = '#eef5fc'

interface State {
  templateId: string
  params: Record<string, Params>
  units: Units
  bleed: number
  safe: number
  look: Look
  finish: Finish
  lighting: Lighting
  backdrop: Backdrop
  view: ViewMode
  fold: number
  playing: boolean
  hiddenLayers: Partial<Record<LayerKey, boolean>>
  showArtworkOn2D: boolean
  artwork: LoadedArtwork | null
  /** Artwork whose dark areas get foil, spot gloss or embossing. */
  foilMask: LoadedArtwork | null
  foilStyle: FoilStyle
  relief: Relief
  toast: { text: string; tone: 'ok' | 'warn' | 'error'; path?: string } | null

  setTemplate: (id: string) => void
  setParam: (key: string, value: number | string) => void
  resetParams: () => void
  set: (patch: Partial<State>) => void
  toggleLayer: (k: LayerKey) => void
  setArtwork: (a: LoadedArtwork | null) => void
  setFoilMask: (a: LoadedArtwork | null) => void
  notify: (text: string, tone?: 'ok' | 'warn' | 'error', path?: string) => void
}

const release = (prev: LoadedArtwork | null, next: LoadedArtwork | null) => {
  if (prev && prev !== next) URL.revokeObjectURL(prev.url)
}

export const useStore = create<State>()(
  persist(
    (set, get) => ({
      templateId: TEMPLATES[0].id,
      params: Object.fromEntries(TEMPLATES.map((t) => [t.id, defaultParams(t)])),
      units: 'mm',
      bleed: 3,
      safe: 3,
      look: 'names',
      finish: 'satin',
      lighting: 'studio',
      backdrop: DEFAULT_BACKDROP,
      view: 'split',
      fold: 1,
      playing: false,
      hiddenLayers: {},
      showArtworkOn2D: true,
      artwork: null,
      foilMask: null,
      foilStyle: 'gold',
      relief: 'flat',
      toast: null,

      setTemplate: (id) => {
        if (id === get().templateId) return
        release(get().artwork, null)
        release(get().foilMask, null)
        set({ templateId: id, artwork: null, foilMask: null, fold: 1, playing: false })
      },
      setParam: (key, value) =>
        set((s) => ({ params: { ...s.params, [s.templateId]: { ...s.params[s.templateId], [key]: value } } })),
      resetParams: () =>
        set((s) => {
          const t = TEMPLATES.find((x) => x.id === s.templateId)!
          return { params: { ...s.params, [s.templateId]: defaultParams(t) } }
        }),
      set: (patch) => set(patch),
      toggleLayer: (k) => set((s) => ({ hiddenLayers: { ...s.hiddenLayers, [k]: !s.hiddenLayers[k] } })),
      setArtwork: (a) => {
        release(get().artwork, a)
        set({ artwork: a })
      },
      setFoilMask: (a) => {
        release(get().foilMask, a)
        set({ foilMask: a })
      },
      notify: (text, tone = 'ok', path) => set({ toast: { text, tone, path } }),
    }),
    {
      name: 'pack-it-maurice',
      version: 2,
      // Version 1 stored backdrops by name; the old cream default becomes the new pale blue.
      migrate: (old, version) => {
        const p = (old ?? {}) as Partial<State>
        if (version < 2) {
          const names: Record<string, string> = { cream: DEFAULT_BACKDROP, white: '#ffffff', charcoal: '#1b232c', transparent: 'transparent' }
          p.backdrop = names[String(p.backdrop)] ?? DEFAULT_BACKDROP
        }
        return p as State
      },
      // Artwork and transient UI state are not remembered between sessions.
      partialize: (s) =>
        ({
          templateId: s.templateId,
          params: s.params,
          units: s.units,
          bleed: s.bleed,
          safe: s.safe,
          look: s.look,
          finish: s.finish,
          lighting: s.lighting,
          backdrop: s.backdrop,
          view: s.view,
          hiddenLayers: s.hiddenLayers,
          foilStyle: s.foilStyle,
          relief: s.relief,
        }) as State,
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<State>
        // Make sure templates added in newer versions still get their default sizes.
        const params = { ...current.params }
        for (const t of TEMPLATES) params[t.id] = { ...defaultParams(t), ...(p.params?.[t.id] ?? {}) }
        const templateId = TEMPLATES.some((t) => t.id === p.templateId) ? p.templateId! : current.templateId
        return { ...current, ...p, params, templateId }
      },
    },
  ),
)

export const MM_PER_IN = 25.4
export const toDisplay = (mm: number, u: Units) => (u === 'mm' ? Math.round(mm * 10) / 10 : Math.round((mm / MM_PER_IN) * 1000) / 1000)
export const fromDisplay = (v: number, u: Units) => (u === 'mm' ? v : v * MM_PER_IN)

/** True for dark backgrounds, where overlays and shadows need different treatment. */
export function isDark(color: Backdrop): boolean {
  const m = /^#([0-9a-f]{6})$/i.exec(color)
  if (!m) return false
  const n = parseInt(m[1], 16)
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) < 110
}
