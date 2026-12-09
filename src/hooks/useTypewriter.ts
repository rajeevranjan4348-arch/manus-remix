import { useCallback, useEffect, useRef, useState } from 'react';

export interface TypewriterState {
  lines: string[];
  isTyping: boolean;
  isDone: boolean;
  skip: () => void;
}

/**
 * Lightweight, cancellable typewriter for short greeting copy. It runs one
 * timer at a time and finishes immediately when reduced motion is requested.
 */
export function useTypewriter(
  targetLines: readonly string[],
  options: { active: boolean; reducedMotion?: boolean; charDelayMs?: number; lineDelayMs?: number; onComplete?: () => void },
): TypewriterState {
  const { active, reducedMotion = false, charDelayMs = 26, lineDelayMs = 260, onComplete } = options;
  const [lines, setLines] = useState<string[]>([]);
  const [isDone, setIsDone] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const targetLinesRef = useRef(targetLines);
  targetLinesRef.current = targetLines;
  const targetKey = targetLines.join('\u0000');

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const finish = useCallback(() => {
    clearTimer();
    setLines([...targetLinesRef.current]);
    setIsDone(true);
    onCompleteRef.current?.();
  }, [clearTimer]);

  const skip = useCallback(() => {
    if (!isDone) finish();
  }, [finish, isDone]);

  useEffect(() => {
    clearTimer();
    const currentTargets = targetLinesRef.current;
    if (!active || currentTargets.length === 0) {
      setLines([]);
      setIsDone(false);
      return;
    }
    if (reducedMotion) {
      setLines([...currentTargets]);
      setIsDone(true);
      onCompleteRef.current?.();
      return;
    }

    setLines([]);
    setIsDone(false);
    let lineIndex = 0;
    let charIndex = 0;
    let cancelled = false;

    const tick = () => {
      if (cancelled) return;
      const current = currentTargets[lineIndex] || '';
      charIndex += 1;
      setLines((previous) => {
        const next = previous.slice(0, lineIndex);
        next[lineIndex] = current.slice(0, charIndex);
        return next;
      });
      if (charIndex >= current.length) {
        lineIndex += 1;
        charIndex = 0;
        if (lineIndex >= currentTargets.length) {
          setIsDone(true);
          onCompleteRef.current?.();
          return;
        }
        timerRef.current = setTimeout(tick, lineDelayMs);
        return;
      }
      timerRef.current = setTimeout(tick, charDelayMs);
    };

    timerRef.current = setTimeout(tick, 120);
    return () => {
      cancelled = true;
      clearTimer();
    };
  }, [active, targetKey, reducedMotion, charDelayMs, lineDelayMs, clearTimer]);

  return { lines, isTyping: active && !isDone, isDone, skip };
}
