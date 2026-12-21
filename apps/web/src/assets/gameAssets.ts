const ASSET_BUNDLE_VERSION = 'pokeran-assets-v2'
const ASSET_CACHE_NAME = ASSET_BUNDLE_VERSION
const ASSET_READY_STORAGE_KEY = 'pokeran:assetsReadyVersion'
const IDB_NAME = 'pokeran-assets-db'
const IDB_STORE = 'files'
const PRELOAD_CONCURRENCY = 4
const BACKGROUND_CONCURRENCY = 2
const SOUNDBOARD_DISCOVERY_TIMEOUT_MS = 2500

const ALL_RANKS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'] as const
const RUN_RANKS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const
const SUITS = ['spades', 'hearts', 'diamonds', 'clubs'] as const

export type AssetStage = 'visuals' | 'voices' | 'audio' | 'ready'

export type GameAssetProgress = {
  loaded: number
  total: number
  loadedBytes: number
  percent: number
  stage: AssetStage
  done: boolean
  fromCache: boolean
}

type AssetKind = 'image' | 'video' | 'audio' | 'voice' | 'bgm' | 'soundboard'

type PreloadAssetItem = {
  url: string
  kind: AssetKind
  mimeType: string
  stage: AssetStage
}

type CachedBufferResult = {
  buffer: ArrayBuffer | null
  fromCache: boolean
}

const memoryBuffers = new Map<string, ArrayBuffer>()
const inflightBuffers = new Map<string, Promise<CachedBufferResult>>()
const objectUrls = new Map<string, string>()

let idbPromise: Promise<IDBDatabase | null> | null = null
let preloadPromise: Promise<void> | null = null
let backgroundRunsStarted = false
let lastProgress: GameAssetProgress = {
  loaded: 0,
  total: 1,
  loadedBytes: 0,
  percent: 0,
  stage: 'visuals',
  done: false,
  fromCache: false
}
const progressListeners = new Set<(progress: GameAssetProgress) => void>()

export const CORE_VISUAL_AUDIO_ASSETS: readonly PreloadAssetItem[] = [
  { url: '/cards/card-back.webp', kind: 'image', mimeType: 'image/webp', stage: 'visuals' },
  { url: '/effects/poker-fire.mp4', kind: 'video', mimeType: 'video/mp4', stage: 'visuals' },
  { url: '/effects/poker-fire-audio.mp4', kind: 'audio', mimeType: 'audio/mp4', stage: 'visuals' },
  { url: '/audio/your-turn.m4a', kind: 'audio', mimeType: 'audio/mp4', stage: 'visuals' }
]

export const BGM_ASSET: PreloadAssetItem = {
  url: '/audio/pokerun.m4a',
  kind: 'bgm',
  mimeType: 'audio/mp4',
  stage: 'audio'
}

export const CORE_VOICE_KEYS: readonly string[] = (() => {
  const keys: string[] = []
  for (const rank of ALL_RANKS) {
    for (const suit of SUITS) {
      keys.push(`single_${rank}_${suit}`)
    }
    keys.push(`double_${rank}`)
    keys.push(`triple_${rank}`)
    keys.push(`four_${rank}`)
    keys.push(`bomb_four_${rank}`)
  }
  for (const suit of SUITS) {
    keys.push(`bomb_run_${suit}`)
  }
  keys.push('bomb_run_mixed')
  return keys
})()

export const BACKGROUND_RUN_VOICE_KEYS: readonly string[] = (() => {
  const keys: string[] = []
  for (let lowIdx = 0; lowIdx <= RUN_RANKS.length - 3; lowIdx += 1) {
    for (let topIdx = lowIdx + 2; topIdx < RUN_RANKS.length; topIdx += 1) {
      for (const suit of SUITS) {
        keys.push(`run_${RUN_RANKS[lowIdx]}_${RUN_RANKS[topIdx]}_${suit}`)
      }
    }
  }
  return keys
})()

export function isGameBundleCached(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(ASSET_READY_STORAGE_KEY) === ASSET_BUNDLE_VERSION
  } catch {
    return false
  }
}

function setGameBundleReady(ready: boolean): void {
  if (typeof window === 'undefined') return
  try {
    if (ready) {
      window.localStorage.setItem(ASSET_READY_STORAGE_KEY, ASSET_BUNDLE_VERSION)
    } else {
      window.localStorage.removeItem(ASSET_READY_STORAGE_KEY)
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

async function openAssetCache(): Promise<Cache | null> {
  if (typeof window === 'undefined' || typeof caches === 'undefined') return null
  try {
    return await caches.open(ASSET_CACHE_NAME)
  } catch {
    return null
  }
}

function openAssetIdb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') return Promise.resolve(null)
  if (idbPromise) return idbPromise
  idbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(IDB_NAME, 1)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE)
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(null)
      request.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return idbPromise
}

async function readFromIdb(url: string): Promise<ArrayBuffer | null> {
  const db = await openAssetIdb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly')
      const req = tx.objectStore(IDB_STORE).get(url)
      req.onsuccess = () => {
        const val = req.result
        if (val instanceof ArrayBuffer) {
          resolve(val)
          return
        }
        if (ArrayBuffer.isView(val)) {
          resolve(val.buffer.slice(val.byteOffset, val.byteOffset + val.byteLength) as ArrayBuffer)
          return
        }
        resolve(null)
      }
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function writeToIdb(url: string, buffer: ArrayBuffer): Promise<void> {
  const db = await openAssetIdb()
  if (!db) return
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite')
      tx.objectStore(IDB_STORE).put(buffer.slice(0), url)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
      tx.onabort = () => resolve()
    } catch {
      resolve()
    }
  })
}

async function hasInIdb(url: string): Promise<boolean> {
  const db = await openAssetIdb()
  if (!db) return false
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly')
      const req = tx.objectStore(IDB_STORE).count(url)
      req.onsuccess = () => resolve((req.result ?? 0) > 0)
      req.onerror = () => resolve(false)
    } catch {
      resolve(false)
    }
  })
}

async function hasPersistentEntry(url: string): Promise<boolean> {
  if (memoryBuffers.has(url)) return true
  const cache = await openAssetCache()
  if (cache) {
    try {
      const matched = await cache.match(url)
      if (matched && matched.ok) return true
    } catch {
      // Ignore cache read failures
    }
    return false
  }
  return hasInIdb(url)
}

async function fetchWithPersistentCache(url: string): Promise<CachedBufferResult> {
  const inMemory = memoryBuffers.get(url)
  if (inMemory) {
    return { buffer: inMemory, fromCache: true }
  }
  const existing = inflightBuffers.get(url)
  if (existing) return existing

  const task = (async (): Promise<CachedBufferResult> => {
    if (typeof fetch === 'undefined') return { buffer: null, fromCache: false }

    const cache = await openAssetCache()
    if (cache) {
      try {
        const cachedResponse = await cache.match(url)
        if (cachedResponse && cachedResponse.ok) {
          const buffer = await cachedResponse.arrayBuffer()
          memoryBuffers.set(url, buffer)
          return { buffer, fromCache: true }
        }
      } catch {
        // Fallback to network fetch when cache storage read fails
      }
    } else {
      const idbBuffer = await readFromIdb(url)
      if (idbBuffer) {
        memoryBuffers.set(url, idbBuffer)
        return { buffer: idbBuffer, fromCache: true }
      }
    }

    try {
      const response = await fetch(url, { cache: 'force-cache' })
      if (!response.ok) return { buffer: null, fromCache: false }
      if (cache && response.status === 200) {
        try {
          await cache.put(url, response.clone())
        } catch {
          // Ignore quota or private-mode cache write errors
        }
      }
      const buffer = await response.arrayBuffer()
      if (!cache && response.status === 200) {
        await writeToIdb(url, buffer)
      }
      memoryBuffers.set(url, buffer)
      return { buffer, fromCache: false }
    } catch {
      return { buffer: null, fromCache: false }
    } finally {
      inflightBuffers.delete(url)
    }
  })()

  inflightBuffers.set(url, task)
  return task
}

export async function fetchCachedArrayBuffer(url: string): Promise<ArrayBuffer | null> {
  const result = await fetchWithPersistentCache(url)
  return result.buffer
}

export function getPreloadedAssetObjectUrl(url: string): string | null {
  return objectUrls.get(url) ?? null
}

export async function ensureAssetObjectUrl(url: string, mimeType: string): Promise<string | null> {
  const existing = objectUrls.get(url)
  if (existing) return existing
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function' || typeof Blob === 'undefined') {
    return null
  }
  const buffer = await fetchCachedArrayBuffer(url)
  if (!buffer) return null
  const created = objectUrls.get(url)
  if (created) return created
  const blobUrl = URL.createObjectURL(new Blob([buffer], { type: mimeType }))
  objectUrls.set(url, blobUrl)
  return blobUrl
}

function warmImageDecode(url: string): void {
  if (typeof Image === 'undefined') return
  const img = new Image()
  img.decoding = 'async'
  img.src = url
}

async function runPool<T>(items: readonly T[], concurrency: number, worker: (item: T) => Promise<void>): Promise<void> {
  if (items.length === 0) return
  let cursor = 0
  const workerCount = Math.min(concurrency, items.length)
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      await worker(items[index])
    }
  })
  await Promise.all(workers)
}

async function fetchSoundboardUrls(apiBaseUrl: string): Promise<string[]> {
  if (typeof fetch === 'undefined') return []
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = typeof window !== 'undefined' && controller
    ? window.setTimeout(() => controller.abort(), SOUNDBOARD_DISCOVERY_TIMEOUT_MS)
    : null
  try {
    const response = await fetch(`${apiBaseUrl}/api/soundboard`, controller ? { signal: controller.signal } : undefined)
    if (!response.ok) return []
    const clips = await response.json() as Array<{ id?: unknown }>
    if (!Array.isArray(clips)) return []
    return clips
      .map((clip) => (typeof clip?.id === 'string' && clip.id ? `${apiBaseUrl}/api/soundboard/${clip.id}/audio` : null))
      .filter((url): url is string => url !== null)
  } catch {
    return []
  } finally {
    if (timer !== null && typeof window !== 'undefined') window.clearTimeout(timer)
  }
}

function startBackgroundRunVoiceWarmup(): void {
  if (backgroundRunsStarted) return
  backgroundRunsStarted = true
  const urls = BACKGROUND_RUN_VOICE_KEYS.map((key) => `/audio/cards/${encodeURIComponent(key)}.m4a`)
  void runPool(urls, BACKGROUND_CONCURRENCY, async (url) => {
    if (await hasPersistentEntry(url)) return
    await fetchCachedArrayBuffer(url)
  })
}

export function preloadSoundboardUrls(urls: readonly string[]): void {
  const uniqueUrls = [...new Set(urls.filter((url) => Boolean(url) && !memoryBuffers.has(url)))]
  if (uniqueUrls.length === 0) return
  void runPool(uniqueUrls, BACKGROUND_CONCURRENCY, async (url) => {
    if (memoryBuffers.has(url) || await hasPersistentEntry(url)) return
    await fetchCachedArrayBuffer(url)
  })
}

function emitProgress(next: GameAssetProgress): void {
  lastProgress = next
  for (const listener of progressListeners) {
    listener(next)
  }
}

async function hydrateCachedMediaSilently(): Promise<void> {
  const mediaAssets: readonly PreloadAssetItem[] = [...CORE_VISUAL_AUDIO_ASSETS, BGM_ASSET]
  await runPool(mediaAssets, BACKGROUND_CONCURRENCY, async (item) => {
    if (item.kind === 'image' || item.kind === 'video' || item.kind === 'bgm') {
      const blobUrl = await ensureAssetObjectUrl(item.url, item.mimeType)
      if (item.kind === 'image' && blobUrl) warmImageDecode(blobUrl)
    } else {
      await fetchCachedArrayBuffer(item.url)
    }
  })
}

export function preloadGameResources(
  apiBaseUrl: string,
  onProgress: (progress: GameAssetProgress) => void
): Promise<void> {
  progressListeners.add(onProgress)
  onProgress(lastProgress)

  if (preloadPromise) return preloadPromise

  preloadPromise = (async () => {
    if (isGameBundleCached()) {
      emitProgress({
        loaded: 1,
        total: 1,
        loadedBytes: 0,
        percent: 100,
        stage: 'ready',
        done: true,
        fromCache: true
      })
      progressListeners.clear()

      const hasFireSentinel = await hasPersistentEntry('/effects/poker-fire.mp4')
      if (!hasFireSentinel) {
        setGameBundleReady(false)
        const recoveryQueue: PreloadAssetItem[] = [
          ...CORE_VISUAL_AUDIO_ASSETS,
          ...CORE_VOICE_KEYS.map((key) => ({
            url: `/audio/cards/${encodeURIComponent(key)}.m4a`,
            kind: 'voice' as const,
            mimeType: 'audio/mp4',
            stage: 'voices' as const
          })),
          BGM_ASSET
        ]
        await runPool(recoveryQueue, BACKGROUND_CONCURRENCY, async (item) => {
          const result = await fetchWithPersistentCache(item.url)
          if (result.buffer && (item.kind === 'image' || item.kind === 'video' || item.kind === 'bgm')) {
            const blobUrl = await ensureAssetObjectUrl(item.url, item.mimeType)
            if (item.kind === 'image' && blobUrl) warmImageDecode(blobUrl)
          }
        })
        if (await hasPersistentEntry('/effects/poker-fire.mp4') && await hasPersistentEntry('/cards/card-back.webp')) {
          setGameBundleReady(true)
        }
      } else {
        await hydrateCachedMediaSilently()
      }

      startBackgroundRunVoiceWarmup()
      return
    }

    const soundboardUrls = await fetchSoundboardUrls(apiBaseUrl)
    const queue: PreloadAssetItem[] = [
      ...CORE_VISUAL_AUDIO_ASSETS,
      ...CORE_VOICE_KEYS.map((key) => ({
        url: `/audio/cards/${encodeURIComponent(key)}.m4a`,
        kind: 'voice' as const,
        mimeType: 'audio/mp4',
        stage: 'voices' as const
      })),
      BGM_ASSET,
      ...soundboardUrls.map((url) => ({
        url,
        kind: 'soundboard' as const,
        mimeType: 'audio/mp4',
        stage: 'audio' as const
      }))
    ]

    const total = queue.length
    let loaded = 0
    let loadedBytes = 0
    let cacheHits = 0
    let attempted = 0
    let hasFireVideo = false
    let hasCardBack = false

    emitProgress({
      loaded: 0,
      total,
      loadedBytes: 0,
      percent: 0,
      stage: 'visuals',
      done: false,
      fromCache: false
    })

    await runPool(queue, PRELOAD_CONCURRENCY, async (item) => {
      const result = await fetchWithPersistentCache(item.url)
      attempted += 1
      if (result.buffer) {
        loadedBytes += result.buffer.byteLength
        if (result.fromCache) cacheHits += 1
        if (item.url === '/effects/poker-fire.mp4') hasFireVideo = true
        if (item.url === '/cards/card-back.webp') hasCardBack = true
        if (item.kind === 'image' || item.kind === 'video' || item.kind === 'bgm') {
          const blobUrl = await ensureAssetObjectUrl(item.url, item.mimeType)
          if (item.kind === 'image' && blobUrl) warmImageDecode(blobUrl)
        }
      }
      loaded += 1
      const nextStage: AssetStage = loaded >= total
        ? 'ready'
        : item.stage === 'visuals' && loaded < CORE_VISUAL_AUDIO_ASSETS.length
          ? 'visuals'
          : loaded < CORE_VISUAL_AUDIO_ASSETS.length + CORE_VOICE_KEYS.length
            ? 'voices'
            : 'audio'

      emitProgress({
        loaded,
        total,
        loadedBytes,
        percent: total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 100,
        stage: nextStage,
        done: false,
        fromCache: attempted > 0 && cacheHits === attempted
      })
    })

    if (loaded === total && hasFireVideo && hasCardBack) {
      setGameBundleReady(true)
    }

    emitProgress({
      loaded: total,
      total,
      loadedBytes,
      percent: 100,
      stage: 'ready',
      done: true,
      fromCache: attempted > 0 && cacheHits === attempted
    })

    progressListeners.clear()
    startBackgroundRunVoiceWarmup()
  })()

  return preloadPromise
}
