import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

vi.mock('../src/lib/firebaseAuthorization', () => ({
  getFirebaseAuthorizationHeader: vi.fn().mockResolvedValue('Bearer test-firebase-token'),
}));

vi.mock('../src/middleware/auth', () => ({
  verifyBearerToken: vi.fn().mockResolvedValue({ uid: 'usr_pretag_test' }),
}));

vi.mock('../server/distributedRateLimiter', () => ({
  checkSharedRateLimit: vi.fn().mockResolvedValue({ allowed: true, unavailable: false, retryAfterSeconds: 0 }),
}));

import { getFirebaseAuthorizationHeader } from '../src/lib/firebaseAuthorization';
import {
  categorizeSessionWithGemini,
  type SessionCategorizationOptions,
  type SessionCategorizationResult,
} from '../server/geminiService';
import { BackgroundTaskEngine } from '../server/queue/backgroundTaskEngine';
import { InMemoryCollectionStore } from '../server/infrastructure/durableCollectionStore';
import { InMemoryDurableStore } from '../server/sandbox/durableStore';
import { PermissionsGatewayService } from '../server/permissionsGateway';
import { LiveSyncHub } from '../server/realtime/liveSyncHub';
import tagTaskHandler from '../netlify/functions/tag-task';
import {
  suggestTaskCategoriesBeforeStart,
  getStoredSessionTags,
  TASK_CATEGORIES_SUGGESTED_EVENT,
} from '../src/lib/taskTaggingService';
import { taskTagger } from '../src/services/taskTagger';

const FIRESTORE_BACKGROUND_TASK_ALLOWED_KEYS = new Set([
  'taskId',
  'userId',
  'type',
  'title',
  'prompt',
  'payload',
  'status',
  'phase',
  'priority',
  'priorityScore',
  'progress',
  'idempotencyKey',
  'scheduleId',
  'attempt',
  'maxAttempts',
  'baseBackoffMs',
  'timeoutMs',
  'nextAttemptAt',
  'leaseOwner',
  'leaseExpiresAt',
  'workerDispatchState',
  'workerDispatchDetail',
  'result',
  'error',
  'createdAt',
  'updatedAt',
  'startedAt',
  'completedAt',
  'cancelledAt',
  'history',
]);

describe('Automated Pre-Start Gemini Task Categorization Workflow', () => {
  const storageMap = new Map<string, string>();
  let dispatchedEvents: any[] = [];

  beforeEach(() => {
    storageMap.clear();
    dispatchedEvents = [];

    const mockLocalStorage = {
      getItem: (key: string) => storageMap.get(key) ?? null,
      setItem: (key: string, val: string) => storageMap.set(key, val),
      removeItem: (key: string) => storageMap.delete(key),
      clear: () => storageMap.clear(),
    };

    vi.stubGlobal('window', {
      localStorage: mockLocalStorage,
      dispatchEvent: vi.fn((evt: any) => {
        dispatchedEvents.push(evt);
        return true;
      }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal('localStorage', mockLocalStorage);
    vi.mocked(getFirebaseAuthorizationHeader).mockResolvedValue('Bearer test-firebase-token');
  });

  describe('Server-side Gemini pre-start categorization', () => {
    it('supports prompt-only pre_start categorization before task execution begins', async () => {
      const result = await categorizeSessionWithGemini({
        sessionId: 'task_prestart_1',
        title: 'Build Postgres migration script',
        prompt: 'Write a TypeScript SQL migration script and unit tests for our Express API',
        stage: 'pre_start',
      });

      expect(result.stage).toBe('pre_start');
      expect(result.tags).toContain('Coding');
      expect(result.primaryCategory).toBe(result.tags[0]);
      expect(['gemini', 'fallback']).toContain(result.source);
    });

    it('POST /api/tag-task handles stage=pre_start and returns suggestedCategories', async () => {
      const req = new Request('https://app.test/api/tag-task', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-token',
        },
        body: JSON.stringify({
          sessionId: 'task_api_prestart',
          title: 'Q4 Revenue Analysis',
          prompt: 'Analyze the Q4 revenue CSV dataset and forecast growth trends',
          stage: 'pre_start',
        }),
      });

      const res = await tagTaskHandler(req);
      expect(res.status).toBe(200);
      const data = await res.json();

      expect(data.stage).toBe('pre_start');
      expect(Array.isArray(data.suggestedCategories)).toBe(true);
      expect(data.suggestedCategories).toEqual(data.tags);
      expect(data.suggestedCategories).toContain('Analysis');
      expect(data.primaryCategory).toBe(data.tags[0]);
    });
  });

  describe('BackgroundTaskEngine automated pre-start workflow', () => {
    const ctx = { userId: 'usr_prestart_engine', authToken: undefined };

    it('invokes Gemini-based categorizer BEFORE persisting or dispatching the task and preserves Firestore schema allowlist', async () => {
      const callOrder: string[] = [];
      const store = new InMemoryCollectionStore();
      const originalPut = store.put.bind(store);
      vi.spyOn(store, 'put').mockImplementation(async (...args) => {
        if (args[1] === 'background_tasks' && !callOrder.includes('store.put')) {
          callOrder.push('store.put');
        }
        return originalPut(...args);
      });

      const categorizer = vi.fn(async (options: SessionCategorizationOptions): Promise<SessionCategorizationResult> => {
        callOrder.push('categorizer');
        expect(options.stage).toBe('pre_start');
        expect(options.prompt).toContain('GraphQL');
        return {
          tags: ['Coding', 'Analysis'],
          primaryCategory: 'Coding',
          source: 'gemini',
          stage: 'pre_start',
        };
      });

      const dispatcher = {
        getProviderName: () => 'external_worker' as const,
        isConfigured: () => true,
        dispatch: vi.fn(async (task: any) => {
          callOrder.push('dispatcher.dispatch');
          // Worker receives task already enriched with pre-start Gemini categories!
          expect(task.payload.suggestedCategories).toEqual(['Coding', 'Analysis']);
          return {
            dispatched: true,
            provider: 'external_worker' as const,
            detail: 'Dispatched cleanly',
          };
        }),
      };

      const engine = new BackgroundTaskEngine({
        store,
        auditStore: new InMemoryDurableStore(),
        permissions: new PermissionsGatewayService({ collectionStore: store }),
        syncHub: new LiveSyncHub({ store: new InMemoryCollectionStore() }),
        dispatcher,
        categorizer,
      });

      const created = await engine.enqueueTask(ctx, {
        title: 'Optimize GraphQL API',
        prompt: 'Profile and optimize our GraphQL TypeScript resolver latency',
        payload: { repo: 'manus-remix' },
        idempotencyKey: 'idem-pretag-001',
      });

      // Strict ordering: categorizer MUST run BEFORE store.put and BEFORE dispatcher.dispatch
      expect(callOrder).toEqual(['categorizer', 'store.put', 'dispatcher.dispatch']);
      expect(categorizer).toHaveBeenCalledTimes(1);

      // Returned & persisted pre-start suggestions
      expect(created.suggestedCategories).toEqual(['Coding', 'Analysis']);
      expect(created.primaryCategory).toBe('Coding');
      expect(created.categorySource).toBe('gemini');
      expect(created.task.payload).toMatchObject({
        repo: 'manus-remix',
        suggestedCategories: ['Coding', 'Analysis'],
        primaryCategory: 'Coding',
        categorySource: 'gemini',
      });
      expect(typeof created.task.payload.preTaggedAt).toBe('string');

      // Initial queued history entry records pre-start category metadata
      expect(created.task.history[0].event).toBe('queued');
      expect(created.task.history[0].metadata).toMatchObject({
        suggestedCategories: ['Coding', 'Analysis'],
        primaryCategory: 'Coding',
        categorySource: 'gemini',
        stage: 'pre_start',
      });

      // All top-level BackgroundTaskRecord keys stay strictly within firestore.rules isValidBackgroundTask allowlist
      for (const key of Object.keys(created.task)) {
        expect(FIRESTORE_BACKGROUND_TASK_ALLOWED_KEYS.has(key)).toBe(true);
      }

      // Idempotent duplicate call returns existing pre-start suggestions without re-running Gemini
      const dup = await engine.enqueueTask(ctx, {
        title: 'Optimize GraphQL API',
        prompt: 'Profile and optimize our GraphQL TypeScript resolver latency',
        idempotencyKey: 'idem-pretag-001',
      });
      expect(dup.deduplicated).toBe(true);
      expect(dup.suggestedCategories).toEqual(['Coding', 'Analysis']);
      expect(dup.primaryCategory).toBe('Coding');
      expect(dup.categorySource).toBe('gemini');
      expect(categorizer).toHaveBeenCalledTimes(1);
    });

    it('gracefully falls back when the Gemini categorizer times out or throws without blocking task creation', async () => {
      const slowCategorizer = vi.fn(
        () =>
          new Promise<SessionCategorizationResult>(() => {
            // Never resolves — forces bounded preTagTimeoutMs fallback
          }),
      );

      const store = new InMemoryCollectionStore();
      const engine = new BackgroundTaskEngine({
        store,
        auditStore: new InMemoryDurableStore(),
        permissions: new PermissionsGatewayService({ collectionStore: store }),
        syncHub: new LiveSyncHub({ store: new InMemoryCollectionStore() }),
        categorizer: slowCategorizer,
        preTagTimeoutMs: 120,
      });

      const created = await engine.enqueueTask(ctx, {
        title: 'Design Dashboard UI',
        prompt: 'Create a responsive Tailwind UI layout mockup and color palette',
        skipDispatch: true,
      });

      expect(slowCategorizer).toHaveBeenCalledTimes(1);
      expect(created.task.status).toBe('queued');
      expect(created.categorySource).toBe('fallback');
      expect(created.suggestedCategories).toContain('Design');
      expect(created.task.payload.suggestedCategories).toContain('Design');
    });

    it('allows explicit opt-out via skipPreTagging: true', async () => {
      const categorizer = vi.fn();
      const store = new InMemoryCollectionStore();
      const engine = new BackgroundTaskEngine({
        store,
        auditStore: new InMemoryDurableStore(),
        permissions: new PermissionsGatewayService({ collectionStore: store }),
        syncHub: new LiveSyncHub({ store: new InMemoryCollectionStore() }),
        categorizer,
      });

      const created = await engine.enqueueTask(ctx, {
        title: 'Internal Housekeeping',
        prompt: 'Run internal cache cleanup',
        skipDispatch: true,
        skipPreTagging: true,
      });

      expect(categorizer).not.toHaveBeenCalled();
      expect(created.suggestedCategories).toBeUndefined();
      expect(created.task.payload.suggestedCategories).toBeUndefined();
    });
  });

  describe('Client-side pre-start workflow & useAgentTask wiring', () => {
    it('suggestTaskCategoriesBeforeStart calls /api/tag-task with stage=pre_start, persists tags, and emits event', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          tags: ['Research', 'Writing'],
          suggestedCategories: ['Research', 'Writing'],
          primaryCategory: 'Research',
          source: 'gemini',
          stage: 'pre_start',
        }),
      });
      vi.stubGlobal('fetch', mockFetch);

      const suggestion = await suggestTaskCategoriesBeforeStart({
        id: 'task_client_prestart_1',
        title: 'AI Safety Literature Review',
        prompt: 'Research recent AI safety papers and draft an executive summary',
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch.mock.calls[0][0]).toBe('/api/tag-task');
      const sentBody = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(sentBody.stage).toBe('pre_start');
      expect(sentBody.sessionId).toBe('task_client_prestart_1');

      expect(suggestion.suggestedCategories).toEqual(['Research', 'Writing']);
      expect(suggestion.primaryCategory).toBe('Research');
      expect(suggestion.source).toBe('gemini');
      expect(suggestion.stage).toBe('pre_start');

      // Persisted immediately to localStorage session tags
      expect(getStoredSessionTags()['task_client_prestart_1']).toEqual(['Research', 'Writing']);

      // Dispatched reactive suggestion event on window
      const suggestionEvent = dispatchedEvents.find((e) => e?.type === TASK_CATEGORIES_SUGGESTED_EVENT);
      expect(suggestionEvent).toBeDefined();
      expect(suggestionEvent.detail.suggestedCategories).toEqual(['Research', 'Writing']);
    });

    it('taskTagger.suggestCategoriesBeforeStart falls back deterministically when network fails', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network offline')));

      const suggestion = await taskTagger.suggestCategoriesBeforeStart(
        'Automate Gmail and Google Calendar workflow triggers with webhooks',
        { taskId: 'task_offline_prestart', title: 'Workspace Automation' },
      );

      expect(suggestion.stage).toBe('pre_start');
      expect(suggestion.source).toBe('fallback');
      expect(suggestion.suggestedCategories).toContain('Automation');
      expect(getStoredSessionTags()['task_offline_prestart']).toContain('Automation');
    });

    it('useAgentTask.ts triggers suggestTaskCategoriesBeforeStart inside startTask before execution begins', () => {
      const hookPath = path.resolve(process.cwd(), 'src/hooks/useAgentTask.ts');
      const source = fs.readFileSync(hookPath, 'utf8');

      const preStartCallIdx = source.indexOf('suggestTaskCategoriesBeforeStart({');
      const persistTaskIdx = source.indexOf('const persistInitialTask = async () => {');
      expect(preStartCallIdx).toBeGreaterThan(-1);
      expect(persistTaskIdx).toBeGreaterThan(preStartCallIdx);
      expect(source).toContain("stage: 'pre_start'");
    });
  });
});
