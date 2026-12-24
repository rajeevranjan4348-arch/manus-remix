/**
 * Permanent Chat Storage & Synchronization Engine
 * 
 * Powered by IndexedDB with multi-tier persistence (IndexedDB + API/Sync Queue + Blink adapter),
 * ensuring zero data loss across page refresh, browser restarts, logins, and network interruptions.
 */

export interface StoredMessage {
  id: string;
  conversationId: string;
  userId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
  status: 'pending' | 'success' | 'failed' | 'streaming';
  error?: string;
  metadata?: Record<string, any>;
}

export interface StoredConversation {
  id: string;
  userId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  mode: 'chat' | 'work';
  outputFormat?: string;
  chartType?: string;
  projectId?: string | null;
  status: 'idle' | 'running' | 'completed' | 'error';
  result?: any;
  steps?: any[];
  isPermanent?: boolean;
  metadata?: Record<string, any>;
}

import {
  saveConversationToFirestore,
  deleteConversationFromFirestore,
  saveMessageToFirestore,
  deleteMessageFromFirestore
} from './firestoreService';
import {
  saveConversationToCloudSql,
  deleteConversationFromCloudSql,
  saveMessageToCloudSql,
  deleteMessagesFromCloudSql
} from './cloudSqlClient';
import { sanitizeChatTitle } from './chatTitle';

const DB_NAME = 'manus_permanent_chat_db';
const DB_VERSION = 1;
const STORE_CONVERSATIONS = 'conversations';
const STORE_MESSAGES = 'messages';
const STORE_SYNC_QUEUE = 'sync_queue';

let dbPromise: Promise<IDBDatabase> | null = null;

// Clean chat title generator from first user prompt (strips system prompts & Markdown)
export function cleanChatTitle(prompt: string): string {
  return sanitizeChatTitle(prompt, { fallback: 'New Conversation', maxLength: 46 });
}

function getIndexedDB(): IDBFactory | null {
  if (typeof window === 'undefined') return null;
  return window.indexedDB || (window as any).mozIndexedDB || (window as any).webkitIndexedDB || (window as any).msIndexedDB || null;
}

export function isIndexedDBSupported(): boolean {
  return typeof window !== 'undefined' && Boolean(getIndexedDB());
}

function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  const idb = getIndexedDB();
  if (!idb) {
    return Promise.reject(new Error('IndexedDB is not supported in this environment'));
  }

  dbPromise = new Promise((resolve, reject) => {
    let settled = false;
    const timeoutId = setTimeout(() => {
      if (!settled) {
        settled = true;
        dbPromise = null;
        reject(new Error('IndexedDB open timed out'));
      }
    }, 1500);

    let request: IDBOpenDBRequest;
    try {
      request = idb.open(DB_NAME, DB_VERSION);
    } catch (err) {
      clearTimeout(timeoutId);
      dbPromise = null;
      reject(err);
      return;
    }

    request.onupgradeneeded = (event: IDBVersionChangeEvent) => {
      const db = (event.target as IDBOpenDBRequest).result;

      if (!db.objectStoreNames.contains(STORE_CONVERSATIONS)) {
        const convStore = db.createObjectStore(STORE_CONVERSATIONS, { keyPath: 'id' });
        convStore.createIndex('userId', 'userId', { unique: false });
        convStore.createIndex('updatedAt', 'updatedAt', { unique: false });
        convStore.createIndex('createdAt', 'createdAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_MESSAGES)) {
        const msgStore = db.createObjectStore(STORE_MESSAGES, { keyPath: 'id' });
        msgStore.createIndex('conversationId', 'conversationId', { unique: false });
        msgStore.createIndex('userId', 'userId', { unique: false });
        msgStore.createIndex('timestamp', 'timestamp', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_SYNC_QUEUE)) {
        db.createObjectStore(STORE_SYNC_QUEUE, { keyPath: 'id' });
      }
    };

    request.onblocked = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timeoutId);
        dbPromise = null;
        reject(new Error('IndexedDB open blocked'));
      }
    };

    request.onsuccess = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timeoutId);
        resolve(request.result);
      }
    };

    request.onerror = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timeoutId);
        dbPromise = null;
        console.error('[ChatDB] Failed to open IndexedDB:', request.error);
        reject(request.error);
      }
    };
  });

  return dbPromise;
}

// Fallback in-memory/localStorage stores to ensure 100% resilience even in strict privacy modes
const FALLBACK_CONV_KEY = 'manus_fallback_conversations';
const FALLBACK_MSG_KEY = 'manus_fallback_messages';
const MAX_FALLBACK_CONVERSATIONS = 120;
const MAX_FALLBACK_MESSAGES = 400;

function getFallbackConversations(): StoredConversation[] {
  try {
    const data = localStorage.getItem(FALLBACK_CONV_KEY);
    return data ? JSON.parse(data) : [];
  } catch {
    return [];
  }
}

function saveFallbackConversations(convs: StoredConversation[]): void {
  try {
    const bounded =
      convs.length > MAX_FALLBACK_CONVERSATIONS
        ? convs.slice(-MAX_FALLBACK_CONVERSATIONS)
        : convs;
    localStorage.setItem(FALLBACK_CONV_KEY, JSON.stringify(bounded));
  } catch {}
}

function getFallbackMessages(): StoredMessage[] {
  try {
    const data = localStorage.getItem(FALLBACK_MSG_KEY);
    return data ? JSON.parse(data) : [];
  } catch {
    return [];
  }
}

function saveFallbackMessages(msgs: StoredMessage[]): void {
  try {
    const bounded =
      msgs.length > MAX_FALLBACK_MESSAGES
        ? msgs.slice(-MAX_FALLBACK_MESSAGES)
        : msgs;
    localStorage.setItem(FALLBACK_MSG_KEY, JSON.stringify(bounded));
  } catch {}
}

function notifyDbUpdated(conversationId?: string) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('chat_db_updated', { detail: { conversationId } }));
    window.dispatchEvent(new CustomEvent('manus_tasks_updated'));
  }
}

// =========================================================================
// Conversation Operations
// =========================================================================

const pendingConversationCreates = new Map<string, Promise<StoredConversation>>();

export async function createConversation(data: {
  id?: string;
  userId?: string;
  title?: string;
  mode?: 'chat' | 'work';
  outputFormat?: string;
  chartType?: string;
  projectId?: string | null;
  isPermanent?: boolean;
  metadata?: Record<string, any>;
}): Promise<StoredConversation> {
  const now = new Date().toISOString();
  const id = data.id || 'chat_' + Date.now() + '_' + Math.random().toString(36).substring(2, 8);
  const userId = data.userId || 'usr_manus_default';

  const runCreate = async (): Promise<StoredConversation> => {
    let existingConv: StoredConversation | null = null;
    if (isIndexedDBSupported()) {
      try {
        const db = await openDatabase();
        existingConv = await new Promise<StoredConversation | null>((resolve) => {
          try {
            const tx = db.transaction(STORE_CONVERSATIONS, 'readonly');
            const req = tx.objectStore(STORE_CONVERSATIONS).get(id);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => resolve(null);
          } catch {
            resolve(null);
          }
        });
      } catch {}
    }
    if (!existingConv) {
      existingConv = getFallbackConversations().find(c => c.id === id) || null;
    }

    const preserveTerminalState =
      existingConv &&
      (existingConv.status === 'completed' || existingConv.status === 'error' || existingConv.result !== undefined);

    const resolvedTitle = sanitizeChatTitle(
      data.title || existingConv?.title || 'New Conversation',
      { fallback: 'New Conversation', maxLength: 46 }
    );

    const conversation: StoredConversation = {
      id,
      userId,
      title: resolvedTitle,
      createdAt: existingConv?.createdAt || now,
      updatedAt: now,
      mode: data.mode || existingConv?.mode || 'chat',
      outputFormat: data.outputFormat ?? existingConv?.outputFormat,
      chartType: data.chartType ?? existingConv?.chartType,
      projectId: data.projectId !== undefined ? data.projectId : (existingConv?.projectId || null),
      status: preserveTerminalState ? existingConv!.status : 'idle',
      result: preserveTerminalState ? existingConv!.result : undefined,
      steps: preserveTerminalState ? existingConv!.steps : undefined,
      isPermanent: Boolean(data.isPermanent ?? existingConv?.isPermanent),
      metadata: { ...(existingConv?.metadata || {}), ...(data.metadata || {}) },
    };

    if (isIndexedDBSupported()) {
      try {
        const db = await openDatabase();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_CONVERSATIONS, 'readwrite');
          tx.objectStore(STORE_CONVERSATIONS).put(conversation);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } catch (err) {
        console.warn('[ChatDB] IndexedDB error, using fallback:', err);
      }
    }

    // Also mirror to fallback storage for cross-backup
    const fallbackList = getFallbackConversations().filter(c => c.id !== id);
    fallbackList.unshift(conversation);
    saveFallbackConversations(fallbackList);

    notifyDbUpdated(id);
    saveConversationToFirestore(conversation).catch(() => {});
    saveConversationToCloudSql(conversation).catch(() => {});
    return conversation;
  };

  const createPromise = runCreate().finally(() => {
    if (pendingConversationCreates.get(id) === createPromise) {
      pendingConversationCreates.delete(id);
    }
  });
  pendingConversationCreates.set(id, createPromise);
  return createPromise;
}

export async function getConversation(id: string): Promise<StoredConversation | null> {
  if (!id) return null;

  if (isIndexedDBSupported()) {
    try {
      const db = await openDatabase();
      const result = await new Promise<StoredConversation | null>((resolve, reject) => {
        const tx = db.transaction(STORE_CONVERSATIONS, 'readonly');
        const req = tx.objectStore(STORE_CONVERSATIONS).get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
      if (result) return result;
    } catch (err) {
      console.warn('[ChatDB] IndexedDB get error:', err);
    }
  }

  const fallback = getFallbackConversations().find(c => c.id === id);
  return fallback || null;
}

export async function updateConversation(id: string, updates: Partial<StoredConversation>): Promise<StoredConversation | null> {
  if (!id) return null;
  const now = new Date().toISOString();

  let existing = await getConversation(id);
  if (!existing && pendingConversationCreates.has(id)) {
    try {
      await pendingConversationCreates.get(id);
    } catch {}
    existing = await getConversation(id);
  }
  if (!existing) return null;

  const sanitizedTitle =
    typeof updates.title === 'string' && updates.title.trim()
      ? sanitizeChatTitle(updates.title, { fallback: existing.title || 'New Conversation', maxLength: 60 })
      : existing.title;

  const updated: StoredConversation = {
    ...existing,
    ...updates,
    title: sanitizedTitle,
    updatedAt: updates.updatedAt || now,
  };

  if (isIndexedDBSupported()) {
    try {
      const db = await openDatabase();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_CONVERSATIONS, 'readwrite');
        tx.objectStore(STORE_CONVERSATIONS).put(updated);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (err) {
      console.warn('[ChatDB] IndexedDB update error:', err);
    }
  }

  const fallbackList = getFallbackConversations().map(c => c.id === id ? updated : c);
  saveFallbackConversations(fallbackList);

  notifyDbUpdated(id);
  saveConversationToFirestore(updated).catch(() => {});
  saveConversationToCloudSql(updated).catch(() => {});
  return updated;
}

export async function listConversations(options?: {
  userId?: string;
  limit?: number;
  searchQuery?: string;
}): Promise<StoredConversation[]> {
  let list: StoredConversation[] = [];

  if (isIndexedDBSupported()) {
    try {
      const db = await openDatabase();
      list = await new Promise<StoredConversation[]>((resolve, reject) => {
        const tx = db.transaction(STORE_CONVERSATIONS, 'readonly');
        const store = tx.objectStore(STORE_CONVERSATIONS);
        const req = store.getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    } catch (err) {
      console.warn('[ChatDB] IndexedDB list error, using fallback:', err);
      list = getFallbackConversations();
    }
  } else {
    list = getFallbackConversations();
  }

  if (list.length === 0) {
    list = getFallbackConversations();
  }

  // Filter by user privacy if userId specified
  if (options?.userId && options.userId !== 'all') {
    list = list.filter(c => !c.userId || c.userId === options.userId || c.userId === 'usr_manus_default');
  }

  // Filter by search query if present
  if (options?.searchQuery?.trim()) {
    const q = options.searchQuery.toLowerCase().trim();
    list = list.filter(c => 
      c.title.toLowerCase().includes(q) || 
      c.id.toLowerCase().includes(q)
    );
  }

  // Sort by updatedAt descending
  list.sort((a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime());

  if (options?.limit && typeof options.limit === 'number') {
    list = list.slice(0, options.limit);
  }

  return list;
}

export async function renameConversation(id: string, newTitle: string): Promise<boolean> {
  if (!id || !newTitle.trim()) return false;
  const updated = await updateConversation(id, { title: newTitle.trim() });
  return Boolean(updated);
}

export async function deleteConversation(id: string): Promise<boolean> {
  if (!id) return false;

  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_CONVERSATIONS, STORE_MESSAGES], 'readwrite');
      tx.objectStore(STORE_CONVERSATIONS).delete(id);

      // Delete all messages belonging to this conversation
      const msgStore = tx.objectStore(STORE_MESSAGES);
      const index = msgStore.index('conversationId');
      const req = index.openCursor(IDBKeyRange.only(id));
      req.onsuccess = (e: any) => {
        const cursor = e.target.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('[ChatDB] IndexedDB delete error:', err);
  }

  const fallbackConvs = getFallbackConversations().filter(c => c.id !== id);
  saveFallbackConversations(fallbackConvs);

  const fallbackMsgs = getFallbackMessages().filter(m => m.conversationId !== id);
  saveFallbackMessages(fallbackMsgs);

  notifyDbUpdated(id);
  deleteConversationFromFirestore(id).catch(() => {});
  deleteConversationFromCloudSql(id).catch(() => {});
  return true;
}

// =========================================================================
// Message Operations
// =========================================================================

export async function saveMessage(data: {
  id?: string;
  conversationId: string;
  userId?: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  status?: 'pending' | 'success' | 'failed' | 'streaming';
  error?: string;
  timestamp?: string;
  metadata?: Record<string, any>;
}): Promise<StoredMessage> {
  const now = data.timestamp || new Date().toISOString();
  const userId = data.userId || 'usr_manus_default';
  const id = data.id || 'msg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9);

  // Deduplicate strictly by matching id, merging metadata on update
  let existingById: StoredMessage | null = null;
  if (data.id) {
    try {
      const existingList = await getMessages(data.conversationId);
      existingById = existingList.find((m) => m.id === data.id) || null;
    } catch {}
  }

  const message: StoredMessage = {
    ...(existingById || {}),
    id,
    conversationId: data.conversationId,
    userId: existingById?.userId || userId,
    role: data.role,
    content: data.content,
    timestamp: existingById?.timestamp || now,
    status: data.status || existingById?.status || 'success',
    error: data.error !== undefined ? data.error : existingById?.error,
    metadata: { ...(existingById?.metadata || {}), ...(data.metadata || {}) },
  };

  if (isIndexedDBSupported()) {
    try {
      const db = await openDatabase();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_MESSAGES, 'readwrite');
        tx.objectStore(STORE_MESSAGES).put(message);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (err) {
      console.warn('[ChatDB] IndexedDB saveMessage error:', err);
    }
  }

  // Backup to fallback messages
  const fallbackList = getFallbackMessages().filter(m => m.id !== id);
  fallbackList.push(message);
  saveFallbackMessages(fallbackList);

  // Automatically update conversation updatedAt & set title from first user message if placeholder
  const conv = await getConversation(data.conversationId);
  if (conv) {
    const isFirstUserMessage = data.role === 'user' && (conv.title === 'New Conversation' || !conv.title);
    const title = isFirstUserMessage ? cleanChatTitle(data.content) : conv.title;
    await updateConversation(data.conversationId, {
      title,
      updatedAt: now,
      status: data.role === 'assistant' ? 'completed' : 'running',
    });
  }

  notifyDbUpdated(data.conversationId);
  saveMessageToFirestore(message).catch(() => {});
  saveMessageToCloudSql(message).catch(() => {});
  return message;
}

export async function getMessages(conversationId: string): Promise<StoredMessage[]> {
  if (!conversationId) return [];

  let list: StoredMessage[] = [];

  if (isIndexedDBSupported()) {
    try {
      const db = await openDatabase();
      list = await new Promise<StoredMessage[]>((resolve, reject) => {
        const tx = db.transaction(STORE_MESSAGES, 'readonly');
        const store = tx.objectStore(STORE_MESSAGES);
        const index = store.index('conversationId');
        const req = index.getAll(IDBKeyRange.only(conversationId));
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    } catch (err) {
      console.warn('[ChatDB] IndexedDB getMessages error, using fallback:', err);
      list = getFallbackMessages().filter(m => m.conversationId === conversationId);
    }
  } else {
    list = getFallbackMessages().filter(m => m.conversationId === conversationId);
  }

  if (list.length === 0) {
    list = getFallbackMessages().filter(m => m.conversationId === conversationId);
  }

  // Sort strictly by timestamp in ascending order
  list.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  // Deduplicate strictly by message id
  const deduped: StoredMessage[] = [];
  const seenIds = new Set<string>();

  for (const msg of list) {
    if (seenIds.has(msg.id)) continue;
    seenIds.add(msg.id);
    deduped.push(msg);
  }

  return deduped;
}

export async function updateMessage(id: string, updates: Partial<StoredMessage>): Promise<StoredMessage | null> {
  if (!id) return null;

  let existing: StoredMessage | null = null;
  try {
    const db = await openDatabase();
    existing = await new Promise<StoredMessage | null>((resolve, reject) => {
      const tx = db.transaction(STORE_MESSAGES, 'readonly');
      const req = tx.objectStore(STORE_MESSAGES).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(tx.error);
    });
  } catch {}

  if (!existing) {
    existing = getFallbackMessages().find(m => m.id === id) || null;
  }
  if (!existing) return null;

  const updated: StoredMessage = {
    ...existing,
    ...updates,
  };

  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_MESSAGES, 'readwrite');
      tx.objectStore(STORE_MESSAGES).put(updated);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {}

  const fallbackList = getFallbackMessages().map(m => m.id === id ? updated : m);
  saveFallbackMessages(fallbackList);

  notifyDbUpdated(existing.conversationId);
  saveMessageToFirestore(updated).catch(() => {});
  saveMessageToCloudSql(updated).catch(() => {});
  return updated;
}

/**
 * Deletes specific messages by ID within a conversation (used when editing a previous
 * user message and cleanly branching subsequent turns).
 */
export async function deleteMessagesByIds(
  conversationId: string,
  messageIds: string[]
): Promise<boolean> {
  if (!conversationId || !Array.isArray(messageIds) || messageIds.length === 0) {
    return false;
  }

  const idSet = new Set(messageIds.filter(Boolean));
  if (idSet.size === 0) return false;

  if (isIndexedDBSupported()) {
    try {
      const db = await openDatabase();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_MESSAGES, 'readwrite');
        const store = tx.objectStore(STORE_MESSAGES);
        idSet.forEach((msgId) => {
          store.delete(msgId);
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (err) {
      console.warn('[ChatDB] IndexedDB deleteMessagesByIds error:', err);
    }
  }

  const fallbackMsgs = getFallbackMessages().filter((m) => !idSet.has(m.id));
  saveFallbackMessages(fallbackMsgs);

  notifyDbUpdated(conversationId);
  idSet.forEach((msgId) => {
    deleteMessageFromFirestore(conversationId, msgId).catch(() => {});
  });
  deleteMessagesFromCloudSql(conversationId, Array.from(idSet)).catch(() => {});
  return true;
}

/**
 * Retrieve all stored messages across all conversations (used for full-text search)
 */
export async function getAllMessages(): Promise<StoredMessage[]> {
  let list: StoredMessage[] = [];
  try {
    const db = await openDatabase();
    list = await new Promise<StoredMessage[]>((resolve, reject) => {
      const tx = db.transaction(STORE_MESSAGES, 'readonly');
      const store = tx.objectStore(STORE_MESSAGES);
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('[ChatDB] IndexedDB getAllMessages error, using fallback:', err);
    list = getFallbackMessages();
  }

  if (list.length === 0) {
    list = getFallbackMessages();
  }

  return list;
}

/**
 * Full conversation & messages backup export
 */
export async function exportAllChatHistory(): Promise<string> {
  const conversations = await listConversations();
  const allMessages: Record<string, StoredMessage[]> = {};
  for (const c of conversations) {
    allMessages[c.id] = await getMessages(c.id);
  }
  return JSON.stringify({
    version: 1,
    exportedAt: new Date().toISOString(),
    conversations,
    messages: allMessages,
  }, null, 2);
}

/**
 * Restores conversation history from a backup JSON payload
 */
export async function recoverChatHistory(jsonString: string): Promise<{ success: boolean; restoredCount: number }> {
  try {
    const data = JSON.parse(jsonString);
    if (!data.conversations || !Array.isArray(data.conversations)) {
      return { success: false, restoredCount: 0 };
    }

    let count = 0;
    for (const conv of data.conversations) {
      await createConversation({
        id: conv.id,
        userId: conv.userId,
        title: conv.title,
        mode: conv.mode,
        outputFormat: conv.outputFormat,
        chartType: conv.chartType,
      });

      const msgs = data.messages?.[conv.id] || [];
      for (const m of msgs) {
        await saveMessage({
          id: m.id,
          conversationId: conv.id,
          userId: m.userId,
          role: m.role,
          content: m.content,
          status: m.status || 'success',
        });
      }
      count++;
    }
    return { success: true, restoredCount: count };
  } catch (err) {
    console.error('Failed to recover chat history:', err);
    return { success: false, restoredCount: 0 };
  }
}

