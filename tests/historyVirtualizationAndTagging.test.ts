import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('../src/lib/firebaseAuthorization', () => ({
  getFirebaseAuthorizationHeader: vi.fn().mockResolvedValue(null),
}));

import {
  autoTagSessionBatch,
  getStoredSessionTags,
  getTaskTagDisplayLabel,
  groupTasksByCategory,
  inferPrimaryTaskCategory,
  saveSessionTagsBatch,
  type TaskTag,
} from '../src/lib/taskTaggingService';
import {
  computeVirtualWindow,
  flattenGroupedHistoryRows,
  type HistoryTaskGroup,
} from '../src/lib/historyVirtualization';
import { filterTasks, type TaskHistoryItem } from '../src/components/history/HistoryPanel';

describe('HistoryPanel Virtual Scrolling & Automated Category Grouping', () => {
  const storageMap = new Map<string, string>();
  const dispatchEventSpy = vi.fn();

  beforeEach(() => {
    storageMap.clear();
    dispatchEventSpy.mockReset();

    const mockLocalStorage = {
      getItem: (key: string) => storageMap.get(key) ?? null,
      setItem: (key: string, val: string) => storageMap.set(key, val),
      removeItem: (key: string) => storageMap.delete(key),
      clear: () => storageMap.clear(),
    };

    vi.stubGlobal('window', {
      localStorage: mockLocalStorage,
      dispatchEvent: dispatchEventSpy,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal('localStorage', mockLocalStorage);
  });

  describe('Automated Prompt-Based Category Tagging & Grouping', () => {
    it('maps internal Analysis tag to Data Analysis display label and supports synonyms', () => {
      expect(getTaskTagDisplayLabel('Analysis')).toBe('Data Analysis');
      expect(getTaskTagDisplayLabel('data analysis')).toBe('Data Analysis');
      expect(getTaskTagDisplayLabel('Coding')).toBe('Coding');
      expect(getTaskTagDisplayLabel('Research')).toBe('Research');
      expect(getTaskTagDisplayLabel('Design')).toBe('Design');
    });

    it('groups past tasks by inferred categories (Coding, Research, Design, Data Analysis, General)', () => {
      const tasks: TaskHistoryItem[] = [
        {
          id: 't1',
          prompt: 'Refactor the TypeScript React hook and fix an API bug',
          title: 'React Hook Bugfix',
          created_at: '2026-11-28T10:00:00.000Z',
        },
        {
          id: 't2',
          prompt: 'Research latest peer-reviewed citations on solid-state batteries',
          title: 'Solid-State Battery Study',
          created_at: '2026-11-28T09:00:00.000Z',
        },
        {
          id: 't3',
          prompt: 'Design a responsive Figma wireframe and dark mode UI palette',
          title: 'Dashboard UI Wireframe',
          created_at: '2026-11-28T08:00:00.000Z',
        },
        {
          id: 't4',
          prompt: 'Run a CSV data analysis of Q4 sales revenue trends with pandas charts',
          title: 'Q4 Revenue Data Analysis',
          created_at: '2026-11-28T07:00:00.000Z',
        },
        {
          id: 't5',
          prompt: 'Write a unit test for the Node GraphQL middleware endpoint',
          title: 'GraphQL Middleware Tests',
          created_at: '2026-11-28T06:00:00.000Z',
        },
        {
          id: 't6',
          prompt: 'Hello there, how is your day going?',
          title: 'Casual Greeting',
          created_at: '2026-11-28T05:00:00.000Z',
        },
      ];

      expect(inferPrimaryTaskCategory(tasks[3]).displayLabel).toBe('Data Analysis');

      const groups = groupTasksByCategory(tasks, {});
      const labels = groups.map((g) => g.label);

      expect(labels).toContain('Coding');
      expect(labels).toContain('Research');
      expect(labels).toContain('Design');
      expect(labels).toContain('Data Analysis');
      // Coding has 2 tasks so it appears first; General always appears last
      expect(groups[0].label).toBe('Coding');
      expect(groups[0].tasks.map((t) => t.id)).toEqual(['t1', 't5']);
      expect(groups[groups.length - 1].label).toBe('General');
    });

    it('filters tasks by both Data Analysis display label and Analysis canonical tag', () => {
      const tasks: TaskHistoryItem[] = [
        {
          id: 'da-1',
          prompt: 'Analyze CSV sales metrics and plot revenue forecast dashboard',
          title: 'Sales KPI Report',
          created_at: '2026-11-28T10:00:00.000Z',
        },
        {
          id: 'code-1',
          prompt: 'Fix TypeScript compiler error in React component',
          title: 'TS Compiler Fix',
          created_at: '2026-11-28T09:00:00.000Z',
        },
      ];

      const byDisplayLabel = filterTasks(tasks, '', 'all', undefined, undefined, new Date(), 'Data Analysis');
      expect(byDisplayLabel.map((t) => t.id)).toEqual(['da-1']);

      const byCanonical = filterTasks(tasks, '', 'all', undefined, undefined, new Date(), 'Analysis');
      expect(byCanonical.map((t) => t.id)).toEqual(['da-1']);

      const bySearchPhrase = filterTasks(tasks, 'data analysis', 'all', undefined, undefined, new Date(), 'all');
      expect(bySearchPhrase.map((t) => t.id)).toEqual(['da-1']);
    });

    it('auto-tags 300+ untagged sessions efficiently in batched writes without spamming storage events', async () => {
      const prompts = [
        'Build a React TypeScript API component',
        'Research latest quantum computing papers and citations',
        'Design a Figma wireframe and typography palette',
        'Analyze Q4 revenue CSV dataset with pandas and KPI charts',
      ];
      const sessions = Array.from({ length: 300 }, (_, i) => ({
        id: `bulk-session-${i}`,
        title: `Session ${i}`,
        prompt: prompts[i % prompts.length],
      }));

      const t0 = performance.now();
      const stored = await autoTagSessionBatch(sessions);
      const elapsedMs = performance.now() - t0;

      expect(Object.keys(stored)).toHaveLength(300);
      expect(stored['bulk-session-0']).toContain('Coding');
      expect(stored['bulk-session-1']).toContain('Research');
      expect(stored['bulk-session-2']).toContain('Design');
      expect(stored['bulk-session-3']).toContain('Analysis');
      // Batched persistence fires at most 2 events (overflow + primary batch) instead of 300
      expect(dispatchEventSpy.mock.calls.length).toBeLessThanOrEqual(3);
      expect(elapsedMs).toBeLessThan(1000);
    });

    it('persists batch updates cleanly via saveSessionTagsBatch', () => {
      saveSessionTagsBatch({
        's-1': ['Coding'],
        's-2': ['Data Analysis' as TaskTag],
      });
      const saved = getStoredSessionTags();
      expect(saved['s-1']).toEqual(['Coding']);
      expect(saved['s-2']).toEqual(['Analysis']);
    });
  });

  describe('Windowing & Virtual Row Flattening for Hundreds of Sessions', () => {
    it('flattens 600 grouped tasks into stable-keyed header + task rows with monotonic stagger indices', () => {
      const sampleTasks: TaskHistoryItem[] = Array.from({ length: 600 }, (_, idx) => ({
        id: `task-${idx}`,
        title: `Task ${idx}`,
        prompt:
          idx % 4 === 0
            ? 'Implement React TypeScript endpoint'
            : idx % 4 === 1
              ? 'Research competitor literature citations'
              : idx % 4 === 2
                ? 'Design responsive UI mockup palette'
                : 'Analyze CSV revenue KPI dataset chart',
        created_at: new Date(Date.now() - idx * 60_000).toISOString(),
      }));

      const groups: HistoryTaskGroup<TaskHistoryItem>[] = groupTasksByCategory(sampleTasks, {});
      const rows = flattenGroupedHistoryRows(groups);

      const headerRows = rows.filter((r) => r.kind === 'header');
      const taskRows = rows.filter((r) => r.kind === 'task');

      expect(headerRows.length).toBe(groups.length);
      expect(taskRows.length).toBe(600);
      expect(rows.length).toBe(600 + groups.length);

      // Keys are unique and stagger indices are strictly monotonic 0..599
      const uniqueKeys = new Set(rows.map((r) => r.key));
      expect(uniqueKeys.size).toBe(rows.length);
      expect(taskRows[0].staggerIndex).toBe(0);
      expect(taskRows[599].staggerIndex).toBe(599);
    });

    it('windows 1,000 rows down to a small bounded viewport slice at any scroll offset', () => {
      const topWindow = computeVirtualWindow({
        totalCount: 1000,
        scrollTop: 0,
        viewportHeight: 650,
        estimatedRowHeight: 108,
        overscanCount: 4,
      });
      expect(topWindow.startIndex).toBe(0);
      expect(topWindow.visibleCount).toBeLessThan(20);
      expect(topWindow.totalHeightPx).toBe(108_000);

      const midWindow = computeVirtualWindow({
        totalCount: 1000,
        scrollTop: 54_000, // halfway down
        viewportHeight: 650,
        estimatedRowHeight: 108,
        overscanCount: 4,
      });
      expect(midWindow.startIndex).toBeGreaterThan(490);
      expect(midWindow.endIndex).toBeLessThan(520);
      expect(midWindow.visibleCount).toBeLessThan(20);
      expect(midWindow.offsetTopPx).toBe(midWindow.startIndex * 108);

      const emptyWindow = computeVirtualWindow({
        totalCount: 0,
        scrollTop: 0,
        viewportHeight: 650,
      });
      expect(emptyWindow.visibleCount).toBe(0);
      expect(emptyWindow.endIndex).toBe(-1);
    });
  });

  describe('HistoryPanel Integration Contracts', () => {
    it('wires react-virtuoso customScrollParent, category grouping toggle, and category filter strip', () => {
      const src = readFileSync(
        resolve(process.cwd(), 'src/components/history/HistoryPanel.tsx'),
        'utf8'
      );
      expect(src).toContain("from 'react-virtuoso'");
      expect(src).toContain('<Virtuoso');
      expect(src).toContain('customScrollParent={scrollContainerEl}');
      expect(src).toContain('data-virtualized="true"');
      expect(src).toContain('flattenGroupedHistoryRows');
      expect(src).toContain('groupTasksByCategory');
      expect(src).toContain('data-testid="history-group-by-category-btn"');
      expect(src).toContain('data-testid="history-group-by-date-btn"');
      expect(src).toContain('data-testid="history-category-filter-bar"');
      expect(src).toContain("window.addEventListener('manus_session_tags_updated'");
      expect(src).toContain('getTaskTagDisplayLabel');
    });
  });
});
