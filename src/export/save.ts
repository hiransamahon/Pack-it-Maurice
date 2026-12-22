interface PackitBridge {
  isDesktop: boolean
  saveFile: (
    name: string,
    data: string | ArrayBuffer | Uint8Array,
    filters: { name: string; extensions: string[] }[],
  ) => Promise<{ saved: boolean; filePath?: string }>
  showInFolder: (filePath: string) => Promise<void>
}

declare global {
  interface Window {
    packit?: PackitBridge
  }
}

const MIME: Record<string, string> = {
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  jsx: 'text/plain',
  png: 'image/png',
  json: 'application/json',
  mp4: 'video/mp4',
  webm: 'video/webm',
}

/** Saves a file: a proper "Save as" dialog in the desktop app, a normal download in a browser. */
export async function saveFile(name: string, data: string | ArrayBuffer | Blob): Promise<string | null> {
  const ext = name.split('.').pop()!.toLowerCase()
  if (window.packit?.isDesktop) {
    const payload = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data
    const res = await window.packit.saveFile(name, payload, [{ name: ext.toUpperCase(), extensions: [ext] }])
    return res.saved ? res.filePath ?? name : null
  }
  const blob = data instanceof Blob ? data : new Blob([data], { type: MIME[ext] ?? 'application/octet-stream' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
  return name
}

export function showInFolder(path: string) {
  window.packit?.showInFolder(path)
}

export const safeName = (s: string) => s.replace(/[^a-z0-9\-_ ]/gi, '').trim().replace(/\s+/g, '-').toLowerCase()
