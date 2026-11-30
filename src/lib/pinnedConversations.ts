import { getBookmarkedSessionIds, setSessionBookmarked } from '@/lib/sessionBookmarks';

export const PINNED_CONVERSATIONS_STORAGE_KEY = 'deku_pinned_conversations';
export const PINNED_CONVERSATIONS_EVENT = 'deku_pinned_conversations_updated';

function sanitizeIdList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        clean.push(trimmed);
      }
    }
  }
  return clean;
}

export function getPinnedConversationIds(): string[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(PINNED_CONVERSATIONS_STORAGE_KEY);
    if (raw === null) {
      // One-time seed from legacy bookmarked sessions so existing users keep their saved items
      const legacyBookmarks = sanitizeIdList(getBookmarkedSessionIds());
      if (legacyBookmarks.length > 0) {
        try {
          localStorage.setItem(PINNED_CONVERSATIONS_STORAGE_KEY, JSON.stringify(legacyBookmarks));
        } catch {
          // Ignore quota errors
        }
      }
      return legacyBookmarks;
    }
    return sanitizeIdList(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function isConversationPinned(conversationId: string): boolean {
  if (!conversationId) return false;
  return getPinnedConversationIds().includes(conversationId);
}

export function setConversationPinned(conversationId: string, pinned: boolean): string[] {
  const trimmed = String(conversationId || '').trim();
  if (!trimmed) return getPinnedConversationIds();

  const current = getPinnedConversationIds();
  let next: string[];
  if (pinned) {
    next = [trimmed, ...current.filter((id) => id !== trimmed)];
  } else {
    next = current.filter((id) => id !== trimmed);
  }

  try {
    localStorage.setItem(PINNED_CONVERSATIONS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Keep UI responsive even if storage is unavailable
  }

  // Keep legacy bookmarks in sync so other surfaces stay consistent
  setSessionBookmarked(trimmed, pinned);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(PINNED_CONVERSATIONS_EVENT, {
        detail: { conversationId: trimmed, pinned, ids: next },
      })
    );
  }

  return next;
}

export function togglePinnedConversation(conversationId: string): { pinned: boolean; ids: string[] } {
  const currentlyPinned = isConversationPinned(conversationId);
  const nextPinned = !currentlyPinned;
  const ids = setConversationPinned(conversationId, nextPinned);
  return { pinned: nextPinned, ids };
}

export function removePinnedConversation(conversationId: string): string[] {
  if (!isConversationPinned(conversationId)) {
    return getPinnedConversationIds();
  }
  return setConversationPinned(conversationId, false);
}
