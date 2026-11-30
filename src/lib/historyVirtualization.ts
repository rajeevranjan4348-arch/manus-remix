import type { TaskTag } from './taskTaggingService';

export type HistoryGroupMode = 'category' | 'date';

export interface HistoryTaskGroup<T> {
  id: string;
  label: string;
  category?: TaskTag;
  tasks: T[];
}

export type VirtualHistoryRow<T> =
  | {
      kind: 'header';
      key: string;
      groupId: string;
      label: string;
      category?: TaskTag;
      count: number;
      tasks: T[];
      groupIndex: number;
    }
  | {
      kind: 'task';
      key: string;
      task: T;
      staggerIndex: number;
      groupId: string;
      groupLabel: string;
    };

export const DEFAULT_HISTORY_ROW_HEIGHT_PX = 108;
export const VIRTUALIZATION_OVERSCAN_PX = 320;
export const INITIAL_STAGGER_WINDOW_SIZE = 12;

/**
 * Flattens grouped task sessions (grouped either by inferred category or by date period)
 * into a linear virtualizable row model with stable keys and monotonic stagger indices.
 */
export function flattenGroupedHistoryRows<T extends { id: string }>(
  groups: HistoryTaskGroup<T>[]
): VirtualHistoryRow<T>[] {
  const rows: VirtualHistoryRow<T>[] = [];
  let cumulativeSessionIndex = 0;

  for (const group of groups) {
    if (!group.tasks || group.tasks.length === 0) continue;

    rows.push({
      kind: 'header',
      key: `header::${group.id}`,
      groupId: group.id,
      label: group.label,
      category: group.category,
      count: group.tasks.length,
      tasks: group.tasks,
      groupIndex: cumulativeSessionIndex,
    });

    for (const task of group.tasks) {
      rows.push({
        kind: 'task',
        key: `task::${group.id}::${task.id}`,
        task,
        staggerIndex: cumulativeSessionIndex++,
        groupId: group.id,
        groupLabel: group.label,
      });
    }
  }

  return rows;
}

export interface VirtualWindowParams {
  totalCount: number;
  scrollTop: number;
  viewportHeight: number;
  estimatedRowHeight?: number;
  overscanCount?: number;
}

export interface VirtualWindowRange {
  startIndex: number;
  endIndex: number;
  offsetTopPx: number;
  totalHeightPx: number;
  visibleCount: number;
}

/**
 * Computes a deterministic visible window slice for a scrollable list of N rows.
 * Used as an initial-paint fallback and for deterministic windowing verification.
 */
export function computeVirtualWindow({
  totalCount,
  scrollTop,
  viewportHeight,
  estimatedRowHeight = DEFAULT_HISTORY_ROW_HEIGHT_PX,
  overscanCount = 4,
}: VirtualWindowParams): VirtualWindowRange {
  const safeTotal = Math.max(0, Math.floor(totalCount));
  const rowHeight = Math.max(24, estimatedRowHeight);
  const totalHeightPx = safeTotal * rowHeight;

  if (safeTotal === 0) {
    return {
      startIndex: 0,
      endIndex: -1,
      offsetTopPx: 0,
      totalHeightPx: 0,
      visibleCount: 0,
    };
  }

  const clampedScrollTop = Math.max(0, Math.min(scrollTop, Math.max(0, totalHeightPx - viewportHeight)));
  const safeViewport = Math.max(rowHeight, viewportHeight);
  const rawStart = Math.floor(clampedScrollTop / rowHeight);
  const visibleInViewport = Math.ceil(safeViewport / rowHeight);

  const startIndex = Math.max(0, rawStart - overscanCount);
  const endIndex = Math.min(safeTotal - 1, rawStart + visibleInViewport + overscanCount);

  return {
    startIndex,
    endIndex,
    offsetTopPx: startIndex * rowHeight,
    totalHeightPx,
    visibleCount: Math.max(0, endIndex - startIndex + 1),
  };
}
