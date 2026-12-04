import { useMemo } from 'react';
import {
  type ChatMessageGroupMetadata,
  type GroupableChatMessage,
} from '@/lib/messageGrouping';
import { parseMessageTimestampMs } from '@/lib/relativeTime';

export interface MessageGroupItemMeta extends ChatMessageGroupMetadata {
  /** Whether to render the author avatar/header (true only on the first message in a consecutive author block) */
  showAvatar: boolean;
  /** Whether this message continues directly after a message from the same author with tighter vertical spacing */
  isTightContinuation: boolean;
}

export interface GroupedMessageEntry<T extends GroupableChatMessage = GroupableChatMessage> {
  message: T;
  index: number;
  meta: MessageGroupItemMeta;
}

export interface MessageAuthorGroup<T extends GroupableChatMessage = GroupableChatMessage> {
  groupId: string;
  role: string;
  startIndex: number;
  endIndex: number;
  messages: GroupedMessageEntry<T>[];
}

export interface UseMessageGroupsOptions<T extends GroupableChatMessage = GroupableChatMessage> {
  /** Index offset in the full messages array when rendering a windowed slice */
  startIndex?: number;
  /**
   * Optional maximum time gap (ms) between consecutive messages from the same author
   * before breaking into a new visual group. Defaults to null (always group consecutive same-author messages).
   */
  maxGapMs?: number | null;
  /**
   * Optional predicate to skip non-renderable messages before computing grouping boundaries
   * so hidden/empty items never fragment a consecutive author group.
   */
  isVisible?: (message: T, index: number) => boolean;
}

function getAuthorKey(message: GroupableChatMessage): string {
  const role = String(message?.role || 'unknown');
  const authorId = typeof message?.authorId === 'string' && message.authorId.trim()
    ? `:${message.authorId.trim()}`
    : '';
  return `${role}${authorId}`;
}

function exceedsTimeGap(
  prev: GroupableChatMessage,
  curr: GroupableChatMessage,
  maxGapMs: number | null
): boolean {
  if (maxGapMs === null || maxGapMs <= 0) return false;
  const prevMs = parseMessageTimestampMs(prev?.timestamp ?? prev?.createdAt ?? prev?.created_at);
  const currMs = parseMessageTimestampMs(curr?.timestamp ?? curr?.createdAt ?? curr?.created_at);
  if (prevMs === null || currMs === null) return false;
  return Math.abs(currMs - prevMs) > maxGapMs;
}

/**
 * Pure helper to group consecutive messages from the same author into tight visual clusters
 * so repeated avatars/headers are omitted on continuation bubbles.
 */
export function buildMessageAuthorGroups<T extends GroupableChatMessage>(
  messages: T[],
  options: UseMessageGroupsOptions<T> = {}
): MessageAuthorGroup<T>[] {
  const startIndex = Math.max(0, options.startIndex ?? 0);
  const maxGapMs = options.maxGapMs ?? null;
  const isVisible = options.isVisible;

  if (!Array.isArray(messages) || messages.length === 0) return [];

  const visibleEntries: Array<{ message: T; globalIndex: number }> = [];
  for (let i = startIndex; i < messages.length; i++) {
    const msg = messages[i];
    if (!msg) continue;
    if (isVisible && !isVisible(msg, i)) continue;
    visibleEntries.push({ message: msg, globalIndex: i });
  }

  if (visibleEntries.length === 0) return [];

  // Partition into consecutive same-author runs
  const runs: Array<Array<{ message: T; globalIndex: number }>> = [];
  for (const entry of visibleEntries) {
    const lastRun = runs[runs.length - 1];
    const prevEntry = lastRun?.[lastRun.length - 1];
    const sameAuthor =
      Boolean(prevEntry) &&
      getAuthorKey(prevEntry.message) === getAuthorKey(entry.message) &&
      !exceedsTimeGap(prevEntry.message, entry.message, maxGapMs);

    if (sameAuthor && lastRun) {
      lastRun.push(entry);
    } else {
      runs.push([entry]);
    }
  }

  return runs.map((run) => {
    const first = run[0];
    const last = run[run.length - 1];
    const role = String(first.message.role || 'unknown');
    const firstId = first.message.id || `idx_${first.globalIndex}`;
    const groupId = `group_${role}_${firstId}`;
    const groupSize = run.length;

    const groupedMessages: GroupedMessageEntry<T>[] = run.map((item, pos) => {
      const isFirstInGroup = pos === 0;
      const isLastInGroup = pos === groupSize - 1;
      const isGroupedWithPrev = !isFirstInGroup;
      const isGroupedWithNext = !isLastInGroup;

      return {
        message: item.message,
        index: item.globalIndex,
        meta: {
          isGroupedWithPrev,
          isGroupedWithNext,
          isFirstInGroup,
          isLastInGroup,
          groupPosition: pos,
          groupSize,
          groupId,
          showAvatar: isFirstInGroup,
          isTightContinuation: isGroupedWithPrev,
        },
      };
    });

    return {
      groupId,
      role,
      startIndex: first.globalIndex,
      endIndex: last.globalIndex,
      messages: groupedMessages,
    };
  });
}

/**
 * React hook that automatically groups consecutive messages from the same author,
 * suppressing repeated avatars/headers and providing tight layout metadata.
 */
export function useMessageGroups<T extends GroupableChatMessage>(
  messages: T[],
  options: UseMessageGroupsOptions<T> = {}
): MessageAuthorGroup<T>[] {
  const { startIndex = 0, maxGapMs = null, isVisible } = options;

  return useMemo(
    () =>
      buildMessageAuthorGroups(messages, {
        startIndex,
        maxGapMs,
        isVisible,
      }),
    [messages, startIndex, maxGapMs, isVisible]
  );
}
