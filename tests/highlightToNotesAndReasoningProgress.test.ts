import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  appendExcerptToTaskNote,
  formatHighlightedExcerptForNote,
  getLocalTaskNote,
  MAX_HIGHLIGHT_EXCERPT_LENGTH,
  MAX_TASK_NOTE_LENGTH,
  TASK_NOTES_UPDATED_EVENT,
} from '../src/lib/taskNotesService';
import { resolveAssistantSelectionContext } from '../src/components/agent/HighlightToNotesPopover';
import { computeReasoningProgress } from '../src/components/agent/TaskReasoningProgressBar';

describe('Highlight-to-Notes & TaskView Multi-Step Reasoning Progress Bar', () => {
  describe('1. Highlighted Excerpt Formatting & Persistent Task Notes Integration', () => {
    const originalWindow = (globalThis as any).window;
    const originalLocalStorage = (globalThis as any).localStorage;
    let store: Map<string, string>;
    let dispatched: Array<{ type: string; detail: any }>;

    beforeEach(() => {
      store = new Map();
      dispatched = [];
      const mockStorage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      };
      (globalThis as any).localStorage = mockStorage;
      (globalThis as any).window = {
        localStorage: mockStorage,
        dispatchEvent: (event: any) => {
          dispatched.push({ type: event?.type, detail: event?.detail });
          return true;
        },
      };
      vi.stubGlobal('navigator', { onLine: true });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      if (originalWindow === undefined) {
        delete (globalThis as any).window;
      } else {
        (globalThis as any).window = originalWindow;
      }
      if (originalLocalStorage === undefined) {
        delete (globalThis as any).localStorage;
      } else {
        (globalThis as any).localStorage = originalLocalStorage;
      }
    });

    it('formats multi-line highlighted text into a markdown blockquote and appends cleanly to existing notes', () => {
      const first = formatHighlightedExcerptForNote('Line one finding\n\nLine two detail', {
        savedAt: new Date('2026-11-29T10:15:00Z'),
      });
      expect(first).toContain('### Saved Excerpt (');
      expect(first).toContain('> Line one finding\n>\n> Line two detail');

      const merged = formatHighlightedExcerptForNote('Second key quote', {
        existingContent: first,
        savedAt: new Date('2026-11-29T10:20:00Z'),
      });
      expect(merged.startsWith(first)).toBe(true);
      expect(merged).toContain('> Second key quote');
    });

    it('enforces MAX_HIGHLIGHT_EXCERPT_LENGTH and MAX_TASK_NOTE_LENGTH bounds cleanly', () => {
      const huge = 'a'.repeat(MAX_HIGHLIGHT_EXCERPT_LENGTH + 500);
      const formatted = formatHighlightedExcerptForNote(huge);
      expect(formatted.length).toBeLessThanOrEqual(MAX_HIGHLIGHT_EXCERPT_LENGTH + 80);
      expect(formatted).toContain('...');

      const maxedOut = formatHighlightedExcerptForNote('new excerpt', {
        existingContent: 'x'.repeat(MAX_TASK_NOTE_LENGTH),
      });
      expect(maxedOut.length).toBeLessThanOrEqual(MAX_TASK_NOTE_LENGTH);
    });

    it('persists highlighted excerpts into local task notes and emits live TASK_NOTES_UPDATED_EVENT', async () => {
      const saved1 = await appendExcerptToTaskNote('task_hl_1', 'Key architectural insight from AI response');
      expect(saved1).not.toBeNull();
      expect(saved1?.content).toContain('> Key architectural insight from AI response');

      const saved2 = await appendExcerptToTaskNote('task_hl_1', 'Follow-up benchmark metric');
      expect(saved2?.content).toContain('> Key architectural insight from AI response');
      expect(saved2?.content).toContain('> Follow-up benchmark metric');

      const stored = getLocalTaskNote('task_hl_1');
      expect(stored?.content).toBe(saved2?.content);
      expect(dispatched.filter((e) => e.type === TASK_NOTES_UPDATED_EVENT).length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('2. Assistant Text Selection Context Resolution', () => {
    function createMockNode(closestMap: Record<string, any>) {
      return {
        nodeType: 1,
        closest: (selector: string) => {
          for (const [key, val] of Object.entries(closestMap)) {
            if (selector.includes(key)) return val;
          }
          return null;
        },
      };
    }

    it('resolves selection inside an assistant message and clamps floating popover coordinates', () => {
      const assistantEl = { id: 'ai-msg-1' };
      const containerEl = {
        contains: (el: any) => el === assistantEl,
      } as unknown as HTMLElement;

      const textNode = createMockNode({ '[data-message="assistant"]': assistantEl });
      const mockSelection = {
        isCollapsed: false,
        rangeCount: 1,
        anchorNode: textNode,
        focusNode: textNode,
        toString: () => 'Important AI insight to save',
        getRangeAt: () => ({
          getBoundingClientRect: () => ({
            top: 220,
            bottom: 242,
            left: 140,
            width: 180,
            height: 22,
          }),
        }),
      } as unknown as Selection;

      const resolved = resolveAssistantSelectionContext(mockSelection, containerEl, {
        width: 1024,
        height: 768,
      });

      expect(resolved).not.toBeNull();
      expect(resolved?.text).toBe('Important AI insight to save');
      expect(resolved?.placement).toBe('above');
      expect(resolved?.top).toBe(170);
      expect(resolved?.left).toBe(230);
    });

    it('places popover below selection when highlighted text is near top of viewport and ignores non-assistant selections', () => {
      const assistantEl = { id: 'ai-msg-2' };
      const containerEl = {
        contains: (el: any) => el === assistantEl,
      } as unknown as HTMLElement;

      const nearTopNode = createMockNode({ '[data-message="assistant"]': assistantEl });
      const nearTopSelection = {
        isCollapsed: false,
        rangeCount: 1,
        anchorNode: nearTopNode,
        focusNode: nearTopNode,
        toString: () => 'Top line excerpt',
        getRangeAt: () => ({
          getBoundingClientRect: () => ({
            top: 12,
            bottom: 32,
            left: 10,
            width: 90,
            height: 20,
          }),
        }),
      } as unknown as Selection;

      const resolvedNearTop = resolveAssistantSelectionContext(nearTopSelection, containerEl, {
        width: 390,
        height: 844,
      });
      expect(resolvedNearTop?.placement).toBe('below');
      expect(resolvedNearTop?.top).toBe(42);
      expect(resolvedNearTop?.left).toBeGreaterThanOrEqual(88);

      // Non-assistant (e.g. user bubble or notes panel) returns null
      const userNode = createMockNode({});
      const userSelection = {
        ...nearTopSelection,
        anchorNode: userNode,
        focusNode: userNode,
      } as unknown as Selection;
      expect(resolveAssistantSelectionContext(userSelection, containerEl)).toBeNull();

      // Interactive control inside assistant message returns null
      const buttonNode = createMockNode({
        '[data-message="assistant"]': assistantEl,
        button: { tagName: 'BUTTON' },
      });
      const buttonSelection = {
        ...nearTopSelection,
        anchorNode: buttonNode,
        focusNode: buttonNode,
      } as unknown as Selection;
      expect(resolveAssistantSelectionContext(buttonSelection, containerEl)).toBeNull();
    });
  });

  describe('3. Multi-Step Reasoning Progress Bar Metrics in TaskView Header', () => {
    it('stays hidden when task is idle with fewer than 2 steps', () => {
      const metrics = computeReasoningProgress({
        steps: [],
        status: 'idle',
        phase: 'idle',
        isLoading: false,
      });
      expect(metrics.isVisible).toBe(false);
      expect(metrics.percent).toBe(0);
    });

    it('calculates live step progress and phase weighting during long-running multi-step reasoning', () => {
      const metrics = computeReasoningProgress({
        steps: [
          { id: 's1', label: 'Deconstruct requirements', status: 'completed' },
          { id: 's2', label: 'Search authoritative sources', status: 'running' },
          { id: 's3', label: 'Verify benchmark metrics', status: 'pending' },
          { id: 's4', label: 'Synthesize final report', status: 'pending' },
        ],
        status: 'running',
        phase: 'tool-calling',
        isLoading: true,
      });

      expect(metrics.isVisible).toBe(true);
      expect(metrics.isRunning).toBe(true);
      expect(metrics.isMultiStep).toBe(true);
      expect(metrics.completedCount).toBe(1);
      expect(metrics.totalSteps).toBe(4);
      expect(metrics.activeStepIndex).toBe(2);
      expect(metrics.activeStepLabel).toBe('Search authoritative sources');
      expect(metrics.percent).toBe(40);
    });

    it('handles phase-only loading before steps hydrate, completed runs, and interrupted error runs', () => {
      const phaseOnly = computeReasoningProgress({
        steps: [],
        status: 'running',
        phase: 'thinking',
        isLoading: true,
      });
      expect(phaseOnly.isVisible).toBe(true);
      expect(phaseOnly.percent).toBe(30);
      expect(phaseOnly.activeStepLabel).toContain('Analyzing');

      const completed = computeReasoningProgress({
        steps: [
          { id: 's1', label: 'Plan', status: 'completed' },
          { id: 's2', label: 'Execute', status: 'completed' },
        ],
        status: 'completed',
        phase: 'completed',
        isLoading: false,
      });
      expect(completed.isVisible).toBe(true);
      expect(completed.isCompleted).toBe(true);
      expect(completed.percent).toBe(100);

      const errored = computeReasoningProgress({
        steps: [
          { id: 's1', label: 'Plan', status: 'completed' },
          { id: 's2', label: 'Query API', status: 'error' },
          { id: 's3', label: 'Synthesize', status: 'pending' },
        ],
        status: 'error',
        phase: 'error',
        isLoading: false,
      });
      expect(errored.isVisible).toBe(true);
      expect(errored.hasError).toBe(true);
      expect(errored.activeStepLabel).toContain('Query API');
    });
  });

  describe('4. Component Wiring & Accessibility Contracts', () => {
    it('wires HighlightToNotesPopover, TaskNotesPanel live sync, and TaskView header progress bar cleanly', () => {
      const appSrc = readFileSync(resolve(__dirname, '../src/App.tsx'), 'utf-8');
      const chatViewSrc = readFileSync(resolve(__dirname, '../src/components/agent/ChatView.tsx'), 'utf-8');
      const notesPanelSrc = readFileSync(resolve(__dirname, '../src/components/agent/TaskNotesPanel.tsx'), 'utf-8');
      const progressBarSrc = readFileSync(resolve(__dirname, '../src/components/agent/TaskReasoningProgressBar.tsx'), 'utf-8');

      expect(appSrc).toContain('TaskReasoningProgressBar');
      expect(appSrc).toContain('data-testid="task-view-header"');
      expect(appSrc).toContain('appendExcerptToTaskNote');
      expect(appSrc).toContain('onSaveHighlightToNotes=');
      expect(chatViewSrc).toContain('HighlightToNotesPopover');
      expect(chatViewSrc).toContain('onSaveHighlightToNotes');
      expect(notesPanelSrc).toContain('TASK_NOTES_UPDATED_EVENT');
      expect(progressBarSrc).toContain('role="progressbar"');
      expect(progressBarSrc).toContain('tabular-nums');
      expect(progressBarSrc).toContain('motion-reduce:');
    });
  });
});
