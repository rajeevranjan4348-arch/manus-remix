import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { BookmarkPlus, Check } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface HighlightSelectionState {
  text: string;
  top: number;
  left: number;
  placement: 'above' | 'below';
}

const POPOVER_HALF_WIDTH = 76;
const POPOVER_HEIGHT = 40;
const VIEWPORT_MARGIN = 12;

function findClosestAssistantMessage(node: Node | null): HTMLElement | null {
  if (!node) return null;
  const el = node.nodeType === 1 ? (node as HTMLElement) : node.parentElement;
  if (!el || typeof el.closest !== 'function') return null;
  return el.closest('[data-message="assistant"]') as HTMLElement | null;
}

function isInsideInteractiveControl(node: Node | null): boolean {
  if (!node) return false;
  const el = node.nodeType === 1 ? (node as HTMLElement) : node.parentElement;
  if (!el || typeof el.closest !== 'function') return false;
  return Boolean(
    el.closest(
      'button, input, textarea, select, [contenteditable="true"], [data-testid="highlight-to-notes-popover"], [data-testid="task-notes-panel"]'
    )
  );
}

/**
 * Resolves whether the current DOM selection lies inside an AI response bubble
 * within the provided chat container and computes clamped viewport coordinates
 * for the floating "Save to notes" action button.
 */
export function resolveAssistantSelectionContext(
  selection: Selection | null,
  container: HTMLElement | null,
  viewport?: { width: number; height: number }
): HighlightSelectionState | null {
  if (!selection || !container || selection.isCollapsed || selection.rangeCount === 0) {
    return null;
  }

  const rawText = selection.toString().replace(/\r\n?/g, '\n').trim();
  if (rawText.length < 2) {
    return null;
  }

  const anchorAssistant = findClosestAssistantMessage(selection.anchorNode);
  const focusAssistant = findClosestAssistantMessage(selection.focusNode);
  if (!anchorAssistant || !focusAssistant) {
    return null;
  }

  if (!container.contains(anchorAssistant) || !container.contains(focusAssistant)) {
    return null;
  }

  if (isInsideInteractiveControl(selection.anchorNode) || isInsideInteractiveControl(selection.focusNode)) {
    return null;
  }

  const range = selection.getRangeAt(0);
  const rect = range.getBoundingClientRect();
  if (!rect || (rect.width === 0 && rect.height === 0)) {
    return null;
  }

  const vpWidth = viewport?.width ?? (typeof window !== 'undefined' ? window.innerWidth : 1024);
  const vpHeight = viewport?.height ?? (typeof window !== 'undefined' ? window.innerHeight : 768);

  // If the selection is completely scrolled off-screen, hide the floating button
  if (rect.bottom < 0 || rect.top > vpHeight) {
    return null;
  }

  const rawCenterX = rect.left + rect.width / 2;
  const clampedLeft = Math.min(
    Math.max(rawCenterX, POPOVER_HALF_WIDTH + VIEWPORT_MARGIN),
    Math.max(POPOVER_HALF_WIDTH + VIEWPORT_MARGIN, vpWidth - POPOVER_HALF_WIDTH - VIEWPORT_MARGIN)
  );

  const canPlaceAbove = rect.top >= POPOVER_HEIGHT + 20;
  const placement: 'above' | 'below' = canPlaceAbove ? 'above' : 'below';
  const rawTop = placement === 'above' ? rect.top - POPOVER_HEIGHT - 10 : rect.bottom + 10;
  const clampedTop = Math.min(
    Math.max(rawTop, VIEWPORT_MARGIN),
    Math.max(VIEWPORT_MARGIN, vpHeight - POPOVER_HEIGHT - VIEWPORT_MARGIN)
  );

  return {
    text: rawText,
    top: Math.round(clampedTop),
    left: Math.round(clampedLeft),
    placement,
  };
}

interface HighlightToNotesPopoverProps {
  containerRef: React.RefObject<HTMLElement | null>;
  disabled?: boolean;
  onSaveToNotes: (highlightedText: string) => void | Promise<void>;
}

export function HighlightToNotesPopover({
  containerRef,
  disabled = false,
  onSaveToNotes,
}: HighlightToNotesPopoverProps) {
  const prefersReducedMotion = useReducedMotion();
  const [selectionState, setSelectionState] = useState<HighlightSelectionState | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const debounceRef = useRef<number | null>(null);
  const savedResetRef = useRef<number | null>(null);

  const syncSelection = useCallback(() => {
    if (disabled || typeof window === 'undefined') {
      setSelectionState(null);
      return;
    }
    const sel = window.getSelection();
    const resolved = resolveAssistantSelectionContext(sel, containerRef.current);
    setSelectionState(resolved);
    if (!resolved) {
      setJustSaved(false);
    }
  }, [containerRef, disabled]);

  const scheduleSync = useCallback(
    (delayMs = 45) => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
      }
      debounceRef.current = window.setTimeout(() => {
        debounceRef.current = null;
        syncSelection();
      }, delayMs);
    },
    [syncSelection]
  );

  useEffect(() => {
    if (disabled || typeof document === 'undefined') {
      setSelectionState(null);
      return;
    }

    const handleSelectionChange = () => scheduleSync(60);
    const handlePointerUp = () => scheduleSync(25);
    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectionState(null);
        return;
      }
      if (e.shiftKey || e.key.startsWith('Arrow')) {
        scheduleSync(40);
      }
    };
    const handleScrollOrResize = () => {
      setSelectionState(null);
    };

    document.addEventListener('selectionchange', handleSelectionChange);
    document.addEventListener('mouseup', handlePointerUp);
    document.addEventListener('touchend', handlePointerUp, { passive: true });
    document.addEventListener('keyup', handleKeyUp);
    window.addEventListener('resize', handleScrollOrResize, { passive: true });

    const containerEl = containerRef.current;
    containerEl?.addEventListener('scroll', handleScrollOrResize, { capture: true, passive: true });

    return () => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
      }
      if (savedResetRef.current !== null) {
        window.clearTimeout(savedResetRef.current);
      }
      document.removeEventListener('selectionchange', handleSelectionChange);
      document.removeEventListener('mouseup', handlePointerUp);
      document.removeEventListener('touchend', handlePointerUp);
      document.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('resize', handleScrollOrResize);
      containerEl?.removeEventListener('scroll', handleScrollOrResize, { capture: true } as any);
    };
  }, [containerRef, disabled, scheduleSync]);

  const handleSaveClick = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!selectionState?.text) return;

    const textToSave = selectionState.text;
    setJustSaved(true);
    try {
      await onSaveToNotes(textToSave);
    } finally {
      try {
        window.getSelection()?.removeAllRanges();
      } catch {
        // Non-fatal in synthetic environments
      }
      if (savedResetRef.current !== null) {
        window.clearTimeout(savedResetRef.current);
      }
      savedResetRef.current = window.setTimeout(() => {
        setJustSaved(false);
        setSelectionState(null);
      }, 280);
    }
  };

  return (
    <AnimatePresence>
      {selectionState && (
        <motion.div
          key="highlight-to-notes-popover"
          data-testid="highlight-to-notes-popover"
          role="toolbar"
          aria-label="Selection actions"
          initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: selectionState.placement === 'above' ? 6 : -6, scale: 0.94 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94 }}
          transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
          style={{
            position: 'fixed',
            top: `${selectionState.top}px`,
            left: `${selectionState.left}px`,
            transform: 'translateX(-50%)',
          }}
          className="z-50 -translate-x-1/2 pointer-events-auto"
        >
          <button
            type="button"
            data-testid="highlight-save-to-notes-btn"
            onPointerDown={(e) => {
              // Keep browser selection intact until onClick reads and saves it
              e.preventDefault();
            }}
            onMouseDown={(e) => {
              e.preventDefault();
            }}
            onClick={(e) => void handleSaveClick(e)}
            className={cn(
              'inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl',
              'bg-[#000000] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#000000]',
              'border border-[#262626] dark:border-[#E0E0E0]',
              'shadow-lg text-xs font-semibold whitespace-nowrap shrink-0',
              'hover:opacity-92 active:scale-[0.97] transition-[transform,opacity] cursor-pointer',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#000000] dark:focus-visible:ring-[#FFFFFF] focus-visible:ring-offset-2'
            )}
            title="Save highlighted excerpt directly into Task Notes"
          >
            {justSaved ? <Check size={14} strokeWidth={2.25} /> : <BookmarkPlus size={14} strokeWidth={2} />}
            <span>{justSaved ? 'Saved to notes' : 'Save to notes'}</span>
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
