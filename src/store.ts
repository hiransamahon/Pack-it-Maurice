import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { TEMPLATES, defaultParams, savedParams } from './dieline/templates'
import type { GrainChoice } from './dieline/grain'
import type { Params } from './dieline/types'
import type { LoadedArtwork } from './artwork/load'
import type { Placement } from './artwork/placement'
import type { Mark } from './check/analyse'
import type { Member } from './scene/cast'
import { effectSlot, stickerSlot, type Effect, type Paper, type PaperChoice, type Sticker } from './surface/types'
import { designTemplate, type SavedDesign } from './design/build'
import type { Template } from './dieline/types'

export type Units = 'mm' | 'in'
export type Look = 'names' | 'white' | 'kraft'
export type Finish = 'matte' | 'satin' | 'gloss' | 'metallic'
export type Lighting = 'studio' | 'soft' | 'dramatic' | 'golden'
/** A hex colour, or 'transparent'. */
export type Backdrop = string
export type ViewMode = 'split' | 'dieline' | '3d' | 'video'
export type LayerKey = 'cut' | 'fold' | 'bleed' | 'safe' | 'glue' | 'labels' | 'guides' | 'grain'
export type FoilStyle = 'gold' | 'silver' | 'rose' | 'copper' | 'holo' | 'spot' | 'dull' | 'none'
export type Relief = 'flat' | 'raised' | 'pressed'

export const DEFAULT_BACKDROP = '#eef5fc'

/** How a new packaging looks to begin with. */
export const STYLING = { bleed: 3, safe: 3, glueFree: true, glueInk: 2, grain: 'auto' as GrainChoice, look: 'names', finish: 'satin', lighting: 'studio', backdrop: DEFAULT_BACKDROP, paper: 'smooth' as Paper, paperDepth: 50, paperSize: 25, effects: [] as Effect[], stickers: [] as Sticker[] } as const

/** What she is asking Claude for. Kept between visits, because she leaves the app to talk to Claude. */
export interface Idea {
  mode: 'new' | 'change' | null
  wish: string
  sketch: boolean
}
const NO_IDEA: Idea = { mode: null, wish: '', sketch: false }

/** A built-in shape or one of her own designs. */
export function findTemplate(id: string, designs: SavedDesign[]): Template | null {
  const own = designs.find((d) => d.id === id)
  return own ? designTemplate(own) : (TEMPLATES.find((t) => t.id === id) ?? null)
}

/** The last used printing sheet. A preference, so it is shared by all packagings. */
export interface SheetPlan {
  size: string
  /** Which list of sizes to show. Follows the units until she picks one. */
  region?: 'metric' | 'us'
  /** Which way the grain or flutes of the sheets run, or whatever fits most copies. */
  run: 'best' | 'long' | 'short'
  /** Only for the "your own size" sheet. */
  w: number
  h: number
  margin: number
  gap: number
  quantity: number
  spare: number
}

interface State extends PaperChoice {
  templateId: string
  params: Record<string, Params>
  units: Units
  bleed: number
  safe: number
  /** Keep glue areas free of ink and varnish, apart from a strip of `glueInk` mm next to the fold. */
  glueFree: boolean
  glueInk: number
  /** Which way the grain or flutes of the board should run. */
  grain: GrainChoice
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
  /** Where the artwork lies on the dieline. Null means it covers the artboard exactly. */
  placement: Placement | null
  /** The artwork's handles are showing. */
  unlocked: boolean
  /** A handle is being dragged right now. */
  adjusting: boolean
  /** Spots the print check wants to point out on the dieline. */
  marks: Mark[]
  /** Foil, spot gloss and embossing, in the order they are printed. */
  effects: Effect[]
  stickers: Sticker[]
  /** Pictures for the effects, stickers and paper texture, by slot. */
  pictures: Record<string, LoadedArtwork | undefined>
  /** The effect whose colour is being picked from the dieline. */
  picking: string | null
  /** The sticker whose handles are showing. */
  held: string | null
  /** The packagings standing in the open scene. Null while a single packaging is open. */
  scene: Member[] | null
  /** The packaging in the scene that was tapped last. */
  chosen: string | null
  designs: SavedDesign[]
  idea: Idea
  sheet: SheetPlan
  toast: { text: string; tone: 'ok' | 'warn' | 'error'; path?: string } | null

  setTemplate: (id: string) => void
  setParam: (key: string, value: number | string) => void
  resetParams: () => void
  set: (patch: Partial<State>) => void
  toggleLayer: (k: LayerKey) => void
  /** Adds a design to the shapes the app knows, and returns its id. */
  addDesign: (source: string) => string
  removeDesign: (id: string) => void
  setIdea: (patch: Partial<Idea>) => void
  setArtwork: (a: LoadedArtwork | null, placement?: Placement | null) => void
  setPicture: (slot: string, a: LoadedArtwork | null) => void
  setEffect: (id: string, patch: Partial<Effect>) => void
  removeEffect: (id: string) => void
  setSticker: (id: string, patch: Partial<Sticker>) => void
  removeSticker: (id: string) => void
  notify: (text: string, tone?: 'ok' | 'warn' | 'error', path?: string) => void
}

const release = (prev: LoadedArtwork | null | undefined, next: LoadedArtwork | null) => {
  if (prev && prev !== next) URL.revokeObjectURL(prev.url)
}

export const useStore = create<State>()(
  persist(
    (set, get) => ({
      templateId: TEMPLATES[0].id,
      params: Object.fromEntries(TEMPLATES.map((t) => [t.id, defaultParams(t)])),
      units: 'mm',
      ...STYLING,
      view: 'split',
      fold: 1,
      playing: false,
      hiddenLayers: {},
      showArtworkOn2D: true,
      artwork: null,
      placement: null,
      unlocked: false,
      adjusting: false,
      marks: [],
      pictures: {},
      picking: null,
      held: null,
      scene: null,
      chosen: null,
      designs: [],
      idea: NO_IDEA,
      sheet: { size: 'sra3', run: 'best', w: 600, h: 400, margin: 10, gap: 1, quantity: 100, spare: 5 },
      toast: null,

      setTemplate: (id) => {
        if (id === get().templateId) return
        release(get().artwork, null)
        Object.values(get().pictures).forEach((p) => release(p, null))
        set({ templateId: id, artwork: null, placement: null, unlocked: false, marks: [], effects: [], stickers: [], pictures: {}, picking: null, held: null, fold: 1, playing: false })
      },
      setParam: (key, value) =>
        set((s) => ({ params: { ...s.params, [s.templateId]: { ...s.params[s.templateId], [key]: value } } })),
      resetParams: () =>
        set((s) => {
          const t = findTemplate(s.templateId, s.designs) ?? TEMPLATES[0]
          return { params: { ...s.params, [s.templateId]: defaultParams(t) } }
        }),
      set: (patch) => set(patch),
      addDesign: (source) => {
        const design: SavedDesign = { id: `design-${Date.now().toString(36)}`, source }
        const t = designTemplate(design)
        if (t) set((s) => ({ designs: [...s.designs, design], params: { ...s.params, [design.id]: defaultParams(t) } }))
        return design.id
      },
      removeDesign: (id) => {
        if (get().templateId === id) get().setTemplate(TEMPLATES[0].id)
        set((s) => {
          const params = { ...s.params }
          delete params[id]
          return { designs: s.designs.filter((d) => d.id !== id), params }
        })
      },
      setIdea: (patch) => set((s) => ({ idea: { ...s.idea, ...patch } })),
      toggleLayer: (k) => set((s) => ({ hiddenLayers: { ...s.hiddenLayers, [k]: !s.hiddenLayers[k] } })),
      setArtwork: (a, placement = null) => {
        release(get().artwork, a)
        set({ artwork: a, placement: a ? placement : null, unlocked: false, adjusting: false, marks: [] })
      },
      setPicture: (slot, a) => {
        const { [slot]: old, ...rest } = get().pictures
        release(old, a)
        set({ pictures: a ? { ...rest, [slot]: a } : rest })
      },
      setEffect: (id, patch) => set((s) => ({ effects: s.effects.map((e) => (e.id === id ? { ...e, ...patch } : e)) })),
      removeEffect: (id) => {
        get().setPicture(effectSlot(id), null)
        set((s) => ({ effects: s.effects.filter((e) => e.id !== id), picking: s.picking === id ? null : s.picking }))
      },
      setSticker: (id, patch) => set((s) => ({ stickers: s.stickers.map((q) => (q.id === id ? { ...q, ...patch } : q)) })),
      removeSticker: (id) => {
        get().setPicture(stickerSlot(id), null)
        set((s) => ({ stickers: s.stickers.filter((q) => q.id !== id), held: s.held === id ? null : s.held }))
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
          glueFree: s.glueFree,
          glueInk: s.glueInk,
          grain: s.grain,
          look: s.look,
          finish: s.finish,
          lighting: s.lighting,
          backdrop: s.backdrop,
          view: s.view,
          hiddenLayers: s.hiddenLayers,
          designs: s.designs,
          idea: s.idea,
          sheet: s.sheet,
        }) as State,
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<State>
        // Make sure templates added in newer versions still get their default sizes.
        const params = { ...current.params }
        for (const t of TEMPLATES) params[t.id] = savedParams(t, p.params?.[t.id])
        // Designs that can no longer be read are left out rather than breaking the app.
        const designs = (p.designs ?? []).filter((d) => d?.id && typeof d.source === 'string' && designTemplate(d))
        for (const d of designs) params[d.id] = { ...defaultParams(designTemplate(d)!), ...(p.params?.[d.id] ?? {}) }
        const templateId = findTemplate(p.templateId ?? '', designs) ? p.templateId! : current.templateId
        return { ...current, ...p, effects: [], stickers: [], designs, idea: { ...NO_IDEA, ...p.idea }, sheet: { ...current.sheet, ...p.sheet }, params, templateId }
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
