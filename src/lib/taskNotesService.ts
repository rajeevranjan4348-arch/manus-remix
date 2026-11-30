/**
 * Persistent Markdown Notes Service for Agent Tasks
 *
 * Stores per-task markdown notes locally in localStorage for instant, offline-first
 * access and synchronizes them to Firestore at `/users/{userId}/task_notes/{noteId}`
 * whenever the user is authenticated.
 */

import {
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  onSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, auth, handleFirestoreError, OperationType } from '@/lib/firebase';
import {
  enqueueOfflineTaskUpdate,
  isClientOffline,
  isNetworkOrOfflineError,
} from '@/lib/backgroundTaskSync';

export const MAX_TASK_NOTE_LENGTH = 50000;
export const TASK_NOTES_STORAGE_KEY = 'deku_task_notes_v1';
export const TASK_NOTES_UPDATED_EVENT = 'deku_task_notes_updated';

export interface TaskNoteRecord {
  noteId: string;
  taskId: string;
  userId: string;
  content: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Produces a Firestore-safe document ID matching `^[a-zA-Z0-9_\-]+$` (<= 128 chars).
 */
export function sanitizeNoteDocId(taskId: string): string {
  const safe = String(taskId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  const base = safe || 'default';
  return `note_${base}`.slice(0, 128);
}

/**
 * Produces a Firestore-safe taskId field matching `^[a-zA-Z0-9_\-]+$` (<= 128 chars).
 */
export function sanitizeTaskFieldId(taskId: string): string {
  const safe = String(taskId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return (safe || 'default').slice(0, 128);
}

function clampContent(content: string): string {
  const str = typeof content === 'string' ? content : '';
  return str.length > MAX_TASK_NOTE_LENGTH ? str.slice(0, MAX_TASK_NOTE_LENGTH) : str;
}

function dispatchNotesUpdated(taskId: string, note: TaskNoteRecord | null): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(
      new CustomEvent(TASK_NOTES_UPDATED_EVENT, {
        detail: { taskId, note },
      })
    );
  } catch {
    // Ignore event dispatch failures in non-DOM runtimes
  }
}

/**
 * Reads all locally persisted task notes keyed by taskId.
 */
export function getStoredTaskNotes(): Record<string, TaskNoteRecord> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(TASK_NOTES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, TaskNoteRecord>;
  } catch {
    return {};
  }
}

function writeStoredTaskNotes(map: Record<string, TaskNoteRecord>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(TASK_NOTES_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota / storage errors gracefully
  }
}

export function getLocalTaskNote(taskId: string): TaskNoteRecord | null {
  if (!taskId) return null;
  const map = getStoredTaskNotes();
  return map[taskId] || map[sanitizeTaskFieldId(taskId)] || null;
}

export function saveLocalTaskNote(note: TaskNoteRecord): TaskNoteRecord {
  const map = getStoredTaskNotes();
  const normalized: TaskNoteRecord = {
    ...note,
    content: clampContent(note.content),
  };
  map[note.taskId] = normalized;
  writeStoredTaskNotes(map);
  dispatchNotesUpdated(note.taskId, normalized);
  return normalized;
}

export function removeLocalTaskNote(taskId: string): void {
  if (!taskId) return;
  const map = getStoredTaskNotes();
  const safeId = sanitizeTaskFieldId(taskId);
  if (taskId in map || safeId in map) {
    delete map[taskId];
    delete map[safeId];
    writeStoredTaskNotes(map);
  }
  dispatchNotesUpdated(taskId, null);
}

function getNewestNote(a: TaskNoteRecord | null, b: TaskNoteRecord | null): TaskNoteRecord | null {
  if (!a) return b;
  if (!b) return a;
  const aTime = Date.parse(a.updatedAt) || 0;
  const bTime = Date.parse(b.updatedAt) || 0;
  return bTime >= aTime ? b : a;
}

/**
 * Loads a task note, returning local cache immediately if unauthenticated or
 * reconciling with Firestore (`/users/{uid}/task_notes/{noteId}`) when signed in.
 */
export async function loadTaskNote(taskId: string): Promise<TaskNoteRecord | null> {
  if (!taskId) return null;
  const localNote = getLocalTaskNote(taskId);
  const currentUser = auth.currentUser;
  if (!currentUser?.uid) {
    return localNote;
  }

  const noteId = sanitizeNoteDocId(taskId);
  const path = `users/${currentUser.uid}/task_notes/${noteId}`;

  try {
    const snap = await getDoc(doc(db, 'users', currentUser.uid, 'task_notes', noteId));
    if (!snap.exists()) {
      return localNote;
    }
    const data = snap.data() as Partial<TaskNoteRecord>;
    const remoteNote: TaskNoteRecord = {
      noteId: typeof data.noteId === 'string' ? data.noteId : noteId,
      taskId: typeof data.taskId === 'string' ? data.taskId : sanitizeTaskFieldId(taskId),
      userId: typeof data.userId === 'string' ? data.userId : currentUser.uid,
      content: clampContent(typeof data.content === 'string' ? data.content : ''),
      createdAt: typeof data.createdAt === 'string' ? data.createdAt : new Date().toISOString(),
      updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : new Date().toISOString(),
    };
    const winner = getNewestNote(localNote, remoteNote);
    if (winner) {
      saveLocalTaskNote({ ...winner, taskId });
    }
    return winner ? { ...winner, taskId } : null;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('permission') || msg.includes('PERMISSION_DENIED')) {
      handleFirestoreError(error, OperationType.GET, path);
    }
    console.warn('[TaskNotes] Falling back to local note cache:', msg);
    return localNote;
  }
}

/**
 * Saves markdown note content for a task locally and syncs to Firestore when authenticated.
 */
export async function saveTaskNote(taskId: string, rawContent: string): Promise<TaskNoteRecord> {
  if (!taskId) {
    throw new Error('Cannot save note without a taskId');
  }

  const now = new Date().toISOString();
  const existing = getLocalTaskNote(taskId);
  const currentUser = auth.currentUser;
  const noteId = sanitizeNoteDocId(taskId);
  const safeTaskId = sanitizeTaskFieldId(taskId);
  const content = clampContent(rawContent);

  const localRecord: TaskNoteRecord = {
    noteId,
    taskId,
    userId: currentUser?.uid || existing?.userId || 'local',
    content,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  saveLocalTaskNote(localRecord);

  const firestorePayload: TaskNoteRecord = {
    noteId,
    taskId: safeTaskId,
    userId: currentUser?.uid || localRecord.userId,
    content,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  if (isClientOffline()) {
    await enqueueOfflineTaskUpdate({
      opType: 'upsert_task_note',
      taskId: safeTaskId,
      noteId,
      userId: currentUser?.uid,
      payload: firestorePayload,
      updatedAt: now,
    });
    return localRecord;
  }

  if (!currentUser?.uid) {
    return localRecord;
  }

  const path = `users/${currentUser.uid}/task_notes/${noteId}`;

  try {
    await setDoc(doc(db, 'users', currentUser.uid, 'task_notes', noteId), firestorePayload);
    return localRecord;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('permission') || msg.includes('PERMISSION_DENIED')) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
    if (isNetworkOrOfflineError(error)) {
      await enqueueOfflineTaskUpdate({
        opType: 'upsert_task_note',
        taskId: safeTaskId,
        noteId,
        userId: currentUser.uid,
        payload: firestorePayload,
        updatedAt: now,
      });
    }
    console.warn('[TaskNotes] Saved locally; Firestore sync deferred:', msg);
    return localRecord;
  }
}

export const MAX_HIGHLIGHT_EXCERPT_LENGTH = 8000;

/**
 * Formats a highlighted AI response excerpt as a clean markdown blockquote
 * and merges it onto any existing note content while respecting MAX_TASK_NOTE_LENGTH.
 */
export function formatHighlightedExcerptForNote(
  rawExcerpt: string,
  options?: { existingContent?: string; savedAt?: Date }
): string {
  const normalized = String(rawExcerpt || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
  if (!normalized) {
    return String(options?.existingContent || '');
  }

  const clipped =
    normalized.length > MAX_HIGHLIGHT_EXCERPT_LENGTH
      ? `${normalized.slice(0, MAX_HIGHLIGHT_EXCERPT_LENGTH).trimEnd()}...`
      : normalized;

  const quotedLines = clipped
    .split('\n')
    .map((line) => (line.trim().length > 0 ? `> ${line}` : '>'))
    .join('\n');

  const timestamp = (options?.savedAt ?? new Date()).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
  const block = `### Saved Excerpt (${timestamp})\n${quotedLines}`;

  const existing = String(options?.existingContent || '').trimEnd();
  if (!existing) {
    return clampContent(block);
  }

  const merged = `${existing}\n\n${block}`;
  return clampContent(merged);
}

/**
 * Appends a highlighted AI response excerpt directly into the task's persistent
 * markdown note (localStorage + live TASK_NOTES_UPDATED_EVENT + Firestore / offline sync).
 */
export async function appendExcerptToTaskNote(
  taskId: string,
  rawExcerpt: string
): Promise<TaskNoteRecord | null> {
  if (!taskId) return null;
  const trimmed = String(rawExcerpt || '').trim();
  if (!trimmed) return null;

  const existing = getLocalTaskNote(taskId);
  const nextContent = formatHighlightedExcerptForNote(trimmed, {
    existingContent: existing?.content || '',
  });
  if (!nextContent.trim()) return null;

  return saveTaskNote(taskId, nextContent);
}

/**
 * Deletes a task's markdown note locally and in Firestore (when signed in).
 */
export async function deleteTaskNote(taskId: string): Promise<void> {
  if (!taskId) return;
  removeLocalTaskNote(taskId);

  const currentUser = auth.currentUser;
  const noteId = sanitizeNoteDocId(taskId);
  const safeTaskId = sanitizeTaskFieldId(taskId);

  if (isClientOffline()) {
    await enqueueOfflineTaskUpdate({
      opType: 'delete_task_note',
      taskId: safeTaskId,
      noteId,
      userId: currentUser?.uid,
      payload: { noteId, taskId: safeTaskId },
    });
    return;
  }

  if (!currentUser?.uid) return;

  const path = `users/${currentUser.uid}/task_notes/${noteId}`;

  try {
    await deleteDoc(doc(db, 'users', currentUser.uid, 'task_notes', noteId));
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('permission') || msg.includes('PERMISSION_DENIED')) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
    if (isNetworkOrOfflineError(error)) {
      await enqueueOfflineTaskUpdate({
        opType: 'delete_task_note',
        taskId: safeTaskId,
        noteId,
        userId: currentUser.uid,
        payload: { noteId, taskId: safeTaskId },
      });
    }
    console.warn('[TaskNotes] Removed locally; Firestore delete deferred:', msg);
  }
}

/**
 * Subscribes to live Firestore updates for a task's markdown note when authenticated.
 */
export function subscribeToTaskNote(
  taskId: string,
  onNote: (note: TaskNoteRecord | null) => void
): Unsubscribe {
  const currentUser = auth.currentUser;
  if (!taskId || !currentUser?.uid) {
    return () => {};
  }

  const noteId = sanitizeNoteDocId(taskId);
  const path = `users/${currentUser.uid}/task_notes/${noteId}`;

  return onSnapshot(
    doc(db, 'users', currentUser.uid, 'task_notes', noteId),
    (snap) => {
      if (!snap.exists()) {
        onNote(getLocalTaskNote(taskId));
        return;
      }
      const data = snap.data() as Partial<TaskNoteRecord>;
      const record: TaskNoteRecord = {
        noteId: typeof data.noteId === 'string' ? data.noteId : noteId,
        taskId,
        userId: typeof data.userId === 'string' ? data.userId : currentUser.uid,
        content: clampContent(typeof data.content === 'string' ? data.content : ''),
        createdAt: typeof data.createdAt === 'string' ? data.createdAt : new Date().toISOString(),
        updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : new Date().toISOString(),
      };
      const localNote = getLocalTaskNote(taskId);
      const newest = getNewestNote(localNote, record);
      if (newest) {
        // Persist latest remote revision into local cache without breaking active typing
        const map = getStoredTaskNotes();
        map[taskId] = newest;
        writeStoredTaskNotes(map);
        onNote(newest);
      }
    },
    (error) => {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('permission') || msg.includes('PERMISSION_DENIED')) {
        handleFirestoreError(error, OperationType.GET, path);
      }
      console.warn('[TaskNotes] Snapshot listener warning:', msg);
    }
  );
}
