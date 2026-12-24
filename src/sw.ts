/**
 * Deku AI Custom Offline Service Worker (VitePWA injectManifest)
 *
 * Responsibilities:
 * 1. Precaches the core application shell & essential static assets from self.__WB_MANIFEST.
 * 2. Serves previously visited task sessions and routes offline while preserving live API calls.
 * 3. Implements Background Sync (`deku-firestore-task-sync`) backed by IndexedDB
 *    (`deku_offline_sync_db` / `task_update_queue`) to queue task updates while offline
 *    and trigger authenticated Firestore reconciliation when connectivity is restored.
 */

export {};

declare global {
  interface Window {
    __WB_MANIFEST?: Array<string | { url: string; revision?: string | null }>;
  }
}

interface SwPrecacheEntry {
  url: string;
  revision?: string | null;
}

interface SwSyncManager {
  register(tag: string): Promise<void>;
  getTags?(): Promise<string[]>;
}

interface SwWindowClient {
  id: string;
  url: string;
  focused?: boolean;
  visibilityState?: string;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

interface SwClients {
  claim(): Promise<void>;
  matchAll(options?: { type?: string; includeUncontrolled?: boolean }): Promise<SwWindowClient[]>;
}

interface SwRegistration {
  sync?: SwSyncManager;
}

interface SwExtendableEvent extends Event {
  waitUntil(promise: Promise<unknown>): void;
}

interface SwFetchEvent extends SwExtendableEvent {
  request: Request;
  respondWith(response: Promise<Response> | Response): void;
}

interface SwSyncEvent extends SwExtendableEvent {
  tag: string;
  lastChance?: boolean;
}

interface SwMessageEvent extends SwExtendableEvent {
  data: any;
  ports: ReadonlyArray<MessagePort>;
}

interface SwGlobalScope {
  location: Location;
  caches: CacheStorage;
  clients: SwClients;
  registration: SwRegistration;
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', listener: (event: SwExtendableEvent) => void): void;
  addEventListener(type: 'fetch', listener: (event: SwFetchEvent) => void): void;
  addEventListener(type: 'sync', listener: (event: SwSyncEvent) => void): void;
  addEventListener(type: 'message', listener: (event: SwMessageEvent) => void): void;
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

const sw = self as unknown as SwGlobalScope;

const PRECACHE_NAME = 'deku-app-shell-precache-v2';
const STATIC_ASSETS_CACHE = 'deku-static-assets';
const VISITED_TASK_ROUTES_CACHE = 'deku-visited-task-routes';
const TASK_API_SNAPSHOTS_CACHE = 'deku-task-api-snapshots';
const GOOGLE_FONTS_STYLES_CACHE = 'deku-google-fonts-styles';
const GOOGLE_FONTS_WEBFONTS_CACHE = 'deku-google-fonts-webfonts';
const PRESERVED_USER_CACHES = new Set([
  PRECACHE_NAME,
  STATIC_ASSETS_CACHE,
  VISITED_TASK_ROUTES_CACHE,
  TASK_API_SNAPSHOTS_CACHE,
  GOOGLE_FONTS_STYLES_CACHE,
  GOOGLE_FONTS_WEBFONTS_CACHE,
  'deku-visited-task-sessions-v1',
]);

const BACKGROUND_SYNC_TAG = 'deku-firestore-task-sync';
const OFFLINE_SYNC_DB_NAME = 'deku_offline_sync_db';
const OFFLINE_SYNC_DB_VERSION = 1;
const OFFLINE_SYNC_STORE_NAME = 'task_update_queue';

const CORE_SHELL_URLS = ['/', '/index.html', '/manifest.json', '/favicon.svg'];

// Workbox injectManifest replaces literal `self.__WB_MANIFEST` during production builds.
const INJECTED_MANIFEST: Array<string | SwPrecacheEntry> = self.__WB_MANIFEST || [];

function extractPrecacheUrls(entries: Array<string | SwPrecacheEntry>): string[] {
  const urls = new Set<string>(CORE_SHELL_URLS);
  for (const entry of entries) {
    const rawUrl = typeof entry === 'string' ? entry : entry?.url;
    if (!rawUrl || typeof rawUrl !== 'string') continue;
    const normalized = rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`;
    if (normalized.includes('/assets/aistudio/') || normalized.includes('vendor-syntax')) {
      continue;
    }
    urls.add(normalized);
  }
  return Array.from(urls);
}

// ---------------------------------------------------------------------------
// IndexedDB Queue Helpers (shared with src/lib/backgroundTaskSync.ts)
// ---------------------------------------------------------------------------

function openSyncQueueDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable in service worker'));
      return;
    }
    const request = indexedDB.open(OFFLINE_SYNC_DB_NAME, OFFLINE_SYNC_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(OFFLINE_SYNC_STORE_NAME)) {
        const store = db.createObjectStore(OFFLINE_SYNC_STORE_NAME, { keyPath: 'id' });
        store.createIndex('queuedAt', 'queuedAt', { unique: false });
        store.createIndex('taskId', 'taskId', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open sync queue DB'));
  });
}

async function putQueuedTaskUpdateInSw(item: Record<string, unknown>): Promise<void> {
  if (!item || typeof item.id !== 'string' || !item.id.trim()) return;
  const db = await openSyncQueueDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(OFFLINE_SYNC_STORE_NAME, 'readwrite');
      tx.objectStore(OFFLINE_SYNC_STORE_NAME).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to store queued task update'));
    });
  } finally {
    db.close();
  }
}

async function getAllQueuedTaskUpdatesInSw(): Promise<Array<Record<string, unknown>>> {
  const db = await openSyncQueueDb();
  try {
    return await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
      const tx = db.transaction(OFFLINE_SYNC_STORE_NAME, 'readonly');
      const req = tx.objectStore(OFFLINE_SYNC_STORE_NAME).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => reject(req.error || new Error('Failed to read queued task updates'));
    });
  } finally {
    db.close();
  }
}

async function registerBackgroundSyncTagInSw(): Promise<boolean> {
  try {
    if (sw.registration?.sync?.register) {
      await sw.registration.sync.register(BACKGROUND_SYNC_TAG);
      return true;
    }
  } catch {
    // Background Sync API may be unavailable or restricted in some browsers/iframes
  }
  return false;
}

/**
 * Coordinates with an active controlled window client to reconcile queued offline
 * task updates using the authenticated Firebase SDK so Firestore security rules
 * and Firebase Auth ID tokens are strictly respected.
 */
function requestClientReconciliation(
  client: SwWindowClient,
  pendingCount: number,
  timeoutMs = 20_000
): Promise<{ ok: boolean; syncedCount: number; failedCount: number; remainingCount: number }> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, syncedCount: 0, failedCount: 0, remainingCount: pendingCount });
    }, timeoutMs);

    channel.port1.onmessage = (event: MessageEvent) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const data = event.data && typeof event.data === 'object' ? event.data : {};
      resolve({
        ok: Boolean(data.ok),
        syncedCount: Number(data.syncedCount) || 0,
        failedCount: Number(data.failedCount) || 0,
        remainingCount: Number(data.remainingCount) || 0,
      });
    };

    try {
      client.postMessage(
        {
          type: 'DEKU_BACKGROUND_SYNC_RECONCILE',
          tag: BACKGROUND_SYNC_TAG,
          pendingCount,
          triggeredAt: new Date().toISOString(),
        },
        [channel.port2]
      );
    } catch {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ ok: false, syncedCount: 0, failedCount: 0, remainingCount: pendingCount });
      }
    }
  });
}

async function runBackgroundTaskSyncFromWorker(): Promise<void> {
  let pendingItems: Array<Record<string, unknown>> = [];
  try {
    pendingItems = await getAllQueuedTaskUpdatesInSw();
  } catch {
    return;
  }

  if (pendingItems.length === 0) {
    return;
  }

  const windowClients = await sw.clients.matchAll({
    type: 'window',
    includeUncontrolled: true,
  });

  if (!windowClients || windowClients.length === 0) {
    // No open authenticated window client right now; items stay safely persisted
    // in IndexedDB and reconcile automatically as soon as the app opens or regains focus.
    return;
  }

  // Prefer focused/visible client so Firebase Auth state is immediately active.
  const sortedClients = [...windowClients].sort((a, b) => {
    const aScore = (a.focused ? 2 : 0) + (a.visibilityState === 'visible' ? 1 : 0);
    const bScore = (b.focused ? 2 : 0) + (b.visibilityState === 'visible' ? 1 : 0);
    return bScore - aScore;
  });

  const primaryClient = sortedClients[0];
  const result = await requestClientReconciliation(primaryClient, pendingItems.length);

  // If transient network failures remain, throw so browser Background Sync retries automatically.
  if (!result.ok && result.failedCount > 0) {
    throw new Error(`Background sync deferred (${result.failedCount} transient failures remaining)`);
  }
}

// ---------------------------------------------------------------------------
// Caching Strategies
// ---------------------------------------------------------------------------

async function fetchWithTimeout(request: Request, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await sw.fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

async function cacheFirst(request: Request, cacheName: string): Promise<Response> {
  const cache = await sw.caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await sw.fetch(request);
  if (response && (response.ok || response.type === 'opaque')) {
    void cache.put(request, response.clone());
  }
  return response;
}

async function staleWhileRevalidate(request: Request, cacheName: string): Promise<Response> {
  const cache = await sw.caches.open(cacheName);
  const cached = await cache.match(request);
  const networkPromise = sw
    .fetch(request)
    .then((response) => {
      if (response && (response.ok || response.type === 'opaque')) {
        void cache.put(request, response.clone());
      }
      return response;
    })
    .catch(() => null);

  if (cached) {
    return cached;
  }
  const fresh = await networkPromise;
  if (fresh) return fresh;
  return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
}

async function networkFirst(
  request: Request,
  cacheName: string,
  timeoutMs = 3000,
  fallbackShellUrl?: string
): Promise<Response> {
  const cache = await sw.caches.open(cacheName);
  try {
    const response = await fetchWithTimeout(request, timeoutMs);
    if (response && response.ok) {
      void cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    if (fallbackShellUrl) {
      const precache = await sw.caches.open(PRECACHE_NAME);
      const shell =
        (await precache.match(fallbackShellUrl)) ||
        (await sw.caches.match(fallbackShellUrl)) ||
        (await sw.caches.match('/'));
      if (shell) return shell;
    }
    return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
  }
}

// ---------------------------------------------------------------------------
// Service Worker Lifecycle & Event Listeners
// ---------------------------------------------------------------------------

sw.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await sw.caches.open(PRECACHE_NAME);
      const urls = extractPrecacheUrls(INJECTED_MANIFEST);
      await Promise.allSettled(
        urls.map(async (url) => {
          try {
            const response = await sw.fetch(new Request(url, { cache: 'reload' }));
            if (response.ok) {
              await cache.put(url, response);
            }
          } catch {
            // Skip individual optional precache failures gracefully
          }
        })
      );
      await sw.skipWaiting();
    })()
  );
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const cacheNames = await sw.caches.keys();
      await Promise.all(
        cacheNames
          .filter((name) => !PRESERVED_USER_CACHES.has(name))
          .map((name) => sw.caches.delete(name))
      );
      await sw.clients.claim();
    })()
  );
});

sw.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Never intercept non-http(s) schemes (e.g. chrome-extension://)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Google Fonts caching
  if (url.origin === 'https://fonts.googleapis.com') {
    event.respondWith(cacheFirst(request, GOOGLE_FONTS_STYLES_CACHE));
    return;
  }
  if (url.origin === 'https://fonts.gstatic.com') {
    event.respondWith(cacheFirst(request, GOOGLE_FONTS_WEBFONTS_CACHE));
    return;
  }

  // Only handle same-origin requests beyond fonts
  if (url.origin !== sw.location.origin) return;

  // Never cache Netlify functions or live streaming/auth API routes
  if (url.pathname.startsWith('/.netlify/')) return;
  if (url.pathname.startsWith('/api/')) {
    if (
      !request.headers.has('authorization') &&
      /^\/api\/tasks\/(?:list|get|history|status)/i.test(url.pathname)
    ) {
      event.respondWith(networkFirst(request, TASK_API_SNAPSHOTS_CACHE, 3000));
    }
    return;
  }

  // Visited task routes: NetworkFirst with cached /index.html shell fallback
  if (request.mode === 'navigate' && /^\/task\/[^/]+/.test(url.pathname)) {
    event.respondWith(networkFirst(request, VISITED_TASK_ROUTES_CACHE, 3000, '/index.html'));
    return;
  }

  // General SPA navigation fallback to cached app shell
  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, PRECACHE_NAME, 3000, '/index.html'));
    return;
  }

  // Same-origin static assets
  if (/^\/assets\/.+\.(?:m?js|css|svg|png|webp|jpg|jpeg|woff2?|ico)$/i.test(url.pathname)) {
    event.respondWith(staleWhileRevalidate(request, STATIC_ASSETS_CACHE));
    return;
  }

  // Precached core shell assets (manifest, icons, root)
  if (CORE_SHELL_URLS.includes(url.pathname)) {
    event.respondWith(staleWhileRevalidate(request, PRECACHE_NAME));
  }
});

sw.addEventListener('sync', (event) => {
  if (event.tag === BACKGROUND_SYNC_TAG) {
    event.waitUntil(runBackgroundTaskSyncFromWorker());
  }
});

sw.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  if (data.type === 'SKIP_WAITING') {
    event.waitUntil(sw.skipWaiting());
    return;
  }

  if (data.type === 'QUEUE_TASK_UPDATE' && data.item) {
    event.waitUntil(
      (async () => {
        try {
          await putQueuedTaskUpdateInSw(data.item);
        } catch {
          // Client already persisted in IndexedDB / localStorage mirror
        }
        await registerBackgroundSyncTagInSw();
      })()
    );
    return;
  }

  if (data.type === 'TRIGGER_TASK_SYNC') {
    event.waitUntil(runBackgroundTaskSyncFromWorker());
    return;
  }

  if (data.type === 'GET_SYNC_QUEUE_STATUS' && event.ports?.[0]) {
    const replyPort = event.ports[0];
    event.waitUntil(
      (async () => {
        try {
          const items = await getAllQueuedTaskUpdatesInSw();
          replyPort.postMessage({ pendingCount: items.length, items });
        } catch {
          replyPort.postMessage({ pendingCount: 0, items: [] });
        }
      })()
    );
  }
});
