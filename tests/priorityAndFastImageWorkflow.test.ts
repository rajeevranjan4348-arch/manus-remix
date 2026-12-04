import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../src/lib/firebaseAuthorization', () => ({
  getFirebaseAuthorizationHeader: vi.fn().mockResolvedValue('Bearer test-firebase-token'),
}));

vi.mock('../src/middleware/auth', () => ({
  verifyBearerToken: vi.fn().mockResolvedValue({ uid: 'usr_priority_image_test' }),
}));

vi.mock('../server/distributedRateLimiter', () => ({
  checkSharedRateLimit: vi.fn().mockResolvedValue({ allowed: true, unavailable: false, retryAfterSeconds: 0 }),
}));

import { getFirebaseAuthorizationHeader } from '../src/lib/firebaseAuthorization';
import {
  categorizeSessionWithGemini,
  normalizeTaskPriorityLevel,
  type SessionCategorizationOptions,
  type SessionCategorizationResult,
} from '../server/geminiService';
import {
  BackgroundTaskEngine,
  resolveBackgroundTaskPriority,
} from '../server/queue/backgroundTaskEngine';
import { InMemoryCollectionStore } from '../server/infrastructure/durableCollectionStore';
import { InMemoryDurableStore } from '../server/sandbox/durableStore';
import { PermissionsGatewayService } from '../server/permissionsGateway';
import { LiveSyncHub } from '../server/realtime/liveSyncHub';
import tagTaskHandler from '../netlify/functions/tag-task';
import imageGenerationHandler from '../netlify/functions/image-generation';
import {
  editImageWithGemini,
  generateImageBatchWithGemini,
  generateImageWithGemini,
  parseReferenceImageInput,
  resetPaidImageModelCooldown,
} from '../server/imageGenerationService';
import {
  getSessionPriority,
  normalizeTaskPriority,
  suggestTaskCategoriesBeforeStart,
  TASK_CATEGORIES_SUGGESTED_EVENT,
} from '../src/lib/taskTaggingService';
import { taskTagger } from '../src/services/taskTagger';

const SAMPLE_SVG_DATA_URL = `data:image/svg+xml;base64,${Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" fill="#111827"/></svg>',
  'utf-8',
).toString('base64')}`;

describe('Task Priority Levels (High/Medium/Low) & Fast High-Volume Image Create/Edit', () => {
  const storageMap = new Map<string, string>();
  let dispatchedEvents: any[] = [];

  beforeEach(() => {
    storageMap.clear();
    dispatchedEvents = [];
    resetPaidImageModelCooldown();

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

  describe('Task priority levels in task creation and categorization', () => {
    it('normalizes High, Medium, and Low priority levels consistently across server and client', () => {
      expect(normalizeTaskPriorityLevel('High')).toBe('High');
      expect(normalizeTaskPriorityLevel('urgent')).toBe('High');
      expect(normalizeTaskPriorityLevel('Medium')).toBe('Medium');
      expect(normalizeTaskPriorityLevel('normal')).toBe('Medium');
      expect(normalizeTaskPriorityLevel('Low')).toBe('Low');

      expect(normalizeTaskPriority('high')).toBe('High');
      expect(normalizeTaskPriority('medium')).toBe('Medium');
      expect(normalizeTaskPriority('low')).toBe('Low');
      expect(normalizeTaskPriority(undefined)).toBe('Medium');

      // Firestore background_tasks requires priority in ['low', 'normal', 'high', 'urgent']
      expect(resolveBackgroundTaskPriority('High')).toEqual({ priority: 'high', priorityLevel: 'High' });
      expect(resolveBackgroundTaskPriority('Medium')).toEqual({ priority: 'normal', priorityLevel: 'Medium' });
      expect(resolveBackgroundTaskPriority('Low')).toEqual({ priority: 'low', priorityLevel: 'Low' });
    });

    it('includes priority metadata in categorizeSessionWithGemini and POST /api/tag-task', async () => {
      const direct = await categorizeSessionWithGemini({
        sessionId: 'task_prio_direct',
        title: 'Production Incident Root Cause',
        prompt: 'Debug the TypeScript database timeout bug in production',
        stage: 'pre_start',
        priority: 'High',
      });
      expect(direct.priority).toBe('High');
      expect(direct.tags).toContain('Coding');

      const req = new Request('https://app.test/api/tag-task', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-token',
        },
        body: JSON.stringify({
          sessionId: 'task_prio_api',
          title: 'Monthly KPI Summary',
          prompt: 'Analyze monthly sales revenue spreadsheet metrics and forecast Q1',
          stage: 'pre_start',
          priority: 'Low',
        }),
      });

      const res = await tagTaskHandler(req);
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.priority).toBe('Low');
      expect(data.suggestedCategories).toContain('Analysis');
    });

    it('BackgroundTaskEngine accepts High/Medium/Low priority and forwards it to pre-start categorization', async () => {
      const store = new InMemoryCollectionStore();
      const categorizer = vi.fn(async (opts: SessionCategorizationOptions): Promise<SessionCategorizationResult> => {
        expect(opts.stage).toBe('pre_start');
        expect(opts.priority).toBe('Medium');
        return {
          tags: ['Research'],
          primaryCategory: 'Research',
          source: 'gemini',
          stage: 'pre_start',
          priority: 'Medium',
        };
      });

      const engine = new BackgroundTaskEngine({
        store,
        auditStore: new InMemoryDurableStore(),
        permissions: new PermissionsGatewayService({ collectionStore: store }),
        syncHub: new LiveSyncHub({ store: new InMemoryCollectionStore() }),
        categorizer,
      });

      const created = await engine.enqueueTask(
        { userId: 'usr_prio_queue' },
        {
          title: 'Competitor Landscape',
          prompt: 'Research top 5 vector databases and compare pricing',
          priority: 'Medium',
          skipDispatch: true,
        },
      );

      expect(categorizer).toHaveBeenCalledTimes(1);
      expect(created.priorityLevel).toBe('Medium');
      expect(created.task.priority).toBe('normal'); // Firestore-compliant priority
      expect(created.task.payload.priorityLevel).toBe('Medium');
      expect(created.task.history[0].metadata).toMatchObject({
        priorityLevel: 'Medium',
        suggestedCategories: ['Research'],
      });
    });

    it('client pre-start workflow sends priority metadata to /api/tag-task, persists it, and emits event', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          tags: ['Automation'],
          suggestedCategories: ['Automation'],
          primaryCategory: 'Automation',
          priority: 'High',
          source: 'gemini',
          stage: 'pre_start',
        }),
      });
      vi.stubGlobal('fetch', mockFetch);

      const suggestion = await suggestTaskCategoriesBeforeStart({
        id: 'task_client_prio_1',
        title: 'Urgent Webhook Recovery',
        prompt: 'Automate webhook replay workflow for failed Gmail notifications',
        priority: 'High',
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const sentBody = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(sentBody.priority).toBe('High');
      expect(sentBody.stage).toBe('pre_start');

      expect(suggestion.priority).toBe('High');
      expect(getSessionPriority('task_client_prio_1')).toBe('High');

      const evt = dispatchedEvents.find((e) => e?.type === TASK_CATEGORIES_SUGGESTED_EVENT);
      expect(evt?.detail?.priority).toBe('High');

      // Also verify taskTagger wrapper passes priority
      const wrapped = await taskTagger.suggestCategoriesBeforeStart('Draft release blog post', {
        taskId: 'task_client_prio_2',
        priority: 'Low',
      });
      expect(wrapped.priority).toBe('Low');
      expect(getSessionPriority('task_client_prio_2')).toBe('Low');
    });
  });

  describe('Speed-optimized, high-volume image creation and editing', () => {
    it('parses both data URLs and inlineData objects for image editing inputs', () => {
      const fromUrl = parseReferenceImageInput(SAMPLE_SVG_DATA_URL);
      expect(fromUrl?.mimeType).toBe('image/svg+xml');
      expect(fromUrl?.data.length).toBeGreaterThan(10);

      const fromObj = parseReferenceImageInput({ mimeType: 'image/png', data: 'iVBORw0KGgo=' });
      expect(fromObj).toEqual({ mimeType: 'image/png', data: 'iVBORw0KGgo=' });

      expect(parseReferenceImageInput('not-a-data-url')).toBeNull();
    });

    it('creates and edits images in fast mode without blocking on paid raster models', async () => {
      const created = await generateImageWithGemini({
        prompt: 'Minimalist emerald geometric mountain sunrise banner',
        aspectRatio: '16:9',
        speedMode: 'fast',
        skipPaidModels: true,
      });

      expect(created.success).toBe(true);
      expect(created.operation).toBe('create');
      expect(created.speedMode).toBe('fast');
      expect(created.isEdited).toBe(false);
      expect(created.imageDataUrl.startsWith('data:image/')).toBe(true);

      const edited = await editImageWithGemini({
        prompt: 'Add a warm golden sunset glow and subtle horizon line',
        sourceImage: SAMPLE_SVG_DATA_URL,
        aspectRatio: '16:9',
        speedMode: 'fast',
        skipPaidModels: true,
      });

      expect(edited.success).toBe(true);
      expect(edited.operation).toBe('edit');
      expect(edited.isEdited).toBe(true);
      expect(edited.speedMode).toBe('fast');
      expect(edited.imageDataUrl.startsWith('data:image/')).toBe(true);

      await expect(
        editImageWithGemini({
          prompt: 'Make it brighter',
          skipPaidModels: true,
        }),
      ).rejects.toThrow(/sourceImage|referenceImages/i);
    });

    it('processes high-volume mixed create and edit batches concurrently with per-item error isolation', async () => {
      const batch = await generateImageBatchWithGemini({
        speedMode: 'fast',
        concurrency: 4,
        requests: [
          { prompt: 'Neon cyberpunk skyline 16:9', aspectRatio: '16:9', skipPaidModels: true },
          { prompt: 'Transform sky to twilight purple', sourceImage: SAMPLE_SVG_DATA_URL, skipPaidModels: true },
          { prompt: '   ', skipPaidModels: true }, // Invalid prompt should isolate cleanly
          { prompt: 'Minimalist monochrome geometric badge', aspectRatio: '1:1', skipPaidModels: true },
        ],
      });

      expect(batch.totalCount).toBe(4);
      expect(batch.succeededCount).toBe(3);
      expect(batch.failedCount).toBe(1);
      expect(batch.speedMode).toBe('fast');
      expect(batch.concurrency).toBe(4);
      expect(batch.results[0].ok).toBe(true);
      expect(batch.results[0].result?.operation).toBe('create');
      expect(batch.results[1].ok).toBe(true);
      expect(batch.results[1].result?.operation).toBe('edit');
      expect(batch.results[1].result?.isEdited).toBe(true);
      expect(batch.results[2].ok).toBe(false);
      expect(batch.results[3].ok).toBe(true);
    });

    it('POST /api/image-generation supports single edit and high-volume batch requests', async () => {
      const editReq = new Request('https://app.test/api/image-generation', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-token',
        },
        body: JSON.stringify({
          operation: 'edit',
          prompt: 'Turn this into a deep ocean sunset theme',
          sourceImage: SAMPLE_SVG_DATA_URL,
          speedMode: 'fast',
          skipPaidModels: true,
        }),
      });
      const editRes = await imageGenerationHandler(editReq);
      expect(editRes.status).toBe(200);
      const editData = await editRes.json();
      expect(editData.success).toBe(true);
      expect(editData.operation).toBe('edit');
      expect(editData.isEdited).toBe(true);
      expect(editData.speedMode).toBe('fast');

      const batchReq = new Request('https://app.test/api/image-generation', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-token',
        },
        body: JSON.stringify({
          speedMode: 'fast',
          concurrency: 3,
          skipPaidModels: true,
          requests: [
            { prompt: 'Minimalist green forest icon' },
            { prompt: 'Warm desert dunes landscape', aspectRatio: '16:9' },
            { prompt: 'Recolor background to midnight blue', sourceImage: SAMPLE_SVG_DATA_URL },
          ],
        }),
      });
      const batchRes = await imageGenerationHandler(batchReq);
      expect(batchRes.status).toBe(200);
      const batchData = await batchRes.json();
      expect(batchData.success).toBe(true);
      expect(batchData.totalCount).toBe(3);
      expect(batchData.succeededCount).toBe(3);
      expect(batchData.results[2].result.isEdited).toBe(true);
    });
  });
});
