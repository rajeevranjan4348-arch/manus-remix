import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildOfflineTaskSessionCacheUrl,
  cacheVisitedTaskSession,
  getCachedTaskSession,
  isAuthProxiedPreviewHost,
  isSafeOfflineTaskId,
  isSupportedSwScriptResponse,
  listCachedTaskSessionIds,
  MAX_CACHED_TASK_SESSIONS,
  OFFLINE_TASK_SESSION_CACHE_NAME,
  probeServiceWorkerScript,
} from '../src/lib/offlineServiceWorker';
import { resolveBubbleSpringState } from '../src/components/agent/ChatView';

describe('Offline Service Worker & Spring Message Bubble Animations', () => {
  describe('1. Offline Visited Task Session Cache Storage & Validation', () => {
    const originalCaches = (globalThis as any).caches;
    const originalWindow = (globalThis as any).window;

    let memoryCacheStore: Map<string, Response>;
    let memoryLocalStorage: Map<string, string>;

    beforeEach(() => {
      memoryCacheStore = new Map();
      memoryLocalStorage = new Map();

      (globalThis as any).caches = {
        open: async (name: string) => {
          expect(name).toBe(OFFLINE_TASK_SESSION_CACHE_NAME);
          return {
            put: async (url: string, response: Response) => {
              memoryCacheStore.set(url, response.clone());
            },
            match: async (url: string) => {
              const found = memoryCacheStore.get(url);
              return found ? found.clone() : undefined;
            },
            keys: async () =>
              Array.from(memoryCacheStore.keys()).map((url) => ({
                url: `https://deku.local${url}`,
              })),
            delete: async (req: { url: string }) => {
              const pathname = new URL(req.url).pathname;
              return memoryCacheStore.delete(pathname);
            },
          };
        },
      };

      (globalThis as any).window = {
        localStorage: {
          getItem: (k: string) => memoryLocalStorage.get(k) ?? null,
          setItem: (k: string, v: string) => {
            memoryLocalStorage.set(k, v);
          },
          removeItem: (k: string) => {
            memoryLocalStorage.delete(k);
          },
        },
      };
    });

    afterEach(() => {
      if (originalCaches === undefined) {
        delete (globalThis as any).caches;
      } else {
        (globalThis as any).caches = originalCaches;
      }
      if (originalWindow === undefined) {
        delete (globalThis as any).window;
      } else {
        (globalThis as any).window = originalWindow;
      }
    });

    it('validates safe task IDs and blocks path traversal or empty inputs', () => {
      expect(isSafeOfflineTaskId('task_123-abc')).toBe(true);
      expect(isSafeOfflineTaskId('../etc/passwd')).toBe(false);
      expect(isSafeOfflineTaskId('task/nested')).toBe(false);
      expect(isSafeOfflineTaskId('')).toBe(false);
      expect(buildOfflineTaskSessionCacheUrl('task_42')).toBe('/__offline/task-sessions/task_42.json');
    });

    it('persists and retrieves visited task sessions via Cache Storage for offline playback', async () => {
      const ok = await cacheVisitedTaskSession({
        taskId: 'task_offline_1',
        title: 'Offline Architecture Review',
        prompt: 'Review offline service worker caching strategy',
        messages: [
          { id: 'u1', role: 'user', content: 'Review offline service worker caching strategy' },
          { id: 'a1', role: 'assistant', content: 'Here is the offline caching strategy...' },
        ],
        status: 'completed',
      });

      expect(ok).toBe(true);

      const hydrated = await getCachedTaskSession('task_offline_1');
      expect(hydrated).not.toBeNull();
      expect(hydrated?.taskId).toBe('task_offline_1');
      expect(hydrated?.messages).toHaveLength(2);
      expect(hydrated?.routePath).toBe('/task/task_offline_1');

      const ids = await listCachedTaskSessionIds();
      expect(ids).toContain('task_offline_1');
    });

    it('falls back to localStorage cleanly when Cache Storage is unavailable', async () => {
      delete (globalThis as any).caches;

      const ok = await cacheVisitedTaskSession({
        taskId: 'task_local_fallback',
        prompt: 'Cached locally',
        messages: [{ id: 'm1', role: 'user', content: 'Cached locally' }],
      });

      expect(ok).toBe(true);
      const hydrated = await getCachedTaskSession('task_local_fallback');
      expect(hydrated?.prompt).toBe('Cached locally');
      expect(await listCachedTaskSessionIds()).toContain('task_local_fallback');
    });

    it('prunes visited session cache entries beyond MAX_CACHED_TASK_SESSIONS', async () => {
      for (let i = 0; i < MAX_CACHED_TASK_SESSIONS + 5; i++) {
        await cacheVisitedTaskSession({
          taskId: `task_prune_${i}`,
          prompt: `Prompt ${i}`,
          messages: [{ id: `m_${i}`, role: 'user', content: `Prompt ${i}` }],
        });
      }

      expect(memoryCacheStore.size).toBeLessThanOrEqual(MAX_CACHED_TASK_SESSIONS);
    });
  });

  describe('2. Service Worker Build, Registration & Netlify Deployment Wiring', () => {
    it('configures VitePWA injectManifest with src/sw.ts app shell precaching, SPA fallback, and visited task runtime caching', () => {
      const viteConfig = readFileSync(resolve(__dirname, '../vite.config.ts'), 'utf-8');
      const swSource = readFileSync(resolve(__dirname, '../src/sw.ts'), 'utf-8');
      expect(viteConfig).toContain("from 'vite-plugin-pwa'");
      expect(viteConfig).toContain('VitePWA(');
      expect(viteConfig).toContain("strategies: 'injectManifest'");
      expect(viteConfig).toContain("filename: 'sw.ts'");
      expect(viteConfig).toContain('devOptions:');
      expect(swSource).toContain('self.__WB_MANIFEST');
      expect(swSource).toContain("'/index.html'");
      expect(swSource).toContain('deku-static-assets');
      expect(swSource).toContain('deku-visited-task-routes');
      expect(swSource).toContain('deku-task-api-snapshots');
    });

    it('registers the service worker on startup in src/main.tsx and configures no-cache SW headers in netlify.toml', () => {
      const mainTsx = readFileSync(resolve(__dirname, '../src/main.tsx'), 'utf-8');
      const netlifyToml = readFileSync(resolve(__dirname, '../netlify.toml'), 'utf-8');
      const useAgentTask = readFileSync(resolve(__dirname, '../src/hooks/useAgentTask.ts'), 'utf-8');

      expect(mainTsx).toContain('registerOfflineServiceWorker()');
      expect(mainTsx).toContain('initBackgroundTaskSync()');
      expect(netlifyToml).toContain('for = "/sw.js"');
      expect(netlifyToml).toContain('Service-Worker-Allowed = "/"');
      expect(useAgentTask).toContain('getCachedTaskSession(id)');
      expect(useAgentTask).toContain('cacheVisitedTaskSession(');
    });

    it('prevents redirected or non-JS ServiceWorker registration in auth-proxied Cloud Run previews while allowing Netlify/localhost', async () => {
      const viteConfig = readFileSync(resolve(__dirname, '../vite.config.ts'), 'utf-8');
      expect(viteConfig).toContain('injectRegister: null');

      // Auth-proxied Cloud Run preview hosts must be detected; Netlify & localhost must not
      expect(isAuthProxiedPreviewHost('ais-dev-mwi7vm7ld5a5arsifaodpo-606708421040.asia-southeast1.run.app')).toBe(true);
      expect(isAuthProxiedPreviewHost('ais-pre-mwi7vm7ld5a5arsifaodpo-606708421040.asia-southeast1.run.app')).toBe(true);
      expect(isAuthProxiedPreviewHost('deku-ai.netlify.app')).toBe(false);
      expect(isAuthProxiedPreviewHost('localhost')).toBe(false);

      // Redirected or HTML responses must fail the pre-flight probe
      expect(
        isSupportedSwScriptResponse({
          ok: false,
          type: 'opaqueredirect',
          redirected: false,
          headers: new Headers(),
        })
      ).toBe(false);
      expect(
        isSupportedSwScriptResponse({
          ok: true,
          type: 'basic',
          redirected: true,
          headers: new Headers({ 'content-type': 'application/javascript' }),
        })
      ).toBe(false);
      expect(
        isSupportedSwScriptResponse({
          ok: true,
          type: 'basic',
          redirected: false,
          headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
        })
      ).toBe(false);

      // Direct 200 OK JavaScript response passes the pre-flight probe
      const okProbe = await probeServiceWorkerScript('/sw.js', async () =>
        new Response('self.addEventListener("fetch", () => {});', {
          status: 200,
          headers: { 'content-type': 'application/javascript; charset=utf-8' },
        })
      );
      expect(okProbe).toBe(true);

      const redirectedProbe = await probeServiceWorkerScript('/dev-sw.js?dev-sw', async () => ({
        ok: false,
        type: 'opaqueredirect',
        redirected: false,
        headers: new Headers(),
      }) as Response);
      expect(redirectedProbe).toBe(false);
    });
  });

  describe('3. High-Responsiveness Spring-Based Scale-Up Animation on Chat Message Bubbles', () => {
    it('animates a bubble only on first appearance and marks it settled afterward', () => {
      const settled = new Set<string>();
      expect(resolveBubbleSpringState(settled, 'user:msg-1')).toBe('enter');
      expect(resolveBubbleSpringState(settled, 'assistant:msg-2')).toBe('enter');

      settled.add('user:msg-1');
      expect(resolveBubbleSpringState(settled, 'user:msg-1')).toBe('settled');
      expect(resolveBubbleSpringState(settled, 'assistant:msg-2')).toBe('enter');
    });

    it('defines high-intensity damped spring scale-up keyframes with overshoot, rebound, and clean transform: none settle in src/index.css', () => {
      const css = readFileSync(resolve(__dirname, '../src/index.css'), 'utf-8');
      const motionCss = readFileSync(resolve(__dirname, '../src/manus-motion.css'), 'utf-8');
      const chatView = readFileSync(resolve(__dirname, '../src/components/agent/ChatView.tsx'), 'utf-8');

      expect(css).toContain('--manus-spring-bubble: cubic-bezier(0.18, 1.38, 0.32, 1);');
      expect(css).toMatch(/@keyframes\s+chat-message-slide-in[\s\S]*?scale\(0\.90\)[\s\S]*?scale\(1\.032\)[\s\S]*?scale\(0\.994\)[\s\S]*?transform:\s*none;/);
      expect(css).toMatch(/@keyframes\s+chat-user-bubble-in[\s\S]*?scale\(0\.89\)[\s\S]*?scale\(1\.036\)[\s\S]*?scale\(0\.993\)[\s\S]*?transform:\s*none;/);
      expect(css).toMatch(/@keyframes\s+chat-assistant-bubble-in[\s\S]*?scale\(0\.91\)[\s\S]*?scale\(1\.028\)[\s\S]*?scale\(0\.995\)[\s\S]*?transform:\s*none;/);
      expect(css).toContain('.chat-message-spring-settled');
      expect(motionCss).toContain(':not(.chat-message-spring-settled)');
      expect(chatView).toContain('data-bubble-spring={userSpringState}');
      expect(chatView).toContain('data-bubble-spring={assistantSpringState}');
      expect(chatView).toContain('settledBubbleIdsRef.current.add(');
    });
  });
});
