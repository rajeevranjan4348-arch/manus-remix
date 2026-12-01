export type MessageReactionType = 'up' | 'down' | 'heart';

const MESSAGE_REACTIONS_STORAGE_KEY = 'manus_message_reactions';

export function getStoredMessageReactions(): Record<string, MessageReactionType> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(MESSAGE_REACTIONS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function getMessageReaction(messageId: string): MessageReactionType | null {
  if (!messageId) return null;
  const all = getStoredMessageReactions();
  return all[messageId] ?? null;
}

export function setMessageReaction(
  messageId: string,
  reaction: MessageReactionType | null
): Record<string, MessageReactionType> {
  const current = getStoredMessageReactions();
  if (!messageId) return current;

  const updated = { ...current };
  if (reaction === null) {
    delete updated[messageId];
  } else {
    updated[messageId] = reaction;
  }

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(MESSAGE_REACTIONS_STORAGE_KEY, JSON.stringify(updated));
    } catch {}
  }

  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(
        new CustomEvent('manus_message_reactions_updated', {
          detail: { messageId, reaction },
        })
      );
    } catch {}
  }

  return updated;
}

export function toggleMessageReaction(
  messageId: string,
  reaction: MessageReactionType
): { nextReaction: MessageReactionType | null; reactions: Record<string, MessageReactionType> } {
  const currentReaction = getMessageReaction(messageId);
  const nextReaction: MessageReactionType | null = currentReaction === reaction ? null : reaction;
  const reactions = setMessageReaction(messageId, nextReaction);
  return { nextReaction, reactions };
}

export interface EmojiReactionOption {
  emoji: string;
  label: string;
}

export const EMOJI_REACTION_OPTIONS: readonly EmojiReactionOption[] = [
  { emoji: '👍', label: 'Thumbs up' },
  { emoji: '❤️', label: 'Love' },
  { emoji: '🔥', label: 'Fire' },
  { emoji: '💡', label: 'Insightful' },
  { emoji: '🎉', label: 'Celebrate' },
  { emoji: '😂', label: 'Funny' },
  { emoji: '😮', label: 'Surprised' },
  { emoji: '🤔', label: 'Thinking' },
] as const;

export const MAX_EMOJI_REACTIONS_PER_MESSAGE = 12;
export const MAX_EMOJI_CHAR_LENGTH = 16;

export type MessageEmojiReactionMap = Record<string, string[]>;

const MESSAGE_EMOJI_REACTIONS_STORAGE_KEY = 'manus_message_emoji_reactions';
export const MESSAGE_EMOJI_REACTIONS_EVENT = 'manus_message_emoji_reactions_updated';

export function sanitizeEmojiReaction(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_EMOJI_CHAR_LENGTH) return null;
  // Reject control characters and markup characters
  if (/[\u0000-\u001F\u007F<>`"'\\]/.test(trimmed)) return null;
  return trimmed;
}

export function sanitizeMessageEmojiReactions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    const clean = sanitizeEmojiReaction(item);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    result.push(clean);
    if (result.length >= MAX_EMOJI_REACTIONS_PER_MESSAGE) break;
  }
  return result;
}

export function sanitizeTaskMessageReactionsMap(raw: unknown): MessageEmojiReactionMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const map: MessageEmojiReactionMap = {};
  const entries = Object.entries(raw as Record<string, unknown>);
  for (const [msgId, val] of entries) {
    if (!msgId || msgId.length > 128) continue;
    const sanitized = sanitizeMessageEmojiReactions(val);
    if (sanitized.length > 0) {
      map[msgId] = sanitized;
    }
  }
  return map;
}

export function extractMessageEmojiReactions(message: any): string[] {
  if (!message || typeof message !== 'object') return [];
  if (Array.isArray(message.reactions)) {
    return sanitizeMessageEmojiReactions(message.reactions);
  }
  if (message.metadata && Array.isArray(message.metadata.reactions)) {
    return sanitizeMessageEmojiReactions(message.metadata.reactions);
  }
  return [];
}

export function toggleEmojiInList(
  current: readonly string[] | undefined,
  emoji: string
): { nextEmojis: string[]; added: boolean } {
  const clean = sanitizeEmojiReaction(emoji);
  const base = sanitizeMessageEmojiReactions(current ? [...current] : []);
  if (!clean) {
    return { nextEmojis: base, added: false };
  }
  if (base.includes(clean)) {
    return { nextEmojis: base.filter((item) => item !== clean), added: false };
  }
  const nextEmojis = [...base, clean].slice(0, MAX_EMOJI_REACTIONS_PER_MESSAGE);
  return { nextEmojis, added: true };
}

export function getStoredEmojiReactions(): MessageEmojiReactionMap {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(MESSAGE_EMOJI_REACTIONS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return sanitizeTaskMessageReactionsMap(parsed);
  } catch {
    return {};
  }
}

export function getMessageEmojiReactions(messageId: string): string[] {
  if (!messageId) return [];
  const all = getStoredEmojiReactions();
  return all[messageId] ? [...all[messageId]] : [];
}

export function setMessageEmojiReactions(
  messageId: string,
  emojis: readonly string[]
): MessageEmojiReactionMap {
  const current = getStoredEmojiReactions();
  if (!messageId) return current;

  const cleanList = sanitizeMessageEmojiReactions([...emojis]);
  const updated: MessageEmojiReactionMap = { ...current };
  if (cleanList.length === 0) {
    delete updated[messageId];
  } else {
    updated[messageId] = cleanList;
  }

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(MESSAGE_EMOJI_REACTIONS_STORAGE_KEY, JSON.stringify(updated));
    } catch {}
  }

  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(
        new CustomEvent(MESSAGE_EMOJI_REACTIONS_EVENT, {
          detail: { messageId, emojis: cleanList },
        })
      );
    } catch {}
  }

  return updated;
}

export function toggleMessageEmojiReaction(
  messageId: string,
  emoji: string
): { nextEmojis: string[]; added: boolean; allReactions: MessageEmojiReactionMap } {
  const currentList = getMessageEmojiReactions(messageId);
  const { nextEmojis, added } = toggleEmojiInList(currentList, emoji);
  const allReactions = setMessageEmojiReactions(messageId, nextEmojis);
  return { nextEmojis, added, allReactions };
}

