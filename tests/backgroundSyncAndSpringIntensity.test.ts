import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  BACKGROUND_SYNC_TAG,
  MAX_SYNC_RETRIES,
  OFFLINE_SYNC_DB_NAME,
  OFFLINE_SYNC_STORE_NAME,
  clearQueuedTaskUpdates,
  enqueueOfflineTaskUpdate,
  getPendingTaskUpdates,
  isNetworkOrOfflineError,
  isPermissionDeniedError,
  reconcileQueuedTaskUpdatesWithFirestore,
} from '../src/lib/backgroundTaskSync';

describe('Background Sync Offline Queue, Firestore Reconciliation & High-Refresh Spring Intensity', () => {
  const originalWindow = (globalThis as any).window;
  let memoryLocalStorage: Map<string, string>;
  let dispatchedEvents: Array<{ type: string; detail: any }>;
  let registeredSyncTags: string[];
  let postedSwMessages: any[];

  beforeEach(async () => {
    memoryLocalStorage = new Map();
    dispatchedEvents = [];
    registeredSyncTags = [];
    postedSwMessages = [];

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
      dispatchEvent: (event: any) => {
        dispatchedEvents.push({ type: event?.type, detail: event?.detail });
        return true;
      },
    };

    vi.stubGlobal('navigator', {
      onLine: true,
      serviceWorker: {
        controller: {
          postMessage: (msg: any) => {
            postedSwMessages.push(msg);
          },
        },
        ready: Promise.resolve({
          sync: {
            register: async (tag: string) => {
              registeredSyncTags.push(tag);
            },
          },
        }),
      },
    });

    await clearQueuedTaskUpdates();
  });

  afterEach(async () => {
    await clearQueuedTaskUpdates();
    vi.unstubAllGlobals();
    if (originalWindow === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = originalWindow;
    }
  });

  describe('1. Increased .chat-message-enter Spring Intensity (60Hz/90Hz/120Hz)', () => {
    it('uses a higher-intensity damped spring curve and multi-stage overshoot/rebound keyframes without breaking text selection', () => {
      const css = readFileSync(resolve(__dirname, '../src/index.css'), 'utf-8');

      // Stronger underdamped cubic-bezier spring timing function
      expect(css).toContain('--manus-spring-bubble: cubic-bezier(0.18, 1.38, 0.32, 1);');

      // .chat-message-enter uses 340ms damped spring and never introduces WebView text-selection traps
      const enterBlocks = css.match(/\.chat-message-enter\s*\{[^}]*\}/g) || [];
      const activeEnterBlocks = enterBlocks.filter((block) => !block.includes('animation: none'));
      const reducedMotionBlocks = enterBlocks.filter((block) => block.includes('animation: none'));
      expect(activeEnterBlocks.length).toBeGreaterThanOrEqual(2);
      expect(reducedMotionBlocks.length).toBeGreaterThanOrEqual(1);
      for (const block of activeEnterBlocks) {
        expect(block).toContain('340ms');
        expect(block).toContain('cubic-bezier(0.18, 1.38, 0.32, 1)');
        expect(block).not.toContain('backface-visibility');
        expect(block).not.toContain('contain:');
      }

      // Multi-stage spring overshoot (52%) + subtle counter-rebound (76%) + clean GPU release (transform: none)
      expect(css).toMatch(
        /@keyframes\s+chat-message-slide-in[\s\S]*?from[\s\S]*?translate3d\(0,\s*16px,\s*0\)\s*scale\(0\.90\)[\s\S]*?52%[\s\S]*?scale\(1\.032\)[\s\S]*?76%[\s\S]*?scale\(0\.994\)[\s\S]*?to[\s\S]*?transform:\s*none;/
      );
    });
  });

  describe('2. Offline Task Update Queueing & Background Sync Registration', () => {
    it('queues task updates, coalesces repeated offline edits to the same task, and registers the Background Sync tag', async () => {
      const first = await enqueueOfflineTaskUpdate({
        opType: 'upsert_conversation',
        taskId: 'task_offline_sync_1',
        userId: 'user_abc',
        payload: { id: 'task_offline_sync_1', title: 'Draft v1', status: 'running' },
        updatedAt: '2026-11-29T10:00:00.000Z',
      });
      const second = await enqueueOfflineTaskUpdate({
        opType: 'upsert_conversation',
        taskId: 'task_offline_sync_1',
        userId: 'user_abc',
        payload: { id: 'task_offline_sync_1', title: 'Draft v2 final', status: 'completed' },
        updatedAt: '2026-11-29T10:01:00.000Z',
      });

      expect(first?.id).toBe('user_abc:conversation:task_offline_sync_1');
      expect(second?.id).toBe('user_abc:conversation:task_offline_sync_1');

      const pending = await getPendingTaskUpdates();
      expect(pending).toHaveLength(1);
      expect(pending[0].payload.title).toBe('Draft v2 final');
      expect(pending[0].payload.status).toBe('completed');

      // Allow microtasks for SW postMessage and sync.register
      await Promise.resolve();
      expect(postedSwMessages.some((m) => m?.type === 'QUEUE_TASK_UPDATE')).toBe(true);
      expect(registeredSyncTags).toContain(BACKGROUND_SYNC_TAG);
    });

    it('rejects invalid or path-traversal task IDs cleanly', async () => {
      const bad = await enqueueOfflineTaskUpdate({
        opType: 'upsert_conversation',
        taskId: '../malicious/id',
        payload: { title: 'Bad' },
      });
      expect(bad).toBeNull();
      expect(await getPendingTaskUpdates()).toHaveLength(0);
    });

    it('classifies network/offline errors vs permission-denied errors accurately', () => {
      expect(isNetworkOrOfflineError({ code: 'unavailable', message: 'client is offline' })).toBe(true);
      expect(isPermissionDeniedError({ code: 'permission-denied', message: 'Missing or insufficient permissions' })).toBe(true);
      expect(isNetworkOrOfflineError({ code: 'permission-denied', message: 'PERMISSION_DENIED' })).toBe(false);
    });
  });

  describe('3. Firestore Reconciliation & Conflict Resolution', () => {
    it('reconciles queued conversations before child messages and task notes in dependency-safe order', async () => {
      const executionOrder: string[] = [];

      await enqueueOfflineTaskUpdate({
        opType: 'upsert_message',
        taskId: 'task_reconcile_1',
        messageId: 'msg_1',
        userId: 'user_123',
        payload: {
          id: 'msg_1',
          conversationId: 'task_reconcile_1',
          role: 'user',
          content: 'Offline prompt',
          timestamp: '2026-11-29T10:02:00.000Z',
          status: 'success',
        },
        updatedAt: '2026-11-29T10:02:00.000Z',
      });

      await enqueueOfflineTaskUpdate({
        opType: 'upsert_conversation',
        taskId: 'task_reconcile_1',
        userId: 'user_123',
        payload: {
          id: 'task_reconcile_1',
          title: 'Offline Session',
          mode: 'work',
          status: 'completed',
          createdAt: '2026-11-29T10:00:00.000Z',
          updatedAt: '2026-11-29T10:01:00.000Z',
        },
        updatedAt: '2026-11-29T10:01:00.000Z',
      });

      await enqueueOfflineTaskUpdate({
        opType: 'upsert_task_note',
        taskId: 'task_reconcile_1',
        noteId: 'note_task_reconcile_1',
        userId: 'user_123',
        payload: {
          noteId: 'note_task_reconcile_1',
          taskId: 'task_reconcile_1',
          userId: 'user_123',
          content: '# Offline Notes',
          createdAt: '2026-11-29T10:03:00.000Z',
          updatedAt: '2026-11-29T10:03:00.000Z',
        },
        updatedAt: '2026-11-29T10:03:00.000Z',
      });

      const result = await reconcileQueuedTaskUpdatesWithFirestore({
        isOnline: () => true,
        getCurrentUserId: () => 'user_123',
        getRemoteConversation: async () => null,
        saveConversation: async (conv) => {
          executionOrder.push(`conv:${conv.id}`);
        },
        saveMessage: async (msg) => {
          executionOrder.push(`msg:${msg.id}`);
        },
        getRemoteTaskNote: async () => null,
        saveTaskNote: async (_uid, note) => {
          executionOrder.push(`note:${note.noteId}`);
        },
      });

      expect(result.ok).toBe(true);
      expect(result.syncedCount).toBe(3);
      expect(result.remainingCount).toBe(0);
      expect(executionOrder).toEqual([
        'conv:task_reconcile_1',
        'msg:msg_1',
        'note:note_task_reconcile_1',
      ]);
      expect(await getPendingTaskUpdates()).toHaveLength(0);
    });

    it('preserves newer remote Firestore state during conflict reconciliation without overwriting', async () => {
      await enqueueOfflineTaskUpdate({
        opType: 'upsert_conversation',
        taskId: 'task_conflict_1',
        userId: 'user_123',
        payload: {
          id: 'task_conflict_1',
          title: 'Stale Offline Draft',
          status: 'running',
          createdAt: '2026-11-29T09:00:00.000Z',
          updatedAt: '2026-11-29T09:05:00.000Z',
        },
        updatedAt: '2026-11-29T09:05:00.000Z',
      });

      const saveConversation = vi.fn(async () => {});
      const result = await reconcileQueuedTaskUpdatesWithFirestore({
        isOnline: () => true,
        getCurrentUserId: () => 'user_123',
        getRemoteConversation: async () => ({
          id: 'task_conflict_1',
          title: 'Newer Cross-Device Completed Task',
          mode: 'work',
          status: 'completed',
          createdAt: '2026-11-29T09:00:00.000Z',
          updatedAt: '2026-11-29T10:30:00.000Z',
        }),
        saveConversation,
      });

      expect(result.ok).toBe(true);
      expect(result.skippedConflictCount).toBe(1);
      expect(result.syncedCount).toBe(0);
      expect(result.remainingCount).toBe(0);
      expect(saveConversation).not.toHaveBeenCalled();
    });

    it('retains transiently failing items for retry and drops permission-denied or exhausted items cleanly', async () => {
      await enqueueOfflineTaskUpdate({
        opType: 'delete_conversation',
        taskId: 'task_retry_1',
        userId: 'user_123',
        payload: { id: 'task_retry_1' },
      });
      await enqueueOfflineTaskUpdate({
        opType: 'delete_conversation',
        taskId: 'task_denied_2',
        userId: 'user_123',
        payload: { id: 'task_denied_2' },
      });

      const firstPass = await reconcileQueuedTaskUpdatesWithFirestore({
        isOnline: () => true,
        getCurrentUserId: () => 'user_123',
        deleteConversation: async (id) => {
          if (id === 'task_retry_1') {
            throw Object.assign(new Error('Network unavailable'), { code: 'unavailable' });
          }
          throw Object.assign(new Error('Missing or insufficient permissions'), { code: 'permission-denied' });
        },
      });

      expect(firstPass.ok).toBe(false);
      expect(firstPass.failedCount).toBe(1);
      expect(firstPass.droppedCount).toBe(1);
      expect(firstPass.remainingCount).toBe(1);

      const remaining = await getPendingTaskUpdates();
      expect(remaining).toHaveLength(1);
      expect(remaining[0].taskId).toBe('task_retry_1');
      expect(remaining[0].attempts).toBe(1);

      // Exhaust remaining attempts cleanly up to MAX_SYNC_RETRIES
      for (let i = 1; i < MAX_SYNC_RETRIES; i++) {
        await reconcileQueuedTaskUpdatesWithFirestore({
          isOnline: () => true,
          getCurrentUserId: () => 'user_123',
          deleteConversation: async () => {
            throw Object.assign(new Error('Still unavailable'), { code: 'unavailable' });
          },
        });
      }
      expect(await getPendingTaskUpdates()).toHaveLength(0);
    });

    it('defers reconciliation when client is offline or user is unauthenticated', async () => {
      await enqueueOfflineTaskUpdate({
        opType: 'upsert_conversation',
        taskId: 'task_deferred_1',
        userId: 'user_abc',
        payload: { id: 'task_deferred_1', title: 'Wait for network' },
      });

      const offlineRes = await reconcileQueuedTaskUpdatesWithFirestore({
        isOnline: () => false,
        getCurrentUserId: () => 'user_123',
      });
      expect(offlineRes.skippedReason).toBe('offline');
      expect(offlineRes.remainingCount).toBe(1);

      const unauthRes = await reconcileQueuedTaskUpdatesWithFirestore({
        isOnline: () => true,
        getCurrentUserId: () => null,
      });
      expect(unauthRes.skippedReason).toBe('unauthenticated');
      expect(unauthRes.remainingCount).toBe(1);
    });
  });

  describe('4. Service Worker Background Sync Event Wiring', () => {
    it('wires sync event, IndexedDB queue store, and client Firestore reconciliation messaging in src/sw.ts', () => {
      const swSource = readFileSync(resolve(__dirname, '../src/sw.ts'), 'utf-8');
      const firestoreService = readFileSync(resolve(__dirname, '../src/lib/firestoreService.ts'), 'utf-8');

      expect(swSource).toContain("addEventListener('sync'");
      expect(swSource).toContain(BACKGROUND_SYNC_TAG);
      expect(swSource).toContain(OFFLINE_SYNC_DB_NAME);
      expect(swSource).toContain(OFFLINE_SYNC_STORE_NAME);
      expect(swSource).toContain('DEKU_BACKGROUND_SYNC_RECONCILE');
      expect(swSource).toContain('QUEUE_TASK_UPDATE');
      expect(firestoreService).toContain('enqueueOfflineTaskUpdate(');
      expect(firestoreService).toContain('skipOfflineQueue');
    });
  });
});
