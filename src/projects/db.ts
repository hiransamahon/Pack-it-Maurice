import type { Placement } from '../artwork/placement'
import type { Member } from '../scene/cast'
import type { Params } from '../dieline/types'
import type { FoilStyle, Finish, Lighting, Look, Relief } from '../store'
import type { Aspect, Format } from '../video/store'
import type { Clip } from '../video/timeline'

/** How a packaging looks, apart from its shape. */
export interface Styling {
  bleed: number
  safe: number
  look: Look
  finish: Finish
  lighting: Lighting
  backdrop: string
  foilStyle: FoilStyle
  relief: Relief
}

export interface VideoSettings {
  clips: Clip[]
  aspect: Aspect
  quality: 720 | 1080 | 2160
  fps: 30 | 60
  format: Format
  volume: number
}

/** One saved packaging. Its artwork is kept separately, because pictures can be large. */
export interface Project {
  id: string
  name: string
  created: number
  updated: number
  templateId: string
  /** What kind of thing it is, for the home screen. */
  shape: string
  icon: string
  /** The recipe, when it was designed with Claude. */
  source: string | null
  params: Params
  styling: Styling
  video: VideoSettings
  thumb: Blob | null
  /** Which version of the 3D view took the picture, so that old pictures can be retaken. */
  thumbVersion?: number
  /** File names of the artwork and foil layer, if there are any. */
  files: { artwork: string | null; foil: string | null }
  /** Where the artwork lies on the dieline. Missing or null means it covers the artboard. */
  placement?: Placement | null
  /** Pixel size of the original picture, which may have been larger than the saved copy. */
  pixels?: [number, number] | null
  /** Only for product family scenes: the packagings in it. */
  members?: Member[]
}

export type FileSlot = keyof Project['files']

/*
 * Everything is kept in the browser's own database on this device (IndexedDB). Cookies would be far too small,
 * and are sent over the internet with every visit; this never leaves the device.
 */
let connection: Promise<IDBDatabase> | null = null
function connect(): Promise<IDBDatabase> {
  connection ??= new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open('pack-it-maurice', 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore('projects', { keyPath: 'id' })
      req.result.createObjectStore('files')
    }
    req.onsuccess = () => {
      const db = req.result
      // Lets another tab update the database instead of blocking it.
      db.onversionchange = () => {
        db.close()
        connection = null
      }
      ok(db)
    }
    req.onerror = () => fail(req.error)
  }).catch((err) => {
    connection = null
    throw err
  })
  return connection
}

const result = <T>(req: IDBRequest<T>) =>
  new Promise<T>((ok, fail) => {
    req.onsuccess = () => ok(req.result)
    req.onerror = () => fail(req.error)
  })
const finished = (tx: IDBTransaction) =>
  new Promise<void>((ok, fail) => {
    tx.oncomplete = () => ok()
    tx.onerror = tx.onabort = () => fail(tx.error)
  })
const fileKey = (id: string, slot: FileSlot) => `${id}/${slot}`

export async function listProjects(): Promise<Project[]> {
  const db = await connect()
  const all = await result(db.transaction('projects').objectStore('projects').getAll() as IDBRequest<Project[]>)
  return all.sort((a, b) => b.updated - a.updated)
}

export async function getFile(id: string, slot: FileSlot): Promise<Blob | undefined> {
  const db = await connect()
  return result(db.transaction('files').objectStore('files').get(fileKey(id, slot)) as IDBRequest<Blob | undefined>)
}

/** Saves a project together with any artwork that changed. `null` removes a file. Either all of it is saved or none. */
export async function putProject(p: Project, files: Partial<Record<FileSlot, Blob | null>> = {}): Promise<void> {
  const db = await connect()
  const tx = db.transaction(['projects', 'files'], 'readwrite')
  const done = finished(tx)
  tx.objectStore('projects').put(p)
  for (const slot of ['artwork', 'foil'] as const) {
    const blob = files[slot]
    if (blob) tx.objectStore('files').put(blob, fileKey(p.id, slot))
    else if (blob === null) tx.objectStore('files').delete(fileKey(p.id, slot))
  }
  await done
}

export async function deleteProject(id: string): Promise<void> {
  const db = await connect()
  const tx = db.transaction(['projects', 'files'], 'readwrite')
  const done = finished(tx)
  tx.objectStore('projects').delete(id)
  for (const slot of ['artwork', 'foil'] as const) tx.objectStore('files').delete(fileKey(id, slot))
  await done
}
