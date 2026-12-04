import { useEffect, useState } from 'react';

export type TimestampInput = string | number | Date | null | undefined;

/**
 * Parses a message timestamp (ISO string, epoch ms, or Date) into epoch milliseconds.
 * Returns null if missing or invalid.
 */
export function parseMessageTimestampMs(value: TimestampInput): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    // Handle Unix timestamps in seconds if accidentally provided
    return value < 1e12 ? value * 1000 : value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric) && numeric > 0) {
      return numeric < 1e12 ? numeric * 1000 : numeric;
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Formats a timestamp into a compact, human-friendly relative string
 * (e.g. "Just now", "2m ago", "1h ago", "Yesterday", "3d ago", "Nov 28").
 */
export function formatRelativeTimestamp(value: TimestampInput, nowMs: number = Date.now()): string {
  const tsMs = parseMessageTimestampMs(value);
  if (tsMs === null) return '';

  const diffMs = nowMs - tsMs;
  const diffSec = Math.floor(diffMs / 1000);

  if (diffSec < 45) return 'Just now';

  const diffMins = Math.floor(diffSec / 60);
  if (diffMins < 60) {
    return `${Math.max(1, diffMins)}m ago`;
  }

  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) {
    return `${diffHours}h ago`;
  }

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) {
    return 'Yesterday';
  }
  if (diffDays < 7) {
    return `${diffDays}d ago`;
  }

  const date = new Date(tsMs);
  const nowDate = new Date(nowMs);
  const sameYear = date.getFullYear() === nowDate.getFullYear();

  try {
    return date.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      ...(sameYear ? {} : { year: 'numeric' }),
    });
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/**
 * Formats an exact readable timestamp for tooltip/accessibility titles.
 */
export function formatExactTimestamp(value: TimestampInput): string {
  const tsMs = parseMessageTimestampMs(value);
  if (tsMs === null) return '';

  const date = new Date(tsMs);
  try {
    return date.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return date.toISOString();
  }
}

/**
 * Returns an ISO string suitable for the HTML <time dateTime="..."> attribute.
 */
export function toIsoTimestamp(value: TimestampInput): string | undefined {
  const tsMs = parseMessageTimestampMs(value);
  if (tsMs === null) return undefined;
  try {
    return new Date(tsMs).toISOString();
  } catch {
    return undefined;
  }
}

/**
 * Lightweight periodic clock hook so relative timestamps ("Just now" -> "1m ago")
 * stay accurate without causing excessive re-renders. Automatically pauses when tab is hidden.
 */
export function useRelativeTimeNow(enabled: boolean = true, intervalMs: number = 30000): number {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    const tick = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      setNowMs(Date.now());
    };

    const handleVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        setNowMs(Date.now());
      }
    };

    const timerId = window.setInterval(tick, intervalMs);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(timerId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [enabled, intervalMs]);

  return nowMs;
}
