/**
 * Offline Service Worker Registration & Visited Task Session Cache
 *
 * Works alongside the VitePWA Workbox service worker (which precaches the core
 * application shell and static assets) to persist snapshots of previously visited
 * task sessions in Cache Storage (with localStorage fallback) so users can reopen
 * visited task sessions seamlessly while offline.
 */

export const OFFLINE_TASK_SESSION_CACHE_NAME = 'deku-visited-task-sessions-v1';
export const OFFLINE_VISITED_INDEX_STORAGE_KEY = 'deku_offline_visited_tasks_v1';
export const MAX_CACHED_TASK_SESSIONS = 40;

export interface OfflineTaskSessionSnapshot {
  taskId: string;
  title?: string;
  prompt: string;
  messages: Array<{
    id?: string;
    role: string;
    content: string;
    timestamp?: string;
    status?: string;
    metadata?: Record<string, any>;
  }>;
  steps?: any[];
  result?: any;
  chartData?: any;
  status?: string;
  outputFormat?: string;
  chartType?: string;
  createdAt?: string;
  cachedAt: string;
  routePath: string;
}

let swRegistrationStarted = false;

export function isSafeOfflineTaskId(taskId: string | null | undefined): taskId is string {
  if (typeof taskId !== 'string') return false;
  const trimmed = taskId.trim();
  if (!trimmed || trimmed.length > 160) return false;
  // Prevent path traversal or URL injection characters
  if (trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\')) return false;
  return /^[a-zA-Z0-9_.:-]+$/.test(trimmed);
}

export function buildOfflineTaskSessionCacheUrl(taskId: string): string {
  return `/__offline/task-sessions/${encodeURIComponent(taskId.trim())}.json`;
}

function readLocalFallbackMap(): Record<string, OfflineTaskSessionSnapshot> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(OFFLINE_VISITED_INDEX_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalFallbackMap(map: Record<string, OfflineTaskSessionSnapshot>): void {
  if (typeof window === 'undefined') return;
  try {
    const entries = Object.values(map).sort(
      (a, b) => Date.parse(b.cachedAt || '') - Date.parse(a.cachedAt || '')
    );
    const trimmed = entries.slice(0, MAX_CACHED_TASK_SESSIONS);
    const nextMap: Record<string, OfflineTaskSessionSnapshot> = {};
    for (const item of trimmed) {
      if (isSafeOfflineTaskId(item.taskId)) {
        nextMap[item.taskId] = item;
      }
    }
    window.localStorage.setItem(OFFLINE_VISITED_INDEX_STORAGE_KEY, JSON.stringify(nextMap));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function isAuthProxiedPreviewHost(hostname: string | null | undefined): boolean {
  if (typeof hostname !== 'string') return false;
  const normalized = hostname.trim().toLowerCase();
  if (!normalized) return false;
  return /^ais-(?:dev|pre)-[a-z0-9-]+(?:\.[a-z0-9-]+)*\.run\.app$/i.test(normalized);
}

export function isSupportedSwScriptResponse(
  response: Pick<Response, 'ok' | 'type' | 'redirected' | 'headers'> | null | undefined
): boolean {
  if (!response) return false;
  // Browsers forbid registering a Service Worker whose script URL is behind a redirect.
  if (response.type === 'opaqueredirect' || response.redirected) return false;
  if (!response.ok) return false;
  const contentType = (response.headers?.get('content-type') || '').toLowerCase();
  return /(?:javascript|ecmascript)/.test(contentType);
}

export async function probeServiceWorkerScript(
  swUrl: string,
  fetchImpl: typeof fetch | undefined = typeof window !== 'undefined' ? window.fetch?.bind(window) : undefined
): Promise<boolean> {
  if (!fetchImpl || !swUrl) return false;
  try {
    const response = await fetchImpl(swUrl, {
      method: 'GET',
      redirect: 'manual',
      credentials: 'same-origin',
      cache: 'no-store',
    });
    return isSupportedSwScriptResponse(response);
  } catch {
    return false;
  }
}

/**
 * Registers the VitePWA service worker (with native fallback) once per page lifecycle.
 * Safe in SSR, test environments, auth-proxied Cloud Run previews, and restricted iframes.
 */
export function registerOfflineServiceWorker(): void {
  if (swRegistrationStarted) return;
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
  if (!('serviceWorker' in navigator)) return;

  swRegistrationStarted = true;

  const isSecureOrLocal =
    window.location.protocol === 'https:' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1';

  if (!isSecureOrLocal) return;

  // Cloud Run preview proxies redirect ServiceWorker script requests behind auth, which browsers disallow.
  // Offline visited task caching (Cache Storage + localStorage) and IndexedDB sync still operate normally.
  if (isAuthProxiedPreviewHost(window.location.hostname)) return;

  const env = (import.meta as any)?.env;
  const isDevMode = Boolean(env?.DEV);
  const devSwEnabled = env?.VITE_ENABLE_DEV_SW === 'true';

  // Avoid registering dev-sw.js in dev mode unless explicitly opted in.
  if (isDevMode && !devSwEnabled) return;

  const candidateSwUrl = isDevMode ? '/dev-sw.js?dev-sw' : '/sw.js';

  void (async () => {
    const scriptReady = await probeServiceWorkerScript(candidateSwUrl);
    if (!scriptReady) return;

    try {
      const { registerSW } = await import('virtual:pwa-register');
      registerSW({
        immediate: true,
        onRegisteredSW(_swUrl, registration) {
          if (registration && typeof registration.update === 'function') {
            // Check for fresh SW updates while online without risking unhandled promise rejections
            void Promise.resolve(registration.update()).catch(() => {});
          }
        },
        onRegisterError() {
          // Non-fatal in sandboxed iframes or restricted browsers
        },
      });
    } catch {
      if (!isDevMode) {
        try {
          await navigator.serviceWorker.register('/sw.js', { scope: '/' });
        } catch {
          // Non-fatal when service worker script is unavailable or redirected
        }
      }
    }
  })().catch(() => {});
}

/**
 * Caches a previously visited task session snapshot in Cache Storage (and localStorage fallback)
 * so revisiting `/task/:taskId` works offline even if cloud APIs are unreachable.
 */
export async function cacheVisitedTaskSession(
  input: Omit<OfflineTaskSessionSnapshot, 'cachedAt' | 'routePath'> & {
    cachedAt?: string;
    routePath?: string;
  }
): Promise<boolean> {
  if (!isSafeOfflineTaskId(input?.taskId)) return false;
  const hasContent =
    Boolean(input.prompt && input.prompt.trim()) ||
    (Array.isArray(input.messages) && input.messages.length > 0);
  if (!hasContent) return false;

  const snapshot: OfflineTaskSessionSnapshot = {
    ...input,
    taskId: input.taskId.trim(),
    prompt: String(input.prompt || input.title || '').trim(),
    messages: Array.isArray(input.messages) ? input.messages : [],
    cachedAt: input.cachedAt || new Date().toISOString(),
    routePath: input.routePath || `/task/${encodeURIComponent(input.taskId.trim())}`,
  };

  let persisted = false;

  // 1. Persist into Service Worker Cache Storage API (works seamlessly alongside Workbox precache)
  if (typeof caches !== 'undefined' && typeof Response !== 'undefined') {
    try {
      const cache = await caches.open(OFFLINE_TASK_SESSION_CACHE_NAME);
      const cacheUrl = buildOfflineTaskSessionCacheUrl(snapshot.taskId);
      const payload = JSON.stringify(snapshot);
      await cache.put(
        cacheUrl,
        new Response(payload, {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'private, max-age=604800',
            'X-Deku-Cached-At': snapshot.cachedAt,
          },
        })
      );

      // Prune oldest visited session snapshots if cache grows beyond limit
      const keys = await cache.keys();
      if (keys.length > MAX_CACHED_TASK_SESSIONS) {
        const overflow = keys.length - MAX_CACHED_TASK_SESSIONS;
        for (let i = 0; i < overflow; i++) {
          await cache.delete(keys[i]);
        }
      }

      persisted = true;
    } catch {
      // Fall through to localStorage fallback
    }
  }

  // 2. Mirror compact fallback snapshot into localStorage for instant synchronous recovery
  try {
    const map = readLocalFallbackMap();
    map[snapshot.taskId] = snapshot;
    writeLocalFallbackMap(map);
    persisted = true;
  } catch {
    // Non-fatal
  }

  return persisted;
}

/**
 * Retrieves a previously visited task session snapshot from Cache Storage (or localStorage fallback).
 */
export async function getCachedTaskSession(
  taskId: string
): Promise<OfflineTaskSessionSnapshot | null> {
  if (!isSafeOfflineTaskId(taskId)) return null;
  const cleanId = taskId.trim();

  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(OFFLINE_TASK_SESSION_CACHE_NAME);
      const match = await cache.match(buildOfflineTaskSessionCacheUrl(cleanId));
      if (match) {
        const parsed = (await match.json()) as OfflineTaskSessionSnapshot;
        if (parsed && parsed.taskId === cleanId) {
          return parsed;
        }
      }
    } catch {
      // Fall back to localStorage below
    }
  }

  const localMap = readLocalFallbackMap();
  const fromLocal = localMap[cleanId];
  return fromLocal && fromLocal.taskId === cleanId ? fromLocal : null;
}

/**
 * Returns all task IDs currently cached for offline playback.
 */
export async function listCachedTaskSessionIds(): Promise<string[]> {
  const ids = new Set<string>();

  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(OFFLINE_TASK_SESSION_CACHE_NAME);
      const keys = await cache.keys();
      for (const req of keys) {
        const url = new URL(req.url, 'http://localhost');
        const match = url.pathname.match(/^\/__offline\/task-sessions\/([^/]+)\.json$/);
        if (match && match[1]) {
          const decoded = decodeURIComponent(match[1]);
          if (isSafeOfflineTaskId(decoded)) {
            ids.add(decoded);
          }
        }
      }
    } catch {
      // Ignore cache read failures
    }
  }

  const localMap = readLocalFallbackMap();
  for (const key of Object.keys(localMap)) {
    if (isSafeOfflineTaskId(key)) {
      ids.add(key);
    }
  }

  return Array.from(ids);
}

/**
 * Deletes user-specific offline task caches and local fallback snapshots.
 * Call on sign-out or account switch to prevent cross-user data leakage.
 */
export async function clearOfflineUserCaches(): Promise<void> {
  if (typeof caches !== 'undefined' && typeof caches.delete === 'function') {
    await Promise.allSettled([
      caches.delete('deku-task-api-snapshots'),
      caches.delete('deku-visited-task-routes'),
      caches.delete(OFFLINE_TASK_SESSION_CACHE_NAME),
    ]);
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(OFFLINE_VISITED_INDEX_STORAGE_KEY);
    } catch {
      // Ignore storage errors cleanly
    }
  }
}
