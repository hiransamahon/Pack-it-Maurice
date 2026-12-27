import { create } from 'zustand'
import { loadArtwork, type LoadedArtwork } from '../artwork/load'
import { specOf } from '../design/build'
import { iconFor } from '../design/icon'
import { TEMPLATES, defaultParams, savedParams } from '../dieline/templates'
import { STYLING, findTemplate, useStore } from '../store'
import { arrange, clearCast, loadCast, newKey, useCast, type Member } from '../scene/cast'
import { takePicture } from '../three/camera'
import { usePlay, useVideo } from '../video/store'
import { BUMP, effectSlot, stickerSlot } from '../surface/types'
import { currentStyling, deleteProject, getFile, listProjects, putProject, type Project, type Styling, type VideoSettings } from './db'

interface ProjectsState {
  screen: 'loading' | 'home' | 'editor'
  /** Everything saved on this device, newest first. */
  list: Project[]
  /** False when the browser won't let the app store anything, e.g. in some private windows. */
  canSave: boolean
  /** The packaging in the editor. */
  current: { id: string; name: string; created: number } | null
  /** The one being opened, while its artwork loads. */
  opening: string | null
  status: 'new' | 'saving' | 'saved' | 'failed'
}

export const useProjects = create<ProjectsState>()(() => ({ screen: 'loading', list: [], canSave: true, current: null, opening: null, status: 'new' }))

const newId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
/** Raise this when products look different in 3D, so that saved pictures are taken again. */
const PICTURE_VERSION = 3
const OPEN_KEY = 'pack-it-maurice-open' // survives a reload of this tab, but not a fresh visit

/** Artwork as last saved, so unchanged pictures aren't written again. */
type Pictures = Record<string, LoadedArtwork | null | undefined>
let savedFiles: Pictures = {}
let savedNames: Project['files'] = { artwork: null }
let changed = false
/** True when she changed something herself, rather than the app only taking a new picture. */
let edited = false
/** True when the last save had to do without a new picture, because the 3D view wasn't ready or wasn't shown. */
let pictureDue = false
/** True while a project is being put into the editor, so that doesn't count as a change by the user. */
let loading = false
let timer: ReturnType<typeof setTimeout> | undefined
let queue: Promise<void> = Promise.resolve()

const video = (): VideoSettings => {
  const { clips, aspect, quality, fps, format, volume } = useVideo.getState()
  return { clips, aspect, quality, fps, format, volume }
}
const styling = (): Styling => {
  const s = useStore.getState()
  return { bleed: s.bleed, safe: s.safe, glueFree: s.glueFree, glueInk: s.glueInk, grain: s.grain, look: s.look, finish: s.finish, lighting: s.lighting, backdrop: s.backdrop, paper: s.paper, paperDepth: s.paperDepth, paperSize: s.paperSize, effects: s.effects, stickers: s.stickers }
}

function snapshot(): Omit<Project, 'id' | 'name' | 'created' | 'updated' | 'thumb' | 'files'> {
  const s = useStore.getState()
  if (s.scene)
    return { templateId: 'scene', shape: 'Scene', icon: 'scene', source: null, params: {}, styling: styling(), video: video(), members: s.scene }
  const design = s.designs.find((d) => d.id === s.templateId)
  const spec = design ? specOf(design) : null
  const t = findTemplate(s.templateId, s.designs) ?? TEMPLATES[0]
  return {
    templateId: t.id,
    shape: design ? 'Your own design' : t.name,
    icon: spec ? iconFor(spec) : t.id,
    source: design?.source ?? null,
    params: s.params[t.id] ?? defaultParams(t),
    styling: styling(),
    video: video(),
    placement: s.placement,
    pixels: s.artwork?.pixels ?? null,
  }
}

/** A name that isn't taken yet: "Tuck end box", "Tuck end box 2", … */
function freeName(base: string): string {
  const taken = new Set(useProjects.getState().list.map((p) => p.name.toLowerCase()))
  const stem = base.replace(/ \d+$/, '')
  if (!taken.has(base.toLowerCase())) return base
  for (let n = 2; ; n++) if (!taken.has(`${stem} ${n}`.toLowerCase())) return `${stem} ${n}`
}

// ---------- saving ----------

function touch() {
  if (loading || !useProjects.getState().current) return
  changed = true
  edited = true
  if (useProjects.getState().status !== 'saving') useProjects.setState({ status: 'saving' })
  clearTimeout(timer)
  timer = setTimeout(save, 1200)
}

/** Writes the open packaging to this device, if anything changed. */
export function save(): Promise<void> {
  clearTimeout(timer)
  queue = queue.then(write, write)
  return queue
}

async function write() {
  const { current, list, canSave } = useProjects.getState()
  if (!current || !changed || !canSave) return
  changed = false
  const byHer = edited
  edited = false
  const before = list.find((p) => p.id === current.id)
  const s = useStore.getState()
  const files: Record<string, Blob | null> = {}
  const nowFiles: Pictures = { ...s.pictures, artwork: s.artwork }
  const names = { ...savedNames }
  for (const slot of new Set([...Object.keys(nowFiles), ...Object.keys(savedFiles)])) {
    if ((nowFiles[slot] ?? null) === (savedFiles[slot] ?? null)) continue
    files[slot] = nowFiles[slot]?.source ?? null
    names[slot] = nowFiles[slot]?.name ?? null
    if (!names[slot] && slot !== 'artwork') delete names[slot]
  }
  const project: Project = { ...snapshot(), id: current.id, name: current.name, created: current.created, updated: byHer || !before ? Date.now() : before.updated, files: names, thumb: before?.thumb ?? null, thumbVersion: before?.thumbVersion }
  // A scene that is still being set up would make a half-empty picture.
  const picture = useCast.getState().loading ? null : await takePicture().catch(() => null)
  pictureDue = !picture
  if (picture) {
    project.thumb = picture
    project.thumbVersion = PICTURE_VERSION
  }
  try {
    await putProject(project, files)
    savedFiles = nowFiles
    savedNames = names
    useProjects.setState((p) => ({ list: [project, ...p.list.filter((q) => q.id !== project.id)].sort((a, b) => b.updated - a.updated), status: changed ? 'saving' : 'saved' }))
    if (!before) askToKeep()
    // On a slow device the first save can come before the 3D view has started, so try again shortly.
    if (pictureDue && !changed && s.view !== 'dieline') timer = setTimeout(retakePicture, 1500)
  } catch (err) {
    changed = true
    edited = byHer
    useProjects.setState({ status: 'failed' })
    const full = (err as DOMException)?.name === 'QuotaExceededError'
    s.notify(full ? 'This device is out of space, so your latest changes are not saved. Delete an old packaging on the home screen.' : 'Your latest changes could not be saved on this device.', 'error')
  }
}

function retakePicture() {
  if (!pictureDue || !useProjects.getState().current) return
  changed = true
  void save()
}

/** Asks the browser not to clear the saved work when the device runs low on space. */
let asked = false
function askToKeep() {
  if (asked) return
  asked = true
  navigator.storage?.persist?.().catch(() => {})
}

// ---------- opening ----------

/** Puts a packaging into the editor without that counting as a change. */
const dropPictures = () => {
  const s = useStore.getState()
  s.setArtwork(null)
  Object.keys(s.pictures).forEach((slot) => s.setPicture(slot, null))
}

function show(p: { templateId: string; params: Project['params']; styling: Styling; video: VideoSettings }) {
  const s = useStore.getState()
  dropPictures()
  clearCast()
  s.set({
    scene: null,
    chosen: null,
    picking: null,
    held: null,
    ...p.styling,
    templateId: p.templateId,
    params: { ...useStore.getState().params, [p.templateId]: p.params },
    fold: 1,
    playing: false,
    view: s.view === 'video' ? 'split' : s.view,
  })
  usePlay.setState({ time: 0, playing: false, selected: null, thumbs: {}, undo: [], music: null })
  useVideo.setState(p.video)
}

function enter(current: NonNullable<ProjectsState['current']>, isNew: boolean) {
  sessionStorage.setItem(OPEN_KEY, current.id)
  // The tablet's Back button then leads to the home screen instead of leaving the app.
  if (!history.state?.editor) history.pushState({ editor: true }, '')
  useProjects.setState({ screen: 'editor', current, opening: null, status: isNew ? 'new' : 'saved' })
}

/** Starts something new. Whatever was open is saved first. */
export async function startProject(templateId: string, keep = false) {
  await save()
  const s = useStore.getState()
  const t = findTemplate(templateId, s.designs)
  if (!t) return
  loading = true
  show({ templateId, params: defaultParams(t), styling: { ...STYLING, bleed: s.bleed, safe: s.safe, glueFree: s.glueFree, glueInk: s.glueInk }, video: { ...video(), clips: [] } })
  savedFiles = {}
  savedNames = { artwork: null }
  changed = false
  pictureDue = false
  enter({ id: newId(), name: freeName(t.name), created: Date.now() }, true)
  loading = false
  if (keep) touch()
}

/** Adds a design made with Claude and opens it. */
export async function startDesign(source: string) {
  await startProject(useStore.getState().addDesign(source), true)
}

// ---------- product family scenes ----------

function showScene(members: Member[], look: Styling, film: VideoSettings) {
  const s = useStore.getState()
  dropPictures()
  clearCast()
  s.set({ ...look, scene: members, chosen: null, fold: 1, playing: false, view: '3d' })
  usePlay.setState({ time: 0, playing: false, selected: null, thumbs: {}, undo: [], music: null })
  useVideo.setState(film)
}
const sizeOf = (m: Member) => useCast.getState().actors[m.project]?.size ?? { x: 80, y: 100, z: 50 }
const stand = (project: string): Member => ({ key: newKey(), project, x: 0, y: 0, z: 0, turn: 0 })
function report(missing: string[]) {
  if (missing.length) useStore.getState().notify(`${missing.join(', ')} could not be shown in this scene.`, 'warn')
}

/** Puts saved packagings together in a new scene. */
export async function startScene(ids: string[]) {
  await save()
  loading = true
  try {
    const { bleed, safe } = useStore.getState()
    showScene([], { ...STYLING, bleed, safe }, { ...video(), clips: [] })
    savedFiles = {}
    savedNames = { artwork: null }
    changed = false
    pictureDue = false
    enter({ id: newId(), name: freeName('Family scene'), created: Date.now() }, true)
    report(await loadCast(ids, useProjects.getState().list))
    const { actors } = useCast.getState()
    useStore.getState().set({ scene: arrange(ids.filter((id) => actors[id]).map(stand), 'group', sizeOf) })
  } finally {
    loading = false
  }
  touch()
}

/** Adds more packagings to the open scene, to the right of the others. */
export async function addToScene(ids: string[]) {
  report(await loadCast(ids, useProjects.getState().list))
  const { scene, set } = useStore.getState()
  if (!scene) return
  const { actors } = useCast.getState()
  let edge = Math.max(0, ...scene.map((m) => m.x + sizeOf(m).x / 2))
  const added = ids
    .filter((id) => actors[id])
    .map(stand)
    .map((m) => {
      const w = sizeOf(m).x
      const x = scene.length ? edge + 20 + w / 2 : 0
      edge = x + w / 2
      return { ...m, x: Math.round(x) }
    })
  set({ scene: [...scene, ...added], chosen: added[0]?.key ?? null })
}

export async function openProject(id: string) {
  if (useProjects.getState().opening) return
  await save()
  const p = useProjects.getState().list.find((q) => q.id === id)
  if (!p) return
  useProjects.setState({ opening: id })
  loading = true
  if (p.members) {
    const { list } = useProjects.getState()
    const still = p.members.filter((m) => list.some((q) => q.id === m.project))
    try {
      showScene(still, currentStyling(p), p.video)
      savedFiles = {}
      savedNames = p.files
      changed = false
      pictureDue = !p.thumb || p.thumbVersion !== PICTURE_VERSION
      enter({ id: p.id, name: p.name, created: p.created }, false)
      report(await loadCast(still.map((m) => m.project), list))
    } finally {
      loading = false
    }
    if (still.length < p.members.length) {
      useStore.getState().notify('Some packaging in this scene was deleted, so it is no longer here.', 'warn')
      touch()
    }
    return
  }
  try {
    const s = useStore.getState()
    if (p.source && !s.designs.some((d) => d.id === p.templateId)) s.set({ designs: [...s.designs, { id: p.templateId, source: p.source }] })
    const template = findTemplate(p.templateId, useStore.getState().designs)
    if (!template) throw new Error('its shape can no longer be read')
    const styling = currentStyling(p)
    show({ ...p, params: savedParams(template, p.params), styling })
    savedNames = p.files
    const loaded: Pictures = {}
    // Only what is in use: a picture whose effect or sticker is gone doesn't need opening.
    for (const slot of ['artwork', BUMP, ...styling.effects.map((e) => effectSlot(e.id)), ...styling.stickers.map((q) => stickerSlot(q.id))]) {
      const name = p.files[slot]
      const blob = name ? await getFile(id, slot).catch(() => undefined) : undefined
      if (!name) continue
      try {
        if (!blob) throw new Error('missing')
        loaded[slot] = await loadArtwork(new File([blob], name, { type: blob.type }))
      } catch {
        s.notify(`"${name}" could not be opened again. Add it once more if you still have it.`, 'warn')
      }
    }
    if (loaded.artwork && p.pixels) loaded.artwork.pixels = p.pixels
    s.setArtwork(loaded.artwork ?? null, p.placement ?? null)
    for (const [slot, picture] of Object.entries(loaded)) if (slot !== 'artwork' && picture) s.setPicture(slot, picture)
    savedFiles = loaded
    changed = false
    pictureDue = !p.thumb || p.thumbVersion !== PICTURE_VERSION
    enter({ id: p.id, name: p.name, created: p.created }, false)
    if (pictureDue) timer = setTimeout(retakePicture, 1500)
  } catch (err) {
    useProjects.setState({ opening: null, screen: 'home' })
    useStore.getState().notify(`"${p.name}" could not be opened: ${(err as Error).message}.`, 'error')
  } finally {
    loading = false
  }
}

async function leave() {
  if (useProjects.getState().screen !== 'editor') return
  if (pictureDue) changed = true
  await save()
  sessionStorage.removeItem(OPEN_KEY)
  loading = true
  useProjects.setState({ screen: 'home', current: null })
  // Pictures are only kept in memory while they are being worked on.
  dropPictures()
  useStore.getState().set({ scene: null, chosen: null })
  clearCast()
  savedFiles = {}
  changed = false
  loading = false
}

export function goHome() {
  if (history.state?.editor) history.back()
  else void leave()
}

// ---------- the home screen ----------

export function renameProject(id: string, name: string) {
  const clean = name.trim().slice(0, 60)
  if (!clean) return
  const { current, list } = useProjects.getState()
  if (current?.id === id) {
    if (current.name === clean) return
    useProjects.setState({ current: { ...current, name: clean } })
    return touch()
  }
  const p = list.find((q) => q.id === id)
  if (!p || p.name === clean) return
  const next = { ...p, name: clean }
  useProjects.setState({ list: list.map((q) => (q.id === id ? next : q)) })
  void putProject(next)
}

export async function duplicateProject(id: string) {
  const p = useProjects.getState().list.find((q) => q.id === id)
  if (!p) return
  const now = Date.now()
  const copy: Project = { ...p, id: newId(), name: freeName(`${p.name.replace(/ copy( \d+)?$/, '')} copy`), created: now, updated: now }
  const files: Record<string, Blob | undefined> = {}
  for (const slot of Object.keys(p.files)) if (p.files[slot]) files[slot] = await getFile(id, slot)
  await putProject(copy, files)
  useProjects.setState((s) => ({ list: [copy, ...s.list] }))
}

export async function removeProject(id: string) {
  const p = useProjects.getState().list.find((q) => q.id === id)
  await deleteProject(id)
  useProjects.setState((s) => ({ list: s.list.filter((q) => q.id !== id) }))
  // Forget the recipe too, once nothing uses it any more.
  if (p?.source && !useProjects.getState().list.some((q) => q.templateId === p.templateId)) useStore.getState().removeDesign(p.templateId)
}

// ---------- starting up ----------

/** Turns work from before there was a home screen into saved packagings. */
async function rescueOldWork() {
  const s = useStore.getState()
  const base = { styling: styling(), thumb: null, files: { artwork: null } }
  const old: Project[] = []
  const add = (id: string) => {
    const t = findTemplate(id, s.designs)
    if (!t) return
    const design = s.designs.find((d) => d.id === id)
    const now = Date.now() - old.length
    old.push({
      ...base,
      id: newId() + old.length,
      name: t.name,
      created: now,
      updated: now,
      templateId: id,
      shape: design ? 'Your own design' : t.name,
      icon: design ? iconFor(specOf(design)!) : id,
      source: design?.source ?? null,
      params: s.params[id] ?? defaultParams(t),
      video: { ...video(), clips: s.templateId === id ? video().clips : [] },
    })
  }
  const t = TEMPLATES.find((x) => x.id === s.templateId)
  if (t && (video().clips.length > 0 || JSON.stringify({ ...s.params[t.id], sizing: '' }) !== JSON.stringify({ ...defaultParams(t), sizing: '' }))) add(t.id)
  s.designs.forEach((d) => add(d.id))
  for (const p of old) await putProject(p)
  return old
}

let started = false
export async function startUp() {
  if (started) return
  started = true
  useStore.subscribe((now, before) => {
    const same = (['templateId', 'bleed', 'safe', 'glueFree', 'glueInk', 'grain', 'look', 'finish', 'lighting', 'backdrop', 'artwork', 'placement', 'paper', 'paperDepth', 'paperSize', 'effects', 'stickers', 'pictures', 'scene'] as const).every((k) => now[k] === before[k])
    // Coming back to the 3D view after working on the dieline alone.
    if (pictureDue && now.view !== before.view && now.view !== 'dieline' && !loading) {
      clearTimeout(timer)
      timer = setTimeout(retakePicture, 1200)
    }
    if (!same || now.params[now.templateId] !== before.params[before.templateId]) touch()
  })
  useVideo.subscribe(touch)
  window.addEventListener('popstate', () => {
    if (!history.state?.editor) void leave()
  })
  // Switching to another app may be the last thing we hear before the tab is closed.
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && void save())

  try {
    let list = await listProjects()
    if (!list.length && !localStorage.getItem('pack-it-maurice-projects')) list = await rescueOldWork()
    localStorage.setItem('pack-it-maurice-projects', '1')
    useProjects.setState({ list })
  } catch {
    useProjects.setState({ canSave: false })
  }
  const last = sessionStorage.getItem(OPEN_KEY)
  if (last && useProjects.getState().list.some((p) => p.id === last)) await openProject(last)
  if (useProjects.getState().screen === 'loading') {
    if (history.state?.editor) history.replaceState(null, '')
    useProjects.setState({ screen: 'home' })
  }
}
