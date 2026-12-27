// Versioned public build assets only. Never cache financial records, API
// responses, Firebase requests, receipt objects or arbitrary URLs.
const BUILD_ID = '__BUHAY_SW_BUILD_ID__'
const STATIC_ASSETS = /*__BUHAY_SW_ASSETS__*/ []
const CACHE_PREFIX = 'buhay-public-shell-v2:'
const CACHE_NAME = CACHE_PREFIX + BUILD_ID
const STATIC_PATHS = new Set(STATIC_ASSETS)
const SHELL_ROUTES = new Set(['/', '/login', '/signup', '/app', '/privacy', '/terms'])
self.addEventListener('install', event => {
  if (!STATIC_PATHS.has('/index.html')) {
    event.waitUntil(Promise.reject(new Error('Missing app-shell manifest')))
    return
  }
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE_NAME)
      await cache.addAll(STATIC_ASSETS.map(path => new Request(path, { cache: 'reload' })))
      const cachedIndex = await cache.match('/index.html')
      const indexHtml = await cachedIndex.text()
      const entryPaths = [...indexHtml.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(match => match[1])
      if (!entryPaths.length || entryPaths.some(path => !STATIC_PATHS.has(path))) throw new Error('App shell does not match this build')
    } catch (error) {
      await caches.delete(CACHE_NAME)
      throw error
    }
    // Natural activation only: active tabs may have unsaved financial edits.
  })())
})
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map(key => caches.delete(key)))
    await self.clients.claim()
  })())
})
self.addEventListener('fetch', event => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.search || request.headers.has('authorization')) return
  if (request.mode === 'navigate' && SHELL_ROUTES.has(url.pathname)) {
    // Never cache navigation responses: offline uses prebuilt static index.
    event.respondWith(fetch(request).catch(async () => {
      const cache = await caches.open(CACHE_NAME)
      return await cache.match('/index.html') || Response.error()
    }))
    return
  }
  if (!STATIC_PATHS.has(url.pathname) || url.pathname === '/index.html') return
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME)
    return await cache.match(url.pathname) || fetch(request)
  })())
})
