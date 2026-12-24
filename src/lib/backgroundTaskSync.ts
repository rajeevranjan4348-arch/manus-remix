/**
 * Background Sync Queue & Firestore Reconciliation for Offline Task Updates
 *
 * Queues task mutations (conversations, active progress snapshots, messages,
 * deletions, and task markdown notes) into a shared IndexedDB store
 * (`deku_offline_sync_db` / `task_update_queue`) whenever the client is offline
 * or a Firestore write fails transiently, registers the Service Worker Background
 * Sync tag (`deku-firestore-task-sync`), and reconciles queued mutations with
 * Firestore cleanly once connectivity and Firebase Auth are restored.
 */

import { doc, getDoc, setDoc, deleteDoc } from 'firebase/firestore';
import { auth, db, onAuthStateChanged } from './firebase';
import type { StoredConversation, StoredMessage } from './chatDatabase';
import type { TaskNoteRecord } from './taskNotesService';

export const BACKGROUND_SYNC_TAG = 'deku-firestore-task-sync';
export const OFFLINE_SYNC_DB_NAME = 'deku_offline_sync_db';
export const OFFLINE_SYNC_DB_VERSION = 1;
export const OFFLINE_SYNC_STORE_NAME = 'task_update_queue';
export const OFFLINE_SYNC_FALLBACK_KEY = 'deku_offline_sync_queue_fallback_v1';
export const BACKGROUND_SYNC_COMPLETED_EVENT = 'deku_background_sync_completed';
export const MAX_SYNC_RETRIES = 5;

const VALID_DOC_ID_REGEX = /^[a-zA-Z0-9_\-]+$/;

export type QueuedTaskUpdateOpType =
  | 'upsert_conversation'
  | 'delete_conversation'
  | 'upsert_message'
  | 'delete_message'
  | 'upsert_task_note'
  | 'delete_task_note';

export interface QueuedTaskUpdate {
  /** Deterministic coalesce key so repeated offline edits collapse cleanly */
  id: string;
  opType: QueuedTaskUpdateOpType;
  taskId: string;
  messageId?: string;
  noteId?: string;
  userId?: string;
  payload: Record<string, any>;
  updatedAt: string;
  queuedAt: string;
  attempts: number;
  lastError?: string;
}

export interface EnqueueTaskUpdateInput {
  opType: QueuedTaskUpdateOpType;
  taskId: string;
  messageId?: string;
  noteId?: string;
  userId?: string;
  payload: Record<string, any>;
  updatedAt?: string;
}

export interface ReconcileResult {
  ok: boolean;
  skippedReason?: 'offline' | 'unauthenticated' | 'empty';
  syncedCount: number;
  skippedConflictCount: number;
  failedCount: number;
  droppedCount: number;
  remainingCount: number;
}

export interface ReconcileDependencies {
  isOnline?: () => boolean;
  getCurrentUserId?: () => string | null;
  getRemoteConversation?: (taskId: string) => Promise<StoredConversation | null>;
  saveConversation?: (conv: StoredConversation) => Promise<void>;
  deleteConversation?: (taskId: string) => Promise<void>;
  saveMessage?: (msg: StoredMessage) => Promise<void>;
  deleteMessage?: (conversationId: string, messageId: string) => Promise<void>;
  getRemoteTaskNote?: (userId: string, noteId: string) => Promise<TaskNoteRecord | null>;
  saveTaskNote?: (userId: string, note: TaskNoteRecord) => Promise<void>;
  deleteTaskNote?: (userId: string, noteId: string) => Promise<void>;
}

let reconcileInFlight: Promise<ReconcileResult> | null = null;
let backgroundSyncInitialized = false;

export function isValidSyncDocId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= 128 && VALID_DOC_ID_REGEX.test(id);
}

export function isClientOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export function isPermissionDeniedError(error: unknown): boolean {
  const code = String((error as any)?.code || '').toLowerCase();
  const msg = String((error as any)?.message || error || '').toLowerCase();
  return (
    code.includes('permission-denied') ||
    msg.includes('permission_denied') ||
    msg.includes('missing or insufficient permissions')
  );
}

export function isNetworkOrOfflineError(error: unknown): boolean {
  if (isClientOffline()) return true;
  if (isPermissionDeniedError(error)) return false;
  const code = String((error as any)?.code || '').toLowerCase();
  const msg = String((error as any)?.message || error || '').toLowerCase();
  return (
    code.includes('unavailable') ||
    code.includes('deadline-exceeded') ||
    code.includes('network') ||
    code.includes('failed-precondition') ||
    msg.includes('offline') ||
    msg.includes('unavailable') ||
    msg.includes('network') ||
    msg.includes('failed to fetch') ||
    msg.includes('timeout') ||
    msg.includes('client is offline')
  );
}

export function buildQueueItemId(
  input: Pick<EnqueueTaskUpdateInput, 'opType' | 'taskId' | 'messageId' | 'noteId' | 'userId'>
): string {
  const userPrefix = input.userId ? `${input.userId}:` : '';
  switch (input.opType) {
    case 'upsert_conversation':
    case 'delete_conversation':
      return `${userPrefix}conversation:${input.taskId}`;
    case 'upsert_message':
    case 'delete_message':
      return `${userPrefix}message:${input.taskId}:${input.messageId || 'unknown'}`;
    case 'upsert_task_note':
    case 'delete_task_note':
      return `${userPrefix}task_note:${input.noteId || input.taskId}`;
  }
}

// ---------------------------------------------------------------------------
// IndexedDB Storage with localStorage Mirror Fallback
// ---------------------------------------------------------------------------

function readFallbackQueueMap(): Record<string, QueuedTaskUpdate> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(OFFLINE_SYNC_FALLBACK_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeFallbackQueueMap(map: Record<string, QueuedTaskUpdate>): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const keys = Object.keys(map);
    if (keys.length === 0) {
      window.localStorage.removeItem(OFFLINE_SYNC_FALLBACK_KEY);
    } else {
      window.localStorage.setItem(OFFLINE_SYNC_FALLBACK_KEY, JSON.stringify(map));
    }
  } catch {
    // Ignore quota errors cleanly
  }
}

function openSyncQueueDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(OFFLINE_SYNC_DB_NAME, OFFLINE_SYNC_DB_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(OFFLINE_SYNC_STORE_NAME)) {
          const store = database.createObjectStore(OFFLINE_SYNC_STORE_NAME, { keyPath: 'id' });
          store.createIndex('queuedAt', 'queuedAt', { unique: false });
          store.createIndex('taskId', 'taskId', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function putQueueRecord(record: QueuedTaskUpdate): Promise<void> {
  const database = await openSyncQueueDatabase();
  if (database) {
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = database.transaction(OFFLINE_SYNC_STORE_NAME, 'readwrite');
        tx.objectStore(OFFLINE_SYNC_STORE_NAME).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Fall through to mirror
    } finally {
      database.close();
    }
  }

  const fallback = readFallbackQueueMap();
  fallback[record.id] = record;
  writeFallbackQueueMap(fallback);
}

export async function removeQueuedTaskUpdate(id: string): Promise<void> {
  if (!id) return;
  const database = await openSyncQueueDatabase();
  if (database) {
    try {
      await new Promise<void>((resolve) => {
        const tx = database.transaction(OFFLINE_SYNC_STORE_NAME, 'readwrite');
        tx.objectStore(OFFLINE_SYNC_STORE_NAME).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // Non-fatal
    } finally {
      database.close();
    }
  }

  const fallback = readFallbackQueueMap();
  if (id in fallback) {
    delete fallback[id];
    writeFallbackQueueMap(fallback);
  }
}

export async function clearQueuedTaskUpdates(): Promise<void> {
  const database = await openSyncQueueDatabase();
  if (database) {
    try {
      await new Promise<void>((resolve) => {
        const tx = database.transaction(OFFLINE_SYNC_STORE_NAME, 'readwrite');
        tx.objectStore(OFFLINE_SYNC_STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // Non-fatal
    } finally {
      database.close();
    }
  }
  writeFallbackQueueMap({});
}

export async function clearQueuedTaskUpdatesForUser(userId?: string): Promise<void> {
  if (!userId) {
    await clearQueuedTaskUpdates();
    return;
  }
  const all = await getPendingTaskUpdates();
  const toDelete = all.filter((item) => !item.userId || item.userId === userId);
  for (const item of toDelete) {
    await removeQueuedTaskUpdate(item.id);
  }
}

async function prunePendingMutationsForDeletedConversation(
  userId: string,
  taskId: string
): Promise<void> {
  const pending = await getPendingTaskUpdates();
  for (const item of pending) {
    if (
      item.userId === userId &&
      item.taskId === taskId &&
      (item.opType === 'upsert_conversation' ||
        item.opType === 'upsert_message' ||
        item.opType === 'delete_message')
    ) {
      await removeQueuedTaskUpdate(item.id);
    }
  }
}

export async function getPendingTaskUpdates(): Promise<QueuedTaskUpdate[]> {
  const merged = new Map<string, QueuedTaskUpdate>();

  const fallback = readFallbackQueueMap();
  for (const [id, item] of Object.entries(fallback)) {
    if (item && typeof item.id === 'string') {
      merged.set(id, item);
    }
  }

  const database = await openSyncQueueDatabase();
  if (database) {
    try {
      const idbItems = await new Promise<QueuedTaskUpdate[]>((resolve) => {
        const tx = database.transaction(OFFLINE_SYNC_STORE_NAME, 'readonly');
        const req = tx.objectStore(OFFLINE_SYNC_STORE_NAME).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve([]);
      });
      for (const item of idbItems) {
        if (!item || typeof item.id !== 'string') continue;
        const existing = merged.get(item.id);
        if (!existing || Date.parse(item.queuedAt || '') >= Date.parse(existing.queuedAt || '')) {
          merged.set(item.id, item);
        }
      }
    } catch {
      // Fallback map already populated
    } finally {
      database.close();
    }
  }

  // Apply conversations before child messages to satisfy Firestore parent-doc existence rules
  const opPriority: Record<QueuedTaskUpdateOpType, number> = {
    upsert_conversation: 1,
    upsert_message: 2,
    upsert_task_note: 3,
    delete_message: 4,
    delete_task_note: 5,
    delete_conversation: 6,
  };

  return Array.from(merged.values()).sort((a, b) => {
    const pDiff = (opPriority[a.opType] || 10) - (opPriority[b.opType] || 10);
    if (pDiff !== 0) return pDiff;
    return Date.parse(a.queuedAt || '') - Date.parse(b.queuedAt || '');
  });
}

export async function getPendingTaskUpdateCount(): Promise<number> {
  const pending = await getPendingTaskUpdates();
  return pending.length;
}

// ---------------------------------------------------------------------------
// Service Worker Background Sync Registration
// ---------------------------------------------------------------------------

export async function registerBackgroundTaskSyncTag(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return false;
  }
  try {
    const registration = (await navigator.serviceWorker.ready) as ServiceWorkerRegistration & {
      sync?: { register: (tag: string) => Promise<void> };
    };
    if (registration?.sync?.register) {
      await registration.sync.register(BACKGROUND_SYNC_TAG);
      return true;
    }
  } catch {
    // Background Sync API not supported (e.g. Safari/Firefox) — online listener handles fallback
  }
  return false;
}

async function notifyServiceWorkerQueuedItem(item: QueuedTaskUpdate): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const controller = navigator.serviceWorker.controller;
    if (controller) {
      controller.postMessage({ type: 'QUEUE_TASK_UPDATE', item });
    } else {
      const reg = await navigator.serviceWorker.ready;
      reg.active?.postMessage({ type: 'QUEUE_TASK_UPDATE', item });
    }
  } catch {
    // Non-fatal in restricted frames or before SW activation
  }
}

/**
 * Enqueues a task update for background reconciliation with Firestore.
 * Multiple offline updates to the same entity coalesce into a single latest entry.
 */
export async function enqueueOfflineTaskUpdate(
  input: EnqueueTaskUpdateInput
): Promise<QueuedTaskUpdate | null> {
  if (!input || !isValidSyncDocId(input.taskId)) {
    return null;
  }
  if (
    (input.opType === 'upsert_message' || input.opType === 'delete_message') &&
    !isValidSyncDocId(input.messageId)
  ) {
    return null;
  }

  const now = new Date().toISOString();
  const explicitUserId =
    typeof input.userId === 'string' &&
    input.userId.trim() &&
    !input.userId.trim().startsWith('guest-')
      ? input.userId.trim()
      : undefined;
  const authUserId =
    !auth?.currentUser?.isAnonymous &&
    auth?.currentUser?.uid &&
    !String(auth.currentUser.uid).startsWith('guest-')
      ? auth.currentUser.uid
      : undefined;
  const resolvedUserId = explicitUserId || authUserId;
  if (!resolvedUserId) {
    return null;
  }

  if (input.opType === 'delete_conversation') {
    await prunePendingMutationsForDeletedConversation(resolvedUserId, input.taskId);
  }

  const record: QueuedTaskUpdate = {
    id: buildQueueItemId({ ...input, userId: resolvedUserId }),
    opType: input.opType,
    taskId: input.taskId,
    messageId: input.messageId,
    noteId: input.noteId,
    userId: resolvedUserId,
    payload: input.payload || {},
    updatedAt: input.updatedAt || now,
    queuedAt: now,
    attempts: 0,
  };

  await putQueueRecord(record);
  void notifyServiceWorkerQueuedItem(record);
  void registerBackgroundTaskSyncTag();

  return record;
}

// ---------------------------------------------------------------------------
// Firestore Reconciliation Engine
// ---------------------------------------------------------------------------

function resolveDefaultAuthenticatedUserId(): string | null {
  const user = auth?.currentUser;
  if (!user || user.isAnonymous || String(user.uid || '').startsWith('guest-')) {
    return null;
  }
  return user.uid;
}

async function defaultGetRemoteTaskNote(userId: string, noteId: string): Promise<TaskNoteRecord | null> {
  const snap = await getDoc(doc(db, 'users', userId, 'task_notes', noteId));
  if (!snap.exists()) return null;
  return snap.data() as TaskNoteRecord;
}

async function defaultSaveTaskNote(userId: string, note: TaskNoteRecord): Promise<void> {
  await setDoc(doc(db, 'users', userId, 'task_notes', note.noteId), {
    ...note,
    userId,
  });
}

async function defaultDeleteTaskNote(userId: string, noteId: string): Promise<void> {
  await deleteDoc(doc(db, 'users', userId, 'task_notes', noteId));
}

function parseTimestampMs(value?: string): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function runReconciliation(deps?: ReconcileDependencies): Promise<ReconcileResult> {
  const isOnline = deps?.isOnline ? deps.isOnline() : !isClientOffline();
  if (!isOnline) {
    const remainingCount = await getPendingTaskUpdateCount();
    return {
      ok: false,
      skippedReason: 'offline',
      syncedCount: 0,
      skippedConflictCount: 0,
      failedCount: 0,
      droppedCount: 0,
      remainingCount,
    };
  }

  const currentUserId = deps?.getCurrentUserId
    ? deps.getCurrentUserId()
    : resolveDefaultAuthenticatedUserId();

  if (!currentUserId) {
    const remainingCount = await getPendingTaskUpdateCount();
    return {
      ok: false,
      skippedReason: 'unauthenticated',
      syncedCount: 0,
      skippedConflictCount: 0,
      failedCount: 0,
      droppedCount: 0,
      remainingCount,
    };
  }

  const pendingItems = await getPendingTaskUpdates();
  if (pendingItems.length === 0) {
    return {
      ok: true,
      skippedReason: 'empty',
      syncedCount: 0,
      skippedConflictCount: 0,
      failedCount: 0,
      droppedCount: 0,
      remainingCount: 0,
    };
  }

  // Lazy-import firestoreService to avoid circular module init issues
  const firestoreSvc =
    !deps?.saveConversation ||
    !deps?.deleteConversation ||
    !deps?.saveMessage ||
    !deps?.deleteMessage ||
    !deps?.getRemoteConversation
      ? await import('./firestoreService')
      : null;

  const getRemoteConversation =
    deps?.getRemoteConversation ??
    ((taskId: string) => firestoreSvc!.getConversationFromFirestore(taskId));
  const saveConversation =
    deps?.saveConversation ??
    ((conv: StoredConversation) =>
      firestoreSvc!.saveConversationToFirestore(conv, { skipOfflineQueue: true }));
  const deleteConversation =
    deps?.deleteConversation ??
    ((taskId: string) =>
      firestoreSvc!.deleteConversationFromFirestore(taskId, { skipOfflineQueue: true }));
  const saveMessage =
    deps?.saveMessage ??
    ((msg: StoredMessage) =>
      firestoreSvc!.saveMessageToFirestore(msg, { skipOfflineQueue: true }));
  const deleteMessage =
    deps?.deleteMessage ??
    ((conversationId: string, messageId: string) =>
      firestoreSvc!.deleteMessageFromFirestore(conversationId, messageId, { skipOfflineQueue: true }));
  const getRemoteTaskNote = deps?.getRemoteTaskNote ?? defaultGetRemoteTaskNote;
  const saveTaskNote = deps?.saveTaskNote ?? defaultSaveTaskNote;
  const deleteTaskNote = deps?.deleteTaskNote ?? defaultDeleteTaskNote;

  let syncedCount = 0;
  let skippedConflictCount = 0;
  let failedCount = 0;
  let droppedCount = 0;

  for (const item of pendingItems) {
    // Only reconcile mutations explicitly belonging to the currently signed-in user
    if (!item.userId || item.userId !== currentUserId) {
      continue;
    }

    try {
      switch (item.opType) {
        case 'upsert_conversation': {
          const localConv = item.payload as StoredConversation;
          const remoteConv = await getRemoteConversation(item.taskId);
          const remoteUpdatedMs = parseTimestampMs(remoteConv?.updatedAt);
          const localUpdatedMs = parseTimestampMs(item.updatedAt || localConv?.updatedAt);

          if (remoteConv && remoteUpdatedMs > localUpdatedMs) {
            // Remote Firestore document is strictly newer — keep remote to preserve cross-device truth
            // and avoid violating immutable completed-task rules.
            skippedConflictCount += 1;
            await removeQueuedTaskUpdate(item.id);
            break;
          }

          await saveConversation({
            ...localConv,
            id: item.taskId,
            createdAt: remoteConv?.createdAt || localConv.createdAt || item.queuedAt,
            updatedAt: item.updatedAt || localConv.updatedAt || new Date().toISOString(),
          });
          syncedCount += 1;
          await removeQueuedTaskUpdate(item.id);
          break;
        }

        case 'delete_conversation': {
          await deleteConversation(item.taskId);
          syncedCount += 1;
          await removeQueuedTaskUpdate(item.id);
          break;
        }

        case 'upsert_message': {
          const msg = item.payload as StoredMessage;
          await saveMessage({
            ...msg,
            id: item.messageId || msg.id,
            conversationId: item.taskId,
          });
          syncedCount += 1;
          await removeQueuedTaskUpdate(item.id);
          break;
        }

        case 'delete_message': {
          if (item.messageId) {
            await deleteMessage(item.taskId, item.messageId);
            syncedCount += 1;
          }
          await removeQueuedTaskUpdate(item.id);
          break;
        }

        case 'upsert_task_note': {
          const note = item.payload as TaskNoteRecord;
          const noteId = item.noteId || note.noteId;
          if (!noteId) {
            droppedCount += 1;
            await removeQueuedTaskUpdate(item.id);
            break;
          }
          const remoteNote = await getRemoteTaskNote(currentUserId, noteId);
          const remoteUpdatedMs = parseTimestampMs(remoteNote?.updatedAt);
          const localUpdatedMs = parseTimestampMs(item.updatedAt || note.updatedAt);

          if (remoteNote && remoteUpdatedMs > localUpdatedMs) {
            skippedConflictCount += 1;
            await removeQueuedTaskUpdate(item.id);
            break;
          }

          await saveTaskNote(currentUserId, {
            ...note,
            noteId,
            userId: currentUserId,
            createdAt: remoteNote?.createdAt || note.createdAt || item.queuedAt,
            updatedAt: item.updatedAt || note.updatedAt || new Date().toISOString(),
          });
          syncedCount += 1;
          await removeQueuedTaskUpdate(item.id);
          break;
        }

        case 'delete_task_note': {
          const noteId = item.noteId || item.payload?.noteId;
          if (noteId) {
            await deleteTaskNote(currentUserId, noteId);
            syncedCount += 1;
          }
          await removeQueuedTaskUpdate(item.id);
          break;
        }
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      const nextAttempts = (item.attempts || 0) + 1;

      if (isPermissionDeniedError(error) || nextAttempts >= MAX_SYNC_RETRIES) {
        // Drop permanent permission/validation errors or exhausted retries so queue never deadlocks
        console.warn(`[BackgroundSync] Dropping non-recoverable queued update (${item.id}):`, errorMessage);
        droppedCount += 1;
        await removeQueuedTaskUpdate(item.id);
      } else {
        failedCount += 1;
        await putQueueRecord({
          ...item,
          attempts: nextAttempts,
          lastError: errorMessage.slice(0, 240),
        });
      }
    }
  }

  const remainingCount = await getPendingTaskUpdateCount();
  const result: ReconcileResult = {
    ok: failedCount === 0,
    syncedCount,
    skippedConflictCount,
    failedCount,
    droppedCount,
    remainingCount,
  };

  if (typeof window !== 'undefined' && (syncedCount > 0 || skippedConflictCount > 0)) {
    try {
      window.dispatchEvent(new CustomEvent(BACKGROUND_SYNC_COMPLETED_EVENT, { detail: result }));
    } catch {
      // Ignore event dispatch issues in non-DOM test environments
    }
  }

  if (failedCount > 0) {
    void registerBackgroundTaskSyncTag();
  }

  return result;
}

/**
 * Reconciles all queued offline task updates with Firestore using single-flight
 * deduplication so concurrent `sync`, `online`, and auth triggers never race.
 */
export async function reconcileQueuedTaskUpdatesWithFirestore(
  deps?: ReconcileDependencies
): Promise<ReconcileResult> {
  if (deps) {
    // Allow isolated deterministic calls in unit tests without sharing global in-flight promise
    return runReconciliation(deps);
  }
  if (!reconcileInFlight) {
    reconcileInFlight = runReconciliation().finally(() => {
      reconcileInFlight = null;
    });
  }
  return reconcileInFlight;
}

/**
 * Initializes client-side listeners that connect the Service Worker Background Sync
 * event (`DEKU_BACKGROUND_SYNC_RECONCILE`), browser `online` events, tab visibility
 * recovery, and Firebase Auth state readiness to Firestore reconciliation.
 */
export function initBackgroundTaskSync(): () => void {
  if (backgroundSyncInitialized || typeof window === 'undefined') {
    return () => {};
  }
  backgroundSyncInitialized = true;

  const handleSwMessage = (event: MessageEvent) => {
    const data = event.data;
    if (!data || typeof data !== 'object' || data.type !== 'DEKU_BACKGROUND_SYNC_RECONCILE') {
      return;
    }
    const replyPort = event.ports?.[0];
    void reconcileQueuedTaskUpdatesWithFirestore()
      .then((result) => {
        replyPort?.postMessage(result);
      })
      .catch(() => {
        replyPort?.postMessage({ ok: false, syncedCount: 0, failedCount: 1, remainingCount: 1 });
      });
  };

  const handleOnline = () => {
    void reconcileQueuedTaskUpdatesWithFirestore().catch(() => {});
  };

  const handleVisibilityChange = () => {
    if (document.visibilityState === 'visible' && !isClientOffline()) {
      void getPendingTaskUpdateCount()
        .then((count) => {
          if (count > 0) {
            return reconcileQueuedTaskUpdatesWithFirestore();
          }
        })
        .catch(() => {});
    }
  };

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', handleSwMessage);
  }
  window.addEventListener('online', handleOnline);
  document.addEventListener('visibilitychange', handleVisibilityChange);

  let unsubscribeAuth: (() => void) | null = null;
  try {
    unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      if (user && !user.isAnonymous && !String(user.uid || '').startsWith('guest-') && !isClientOffline()) {
        void getPendingTaskUpdateCount()
          .then((count) => {
            if (count > 0) {
              return reconcileQueuedTaskUpdatesWithFirestore();
            }
          })
          .catch(() => {});
      }
    });
  } catch {
    // Non-fatal if auth listener unavailable during early bootstrap
  }

  // Trigger an immediate reconciliation pass on boot if already online with pending items
  if (!isClientOffline()) {
    void getPendingTaskUpdateCount()
      .then((count) => {
        if (count > 0) {
          return reconcileQueuedTaskUpdatesWithFirestore();
        }
      })
      .catch(() => {});
  }

  return () => {
    backgroundSyncInitialized = false;
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.removeEventListener('message', handleSwMessage);
    }
    window.removeEventListener('online', handleOnline);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    if (unsubscribeAuth) {
      unsubscribeAuth();
    }
  };
}
