/*
 * Lets the web version open without internet. vite.config.ts fills in the two values below for every build.
 * Pages come from the internet first, so a refresh always gets the newest version; the saved copy is the fallback.
 */
const VERSION = '__VERSION__'
const FILES = __FILES__
const CACHE = 'pack-it-maurice-' + VERSION
/** How long to wait for a slow connection before opening the saved copy. */
const PATIENCE = 4000

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((url) => new Request(url, { cache: 'reload' })))))
})

// Runs once no open page uses the previous version any more, so nothing is taken away under someone's hands.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('pack-it-maurice-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return
  event.respondWith(request.mode === 'navigate' ? page(request) : file(request))
})

async function page(request) {
  const saved = () => caches.match('./', { cacheName: CACHE })
  const fresh = fetch(request)
  try {
    const response = await Promise.race([fresh, new Promise((_, fail) => setTimeout(() => fail(new Error('slow')), PATIENCE))])
    return response.ok ? response : ((await saved()) ?? response)
  } catch {
    return (await saved()) ?? fresh
  }
}

// File names change whenever their contents do, so a saved copy is always right.
async function file(request) {
  return (await caches.match(request)) ?? fetch(request)
}
