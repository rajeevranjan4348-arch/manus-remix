import { 
  collection, 
  doc, 
  setDoc, 
  getDoc, 
  getDocs, 
  deleteDoc, 
  query, 
  where
} from 'firebase/firestore';
import { db, auth } from './firebase';
import type { Project } from '@/types/project';
import type { UserSettings } from '@/types/settings';
import type { StoredConversation, StoredMessage } from './chatDatabase';
import {
  BoundedLRUCache,
  deduplicateInFlightRequest,
  recordFirestoreReadSaved,
  recordFirestoreWriteCoalesced,
} from './performanceEngine';
import {
  enqueueOfflineTaskUpdate,
  isClientOffline,
  isNetworkOrOfflineError,
} from './backgroundTaskSync';

export interface FirestoreWriteOptions {
  skipOfflineQueue?: boolean;
}

export interface FirebaseUserProfile {
  id: string;
  email: string;
  displayName?: string;
  photoURL?: string;
  createdAt: string;
}

// Bounded caches to minimize Firestore reads and skip redundant writes on 2GB RAM Android devices
const profileReadCache = new BoundedLRUCache<string, FirebaseUserProfile>({
  maxSize: 10,
  ttlMs: 5 * 60 * 1000,
});
const writeSignatureCache = new BoundedLRUCache<string, string>({
  maxSize: 60,
  ttlMs: 2 * 60 * 1000,
});
const conversationsReadCache = new BoundedLRUCache<string, StoredConversation[]>({
  maxSize: 5,
  ttlMs: 25 * 1000,
});
const messagesReadCache = new BoundedLRUCache<string, StoredMessage[]>({
  maxSize: 15,
  ttlMs: 20 * 1000,
});

function getAuthenticatedUser() {
  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.isAnonymous || String(currentUser.uid || '').startsWith('guest-')) {
    return null;
  }
  return currentUser;
}

function userScopedKey(uid: string, key: string): string {
  return `${uid}:${key}`;
}

function fnv1aHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function clearFirestoreUserCaches(): void {
  profileReadCache.clear();
  writeSignatureCache.clear();
  conversationsReadCache.clear();
  messagesReadCache.clear();
  completedConversationIds.clear();
  conversationCreatedAtCache.clear();
}

// User Profile Operations
export async function syncUserProfile(profile: FirebaseUserProfile): Promise<void> {
  const currentUser = getAuthenticatedUser();
  if (!currentUser || !profile?.id || profile.id.startsWith('guest-') || currentUser.uid !== profile.id) {
    return;
  }
  const path = `users/${profile.id}`;
  const signature = `${profile.id}|${profile.email}|${profile.displayName || ''}|${profile.photoURL || ''}`;
  if (writeSignatureCache.get(path) === signature) {
    recordFirestoreWriteCoalesced();
    return;
  }
  try {
    await deduplicateInFlightRequest(`write_${path}`, () =>
      setDoc(doc(db, 'users', profile.id), profile, { merge: true })
    );
    writeSignatureCache.set(path, signature);
    profileReadCache.set(profile.id, profile);
  } catch (error) {
    console.warn(`[Firestore] Skipped profile sync (${path}):`, (error as any)?.message || error);
  }
}

export async function getUserProfile(userId: string): Promise<FirebaseUserProfile | null> {
  const currentUser = getAuthenticatedUser();
  if (!currentUser || !userId || userId.startsWith('guest-')) {
    return null;
  }
  const cached = profileReadCache.get(userId);
  if (cached) {
    recordFirestoreReadSaved();
    return cached;
  }
  const path = `users/${userId}`;
  try {
    return await deduplicateInFlightRequest(`read_${path}`, async () => {
      const snap = await getDoc(doc(db, 'users', userId));
      if (!snap.exists()) return null;
      const data = snap.data() as FirebaseUserProfile;
      profileReadCache.set(userId, data);
      return data;
    });
  } catch (error) {
    console.warn(`[Firestore] Skipped profile fetch (${path}):`, (error as any)?.message || error);
    return null;
  }
}

// User Settings Operations
export async function saveUserSettingsToFirestore(settings: Partial<UserSettings>): Promise<void> {
  const currentUser = getAuthenticatedUser();
  if (!currentUser) return;

  const path = `users/${currentUser.uid}/settings/preferences`;
  const signature = `${settings.theme || 'system'}|${settings.defaultMode || 'chat'}|${settings.language || 'en'}|${settings.defaultModel || 'gemini-3.8-flash'}|${settings.voicePersona || 'marcus'}`;
  if (writeSignatureCache.get(path) === signature) {
    recordFirestoreWriteCoalesced();
    return;
  }
  try {
    const payload = {
      userId: currentUser.uid,
      theme: settings.theme || 'system',
      defaultMode: settings.defaultMode || 'chat',
      language: settings.language || 'en',
      defaultModel: settings.defaultModel || 'gemini-3.8-flash',
      voicePersona: settings.voicePersona || 'marcus',
      updatedAt: new Date().toISOString()
    };
    await setDoc(doc(db, 'users', currentUser.uid, 'settings', 'preferences'), payload, { merge: true });
    writeSignatureCache.set(path, signature);
  } catch (error) {
    console.warn(`[Firestore] Skipped settings save (${path}):`, (error as any)?.message || error);
  }
}

// Project Operations
export async function saveProjectToFirestore(project: Project): Promise<void> {
  const currentUser = getAuthenticatedUser();
  if (!currentUser) return;

  const path = `projects/${project.id}`;
  try {
    const payload = {
      id: project.id,
      userId: currentUser.uid,
      name: project.name,
      description: project.description || '',
      icon: project.icon || 'folder',
      color: project.color || 'blue',
      customInstructions: project.customInstructions || '',
      created_at: project.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    await setDoc(doc(db, 'projects', project.id), payload, { merge: true });
  } catch (error) {
    console.warn(`[Firestore] Skipped project save (${path}):`, (error as any)?.message || error);
  }
}

export async function getProjectsFromFirestore(): Promise<Project[]> {
  const currentUser = getAuthenticatedUser();
  if (!currentUser) return [];

  const path = 'projects';
  try {
    return await deduplicateInFlightRequest(`read_projects_${currentUser.uid}`, async () => {
      const q = query(collection(db, path), where('userId', '==', currentUser.uid));
      const snap = await getDocs(q);
      return snap.docs.map(d => d.data() as Project);
    });
  } catch (error) {
    console.warn(`[Firestore] Skipped projects list (${path}):`, (error as any)?.message || error);
    return [];
  }
}

export async function deleteProjectFromFirestore(projectId: string): Promise<void> {
  const currentUser = getAuthenticatedUser();
  if (!currentUser) return;

  const path = `projects/${projectId}`;
  try {
    await deleteDoc(doc(db, 'projects', projectId));
  } catch (error) {
    console.warn(`[Firestore] Skipped project delete (${path}):`, (error as any)?.message || error);
  }
}

const VALID_FIRESTORE_ID_REGEX = /^[a-zA-Z0-9_\-]+$/;
const MAX_CONVERSATION_RESULT_LEN = 480_000; // Safe margin below 500,000 rule limit
const MAX_CONVERSATION_TITLE_LEN = 256;
const MAX_CONVERSATION_PROMPT_LEN = 10_000;
const completedConversationIds = new Set<string>();
const conversationCreatedAtCache = new Map<string, string>();

function getCanonicalCreatedAt(uid: string, conversationId: string, candidate?: string): string {
  const scopedKey = userScopedKey(uid, conversationId);
  const existing = conversationCreatedAtCache.get(scopedKey);
  if (existing) return existing;
  const resolved = String(candidate || new Date().toISOString()).slice(0, 64);
  conversationCreatedAtCache.set(scopedKey, resolved);
  return resolved;
}

function serializeConversationResultForFirestore(result: unknown): string {
  if (!result) return '';
  if (typeof result === 'string') {
    return result.length > MAX_CONVERSATION_RESULT_LEN
      ? result.slice(0, MAX_CONVERSATION_RESULT_LEN)
      : result;
  }

  let serialized = '';
  try {
    serialized = JSON.stringify(result);
  } catch {
    return '';
  }
  if (serialized.length <= MAX_CONVERSATION_RESULT_LEN) {
    return serialized;
  }

  if (typeof result === 'object' && !Array.isArray(result)) {
    const clone: Record<string, any> = { ...(result as Record<string, any>) };
    const preferredFields = ['content', 'markdown', 'text', 'output', 'summary', 'html', 'raw'];
    for (let attempt = 0; attempt < 16 && serialized.length > MAX_CONVERSATION_RESULT_LEN; attempt++) {
      const overflow = serialized.length - MAX_CONVERSATION_RESULT_LEN;
      let targetKey = preferredFields.find(
        (key) => typeof clone[key] === 'string' && clone[key].length > 0
      );
      if (!targetKey) {
        let longestLen = 0;
        for (const [k, v] of Object.entries(clone)) {
          if (typeof v === 'string' && v.length > longestLen) {
            longestLen = v.length;
            targetKey = k;
          }
        }
      }
      if (!targetKey) break;
      const currentVal = clone[targetKey] as string;
      const nextLen = Math.max(0, currentVal.length - overflow - 64);
      if (nextLen >= currentVal.length) break;
      clone[targetKey] = currentVal.slice(0, nextLen);
      clone.truncated = true;
      serialized = JSON.stringify(clone);
    }

    if (serialized.length <= MAX_CONVERSATION_RESULT_LEN) {
      return serialized;
    }

    const fallback: Record<string, any> = {
      type: typeof clone.type === 'string' ? clone.type.slice(0, 64) : 'chat',
      truncated: true,
    };
    if (typeof clone.content === 'string') {
      fallback.content = clone.content.slice(0, MAX_CONVERSATION_RESULT_LEN - 256);
    }
    const fallbackSerialized = JSON.stringify(fallback);
    if (fallbackSerialized.length <= MAX_CONVERSATION_RESULT_LEN) {
      return fallbackSerialized;
    }
  }

  return JSON.stringify({
    truncated: true,
    preview: serialized.slice(0, Math.max(0, MAX_CONVERSATION_RESULT_LEN - 128)),
  });
}

function isValidFirestoreDocId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= 128 && VALID_FIRESTORE_ID_REGEX.test(id);
}

function sanitizeStepsForFirestore(steps: unknown): Array<Record<string, unknown>> | undefined {
  if (!Array.isArray(steps) || steps.length === 0) return undefined;
  return steps.slice(0, 50).map((step: any, index) => ({
    id: String(step?.id ?? index + 1).slice(0, 64),
    label: String(step?.label || 'Step').slice(0, 256),
    status: ['pending', 'running', 'completed', 'error'].includes(step?.status)
      ? step.status
      : 'pending',
    trace: Array.isArray(step?.trace)
      ? step.trace.slice(-10).map((t: unknown) => String(t).slice(0, 500))
      : [],
  }));
}

// Conversation / Task Operations
export async function saveConversationToFirestore(
  conv: StoredConversation,
  options?: FirestoreWriteOptions
): Promise<void> {
  if (!isValidFirestoreDocId(conv?.id)) return;
  const currentUser = getAuthenticatedUser();

  if (!options?.skipOfflineQueue && isClientOffline()) {
    if (!currentUser) return;
    await enqueueOfflineTaskUpdate({
      opType: 'upsert_conversation',
      taskId: conv.id,
      userId: currentUser.uid,
      payload: conv,
      updatedAt: conv.updatedAt || new Date().toISOString(),
    });
    return;
  }

  if (!currentUser) return;

  const path = `conversations/${conv.id}`;
  const sigKey = userScopedKey(currentUser.uid, path);
  const convKey = userScopedKey(currentUser.uid, conv.id);
  const serializedResult = serializeConversationResultForFirestore(conv.result);
  const sanitizedSteps = sanitizeStepsForFirestore(conv.steps);
  const stepsSig = sanitizedSteps
    ? `${sanitizedSteps.length}:${sanitizedSteps.map((s) => s.status).join(',')}`
    : '0';
  const resultSig = `${serializedResult.length}:${fnv1aHash(serializedResult)}`;
  const signature = `${conv.title || ''}|${conv.status || 'idle'}|${conv.projectId || ''}|${stepsSig}|${resultSig}`;

  if (!options?.skipOfflineQueue && writeSignatureCache.get(sigKey) === signature) {
    recordFirestoreWriteCoalesced();
    return;
  }

  try {
    const status = ['idle', 'running', 'completed', 'error'].includes(conv.status)
      ? conv.status
      : 'idle';
    const mode = conv.mode === 'work' ? 'work' : 'chat';
    const isReopeningCompleted = completedConversationIds.has(convKey) && status === 'running';
    const canonicalCreatedAt = getCanonicalCreatedAt(currentUser.uid, conv.id, conv.createdAt);

    const payload: Record<string, any> = {
      id: conv.id,
      userId: currentUser.uid,
      title: String(conv.title || 'New Conversation').slice(0, MAX_CONVERSATION_TITLE_LEN),
      createdAt: canonicalCreatedAt,
      updatedAt: String(conv.updatedAt || new Date().toISOString()).slice(0, 64),
      mode,
      status,
    };
    if (conv.outputFormat) payload.outputFormat = String(conv.outputFormat).slice(0, 64);
    if (conv.chartType) payload.chartType = String(conv.chartType).slice(0, 64);
    if (conv.projectId && isValidFirestoreDocId(conv.projectId)) {
      payload.projectId = conv.projectId;
    }

    // Respect firestore.rules isValidConversationUpdate():
    // When reopening a completed conversation to 'running', omit result and steps and overwrite cleanly.
    if (!isReopeningCompleted) {
      if (serializedResult) {
        payload.result = serializedResult;
      }
      if (sanitizedSteps) {
        payload.steps = sanitizedSteps;
      }
    }

    if (isReopeningCompleted) {
      await setDoc(doc(db, 'conversations', conv.id), payload);
      completedConversationIds.delete(convKey);
    } else {
      await setDoc(doc(db, 'conversations', conv.id), payload, { merge: true });
      if (status === 'completed') {
        completedConversationIds.add(convKey);
      }
    }

    writeSignatureCache.set(sigKey, signature);
    conversationsReadCache.delete(currentUser.uid);
  } catch (error) {
    if (options?.skipOfflineQueue) {
      throw error;
    }
    if (isNetworkOrOfflineError(error)) {
      await enqueueOfflineTaskUpdate({
        opType: 'upsert_conversation',
        taskId: conv.id,
        userId: currentUser.uid,
        payload: conv,
        updatedAt: conv.updatedAt || new Date().toISOString(),
      });
    }
    console.warn(`[Firestore] Skipped conversation save (${path}):`, (error as any)?.message || error);
  }
}

/**
 * Persists an active running task's intermediate progress snapshot to `/conversations/{taskId}`
 * in Firestore so partial output and step progress survive unexpected browser tab closes.
 */
export async function saveActiveTaskProgressToFirestore(params: {
  taskId: string;
  title: string;
  prompt?: string;
  mode?: 'chat' | 'work';
  outputFormat?: string;
  chartType?: string;
  projectId?: string | null;
  status?: 'running' | 'error' | 'completed';
  steps?: any[];
  partialContent?: string;
  createdAt?: string;
}): Promise<boolean> {
  const currentUser = getAuthenticatedUser();
  if (!isValidFirestoreDocId(params.taskId)) return false;

  const status = params.status || 'running';
  const mode = params.mode === 'work' ? 'work' : 'chat';
  const sanitizedSteps = sanitizeStepsForFirestore(params.steps);
  const partialContent = typeof params.partialContent === 'string' ? params.partialContent : '';
  const serializedPartialResult = partialContent
    ? serializeConversationResultForFirestore({
        type: params.outputFormat || 'chat',
        content: partialContent,
        autoSaved: true,
        inProgress: status === 'running',
        savedAt: new Date().toISOString(),
      })
    : '';

  if (isClientOffline()) {
    if (!currentUser) return false;
    const now = new Date().toISOString();
    await enqueueOfflineTaskUpdate({
      opType: 'upsert_conversation',
      taskId: params.taskId,
      userId: currentUser.uid,
      updatedAt: now,
      payload: {
        id: params.taskId,
        title: String(params.title || 'New Conversation').slice(0, MAX_CONVERSATION_TITLE_LEN),
        createdAt: params.createdAt || now,
        updatedAt: now,
        mode,
        status,
        outputFormat: params.outputFormat,
        chartType: params.chartType,
        projectId: params.projectId || undefined,
        steps: sanitizedSteps,
        result: serializedPartialResult || undefined,
      },
    });
    return false;
  }

  if (!currentUser) return false;

  const path = `conversations/${params.taskId}`;
  const sigKey = userScopedKey(currentUser.uid, path);
  const convKey = userScopedKey(currentUser.uid, params.taskId);

  const stepsSig = sanitizedSteps
    ? `${sanitizedSteps.length}:${sanitizedSteps.map((s) => `${s.label}:${s.status}`).join('|')}`
    : '0';
  const signature = `autosave|${params.title || ''}|${status}|${stepsSig}|${partialContent.length}|${fnv1aHash(partialContent)}`;
  if (writeSignatureCache.get(sigKey) === signature) {
    recordFirestoreWriteCoalesced();
    return true;
  }

  try {
    const now = new Date().toISOString();
    const isReopeningCompleted = completedConversationIds.has(convKey) && status === 'running';
    const canonicalCreatedAt = getCanonicalCreatedAt(currentUser.uid, params.taskId, params.createdAt || now);

    const payload: Record<string, any> = {
      id: params.taskId,
      userId: currentUser.uid,
      title: String(params.title || 'New Conversation').slice(0, MAX_CONVERSATION_TITLE_LEN),
      createdAt: canonicalCreatedAt,
      updatedAt: now,
      mode,
      status,
    };
    if (params.outputFormat) payload.outputFormat = String(params.outputFormat).slice(0, 64);
    if (params.chartType) payload.chartType = String(params.chartType).slice(0, 64);
    if (params.projectId && isValidFirestoreDocId(params.projectId)) {
      payload.projectId = params.projectId;
    }
    if (params.prompt && !isReopeningCompleted) {
      payload.prompt = String(params.prompt).slice(0, MAX_CONVERSATION_PROMPT_LEN);
    }

    if (isReopeningCompleted) {
      // First cleanly reopen the completed conversation without result/steps per firestore.rules
      await setDoc(doc(db, 'conversations', params.taskId), payload);
      completedConversationIds.delete(convKey);
    }

    if (sanitizedSteps) {
      payload.steps = sanitizedSteps;
    }
    if (serializedPartialResult) {
      payload.result = serializedPartialResult;
    }

    await setDoc(doc(db, 'conversations', params.taskId), payload, { merge: true });
    if (status === 'completed') {
      completedConversationIds.add(convKey);
    }
    writeSignatureCache.set(sigKey, signature);
    conversationsReadCache.delete(currentUser.uid);
    return true;
  } catch (error) {
    if (isNetworkOrOfflineError(error)) {
      const now = new Date().toISOString();
      await enqueueOfflineTaskUpdate({
        opType: 'upsert_conversation',
        taskId: params.taskId,
        userId: currentUser.uid,
        updatedAt: now,
        payload: {
          id: params.taskId,
          title: String(params.title || 'New Conversation').slice(0, MAX_CONVERSATION_TITLE_LEN),
          createdAt: params.createdAt || now,
          updatedAt: now,
          mode,
          status,
          outputFormat: params.outputFormat,
          chartType: params.chartType,
          projectId: params.projectId || undefined,
          steps: sanitizedSteps,
          result: serializedPartialResult || undefined,
        },
      });
    }
    console.warn(`[Firestore] Skipped active task auto-save (${path}):`, (error as any)?.message || error);
    return false;
  }
}

export async function getConversationFromFirestore(conversationId: string): Promise<StoredConversation | null> {
  const currentUser = getAuthenticatedUser();
  if (!currentUser || !isValidFirestoreDocId(conversationId)) return null;

  const path = `conversations/${conversationId}`;
  const convKey = userScopedKey(currentUser.uid, conversationId);
  try {
    return await deduplicateInFlightRequest(`read_conv_${currentUser.uid}_${conversationId}`, async () => {
      const snap = await getDoc(doc(db, 'conversations', conversationId));
      if (!snap.exists()) return null;
      const data = snap.data() as StoredConversation;
      if (data.createdAt) {
        conversationCreatedAtCache.set(convKey, data.createdAt);
      }
      if (data.status === 'completed') {
        completedConversationIds.add(convKey);
      }
      return data;
    });
  } catch (error) {
    console.warn(`[Firestore] Skipped conversation fetch (${path}):`, (error as any)?.message || error);
    return null;
  }
}

export async function getConversationsFromFirestore(): Promise<StoredConversation[]> {
  const currentUser = getAuthenticatedUser();
  if (!currentUser) return [];

  const cached = conversationsReadCache.get(currentUser.uid);
  if (cached) {
    recordFirestoreReadSaved();
    return cached;
  }

  const path = 'conversations';
  try {
    return await deduplicateInFlightRequest(`read_convs_${currentUser.uid}`, async () => {
      const q = query(
        collection(db, path), 
        where('userId', '==', currentUser.uid)
      );
      const snap = await getDocs(q);
      const list = snap.docs.map(d => d.data() as StoredConversation);
      for (const item of list) {
        if (item.id && item.createdAt) {
          conversationCreatedAtCache.set(userScopedKey(currentUser.uid, item.id), item.createdAt);
        }
        if (item.id && item.status === 'completed') {
          completedConversationIds.add(userScopedKey(currentUser.uid, item.id));
        }
      }
      conversationsReadCache.set(currentUser.uid, list);
      return list;
    });
  } catch (error) {
    console.warn(`[Firestore] Skipped conversations list (${path}):`, (error as any)?.message || error);
    return [];
  }
}

export async function deleteConversationFromFirestore(
  conversationId: string,
  options?: FirestoreWriteOptions
): Promise<void> {
  if (!isValidFirestoreDocId(conversationId)) return;
  const currentUser = getAuthenticatedUser();

  if (!options?.skipOfflineQueue && isClientOffline()) {
    if (!currentUser) return;
    await enqueueOfflineTaskUpdate({
      opType: 'delete_conversation',
      taskId: conversationId,
      userId: currentUser.uid,
      payload: { id: conversationId },
    });
    return;
  }

  if (!currentUser) return;

  const path = `conversations/${conversationId}`;
  const convKey = userScopedKey(currentUser.uid, conversationId);
  const sigKey = userScopedKey(currentUser.uid, path);
  try {
    await deleteDoc(doc(db, 'conversations', conversationId));
    completedConversationIds.delete(convKey);
    conversationCreatedAtCache.delete(convKey);
    writeSignatureCache.delete(sigKey);
    conversationsReadCache.delete(currentUser.uid);
    messagesReadCache.delete(convKey);
  } catch (error) {
    if (options?.skipOfflineQueue) {
      throw error;
    }
    if (isNetworkOrOfflineError(error)) {
      await enqueueOfflineTaskUpdate({
        opType: 'delete_conversation',
        taskId: conversationId,
        userId: currentUser.uid,
        payload: { id: conversationId },
      });
    }
    console.warn(`[Firestore] Skipped conversation delete (${path}):`, (error as any)?.message || error);
  }
}

// Message Operations
export async function saveMessageToFirestore(
  msg: StoredMessage,
  options?: FirestoreWriteOptions
): Promise<void> {
  // Skip persisting intermediate streaming states to Firestore to save quota & battery
  if (msg.status === 'streaming') {
    recordFirestoreWriteCoalesced();
    return;
  }

  if (!isValidFirestoreDocId(msg?.conversationId) || !isValidFirestoreDocId(msg?.id)) return;
  const currentUser = getAuthenticatedUser();

  if (!options?.skipOfflineQueue && isClientOffline()) {
    if (!currentUser) return;
    await enqueueOfflineTaskUpdate({
      opType: 'upsert_message',
      taskId: msg.conversationId,
      messageId: msg.id,
      userId: currentUser.uid,
      payload: msg,
      updatedAt: msg.timestamp || new Date().toISOString(),
    });
    return;
  }

  if (!currentUser) return;

  const path = `conversations/${msg.conversationId}/messages/${msg.id}`;
  const sigKey = userScopedKey(currentUser.uid, path);
  const convKey = userScopedKey(currentUser.uid, msg.conversationId);
  const rawContent = msg.content || '';
  const sanitizedMetadata = (() => {
    if (!msg.metadata || typeof msg.metadata !== 'object' || Array.isArray(msg.metadata)) {
      return undefined;
    }
    const clean: Record<string, any> = {};
    let keyCount = 0;
    for (const [k, v] of Object.entries(msg.metadata)) {
      if (keyCount >= 20 || !k || k.length > 64) break;
      if (k === 'reactions' && Array.isArray(v)) {
        const cleanReactions: string[] = [];
        for (const emoji of v) {
          if (typeof emoji === 'string') {
            const trimmed = emoji.trim();
            if (trimmed && trimmed.length <= 16 && !cleanReactions.includes(trimmed)) {
              cleanReactions.push(trimmed);
              if (cleanReactions.length >= 12) break;
            }
          }
        }
        clean.reactions = cleanReactions;
        keyCount++;
      } else if (k === 'memoryUpdate' && v && typeof v === 'object' && !Array.isArray(v)) {
        const mu = v as Record<string, any>;
        const cleanMu: Record<string, any> = {};
        if (mu.status === 'saved' || mu.status === 'failed') cleanMu.status = mu.status;
        if (mu.action === 'save' || mu.action === 'clear') cleanMu.action = mu.action;
        for (const field of ['recordId', 'memoryKey', 'memoryValue', 'summary', 'error', 'updatedAt'] as const) {
          if (typeof mu[field] === 'string' && mu[field].length <= 512) {
            cleanMu[field] = mu[field];
          }
        }
        if (typeof mu.isFresh === 'boolean') cleanMu.isFresh = mu.isFresh;
        if (Object.keys(cleanMu).length > 0) {
          clean.memoryUpdate = cleanMu;
          keyCount++;
        }
      } else if (typeof v === 'string' && v.length <= 512) {
        clean[k] = v;
        keyCount++;
      } else if (typeof v === 'number' && Number.isFinite(v)) {
        clean[k] = v;
        keyCount++;
      } else if (typeof v === 'boolean') {
        clean[k] = v;
        keyCount++;
      }
    }
    return Object.keys(clean).length > 0 ? clean : undefined;
  })();
  const metadataSig = sanitizedMetadata ? fnv1aHash(JSON.stringify(sanitizedMetadata)) : '';
  const signature = `${msg.status || 'success'}|${rawContent.length}|${fnv1aHash(rawContent)}|${metadataSig}`;
  if (!options?.skipOfflineQueue && writeSignatureCache.get(sigKey) === signature) {
    recordFirestoreWriteCoalesced();
    return;
  }

  try {
    const payload: Record<string, any> = {
      id: msg.id,
      conversationId: msg.conversationId,
      userId: currentUser.uid,
      role: msg.role,
      content: rawContent,
      timestamp: msg.timestamp || new Date().toISOString(),
      status: msg.status || 'success',
    };
    if (sanitizedMetadata) {
      payload.metadata = sanitizedMetadata;
    }
    await setDoc(doc(db, 'conversations', msg.conversationId, 'messages', msg.id), payload);
    writeSignatureCache.set(sigKey, signature);
    messagesReadCache.delete(convKey);
  } catch (error) {
    if (options?.skipOfflineQueue) {
      throw error;
    }
    if (isNetworkOrOfflineError(error)) {
      await enqueueOfflineTaskUpdate({
        opType: 'upsert_message',
        taskId: msg.conversationId,
        messageId: msg.id,
        userId: currentUser.uid,
        payload: msg,
        updatedAt: msg.timestamp || new Date().toISOString(),
      });
    }
    console.warn(`[Firestore] Skipped message save (${path}):`, (error as any)?.message || error);
  }
}

export async function deleteMessageFromFirestore(
  conversationId: string,
  messageId: string,
  options?: FirestoreWriteOptions
): Promise<void> {
  if (!isValidFirestoreDocId(conversationId) || !isValidFirestoreDocId(messageId)) return;
  const currentUser = getAuthenticatedUser();

  if (!options?.skipOfflineQueue && isClientOffline()) {
    if (!currentUser) return;
    await enqueueOfflineTaskUpdate({
      opType: 'delete_message',
      taskId: conversationId,
      messageId,
      userId: currentUser.uid,
      payload: { conversationId, messageId },
    });
    return;
  }

  if (!currentUser) return;

  const path = `conversations/${conversationId}/messages/${messageId}`;
  const sigKey = userScopedKey(currentUser.uid, path);
  const convKey = userScopedKey(currentUser.uid, conversationId);
  try {
    await deleteDoc(doc(db, 'conversations', conversationId, 'messages', messageId));
    writeSignatureCache.delete(sigKey);
    messagesReadCache.delete(convKey);
  } catch (error) {
    if (options?.skipOfflineQueue) {
      throw error;
    }
    if (isNetworkOrOfflineError(error)) {
      await enqueueOfflineTaskUpdate({
        opType: 'delete_message',
        taskId: conversationId,
        messageId,
        userId: currentUser.uid,
        payload: { conversationId, messageId },
      });
    }
    console.warn(`[Firestore] Skipped message delete (${path}):`, (error as any)?.message || error);
  }
}

export async function getMessagesFromFirestore(conversationId: string): Promise<StoredMessage[]> {
  const currentUser = getAuthenticatedUser();
  if (!currentUser) return [];

  const convKey = userScopedKey(currentUser.uid, conversationId);
  const cached = messagesReadCache.get(convKey);
  if (cached) {
    recordFirestoreReadSaved();
    return cached;
  }

  const path = `conversations/${conversationId}/messages`;
  try {
    return await deduplicateInFlightRequest(`read_msgs_${currentUser.uid}_${conversationId}`, async () => {
      const snap = await getDocs(collection(db, 'conversations', conversationId, 'messages'));
      const list = snap.docs.map(d => d.data() as StoredMessage);
      list.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
      messagesReadCache.set(convKey, list);
      return list;
    });
  } catch (error) {
    console.warn(`[Firestore] Skipped messages list (${path}):`, (error as any)?.message || error);
    return [];
  }
}
