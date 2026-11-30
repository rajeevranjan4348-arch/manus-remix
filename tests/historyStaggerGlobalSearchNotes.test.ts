import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  parseGlobalSearchQuery,
  filterGlobalTasks,
  matchesTaskDateFilter,
  type SearchableTaskRecord,
} from '../src/lib/globalTaskSearch';
import {
  sanitizeNoteDocId,
  sanitizeTaskFieldId,
  MAX_TASK_NOTE_LENGTH,
  getLocalTaskNote,
  saveLocalTaskNote,
  removeLocalTaskNote,
  TASK_NOTES_STORAGE_KEY,
} from '../src/lib/taskNotesService';

const NOW = new Date('2026-11-28T16:00:00.000Z');

const SAMPLE_TASKS: SearchableTaskRecord[] = [
  {
    id: 'task_1',
    title: 'Build React GraphQL Dashboard',
    prompt: 'Create a dashboard using React and TypeScript',
    created_at: '2026-11-28T14:00:00.000Z', // today
    content: 'Implemented Apollo client with schema caching',
    summary: 'React dashboard with GraphQL schema',
    noteContent: '## Follow-up\nRemember to benchmark hydration latency on Android.',
    tags: ['Coding', 'Design'],
  },
  {
    id: 'task_2',
    title: 'Q4 Semiconductor Market Research',
    prompt: 'Analyze NVIDIA and TSMC supply chain trends',
    created_at: '2026-11-27T11:00:00.000Z', // yesterday
    content: 'Collected foundry utilization reports for 2026',
    summary: 'Foundry capacity analysis',
    tags: ['Research', 'Analysis'],
  },
  {
    id: 'task_3',
    title: 'Weekly Slack Automation Bot',
    prompt: 'Set up webhook workflow for sprint standups',
    created_at: '2026-11-24T09:00:00.000Z', // within 7 days
    content: 'Configured HMAC signed webhook delivery',
    tags: ['Automation'],
  },
  {
    id: 'task_4',
    title: 'Product Launch Blog Post Draft',
    prompt: 'Write an announcement post for v2.0',
    created_at: '2026-11-05T10:00:00.000Z', // within 30 days
    content: 'Drafted launch copy and release highlights',
    tags: ['Writing'],
  },
  {
    id: 'task_5',
    title: 'Legacy Migration Audit',
    prompt: 'Audit archived records from last quarter',
    created_at: '2026-09-10T10:00:00.000Z', // older than 30 days
    content: 'Checked old migration scripts',
    tags: ['General'],
  },
];

describe('Global Task Search Engine', () => {
  it('parses inline #tag, tag:, date presets, exact YYYY-MM-DD dates, and keywords', () => {
    const parsed1 = parseGlobalSearchQuery('graphql #coding date:today');
    expect(parsed1.keywords).toEqual(['graphql']);
    expect(parsed1.tag).toBe('Coding');
    expect(parsed1.datePreset).toBe('today');
    expect(parsed1.exactDate).toBeNull();

    const parsed2 = parseGlobalSearchQuery('tag:research date:2026-11-27 supply chain');
    expect(parsed2.keywords).toEqual(['supply', 'chain']);
    expect(parsed2.tag).toBe('Research');
    expect(parsed2.exactDate).toBe('2026-11-27');
  });

  it('filters past tasks by keyword across title, prompt, content, and markdown notes', () => {
    const noteMatch = filterGlobalTasks(SAMPLE_TASKS, {
      query: 'hydration latency',
      now: NOW,
    });
    expect(noteMatch).toHaveLength(1);
    expect(noteMatch[0].task.id).toBe('task_1');
    expect(noteMatch[0].matchedFields).toContain('note');
    expect(noteMatch[0].snippet.toLowerCase()).toContain('hydration latency');

    const contentMatch = filterGlobalTasks(SAMPLE_TASKS, {
      query: 'foundry utilization',
      now: NOW,
    });
    expect(contentMatch).toHaveLength(1);
    expect(contentMatch[0].task.id).toBe('task_2');
    expect(contentMatch[0].matchedFields).toContain('content');
  });

  it('filters past tasks by date presets and exact ISO date', () => {
    expect(matchesTaskDateFilter('2026-11-28T14:00:00.000Z', 'today', null, NOW)).toBe(true);
    expect(matchesTaskDateFilter('2026-11-27T11:00:00.000Z', 'yesterday', null, NOW)).toBe(true);
    expect(matchesTaskDateFilter('2026-11-24T09:00:00.000Z', 'week', null, NOW)).toBe(true);
    expect(matchesTaskDateFilter('2026-11-05T10:00:00.000Z', 'month', null, NOW)).toBe(true);
    expect(matchesTaskDateFilter('2026-09-10T10:00:00.000Z', 'month', null, NOW)).toBe(false);

    const exact = filterGlobalTasks(SAMPLE_TASKS, {
      query: 'date:2026-11-27',
      now: NOW,
    });
    expect(exact.map((r) => r.task.id)).toEqual(['task_2']);
  });

  it('combines tag, date, and keyword filters accurately', () => {
    const combined = filterGlobalTasks(SAMPLE_TASKS, {
      query: 'webhook',
      tagFilter: 'Automation',
      dateFilter: 'week',
      now: NOW,
    });
    expect(combined.map((r) => r.task.id)).toEqual(['task_3']);

    const mismatch = filterGlobalTasks(SAMPLE_TASKS, {
      query: 'webhook',
      tagFilter: 'Research',
      dateFilter: 'week',
      now: NOW,
    });
    expect(mismatch).toHaveLength(0);
  });
});

describe('Persistent Task Markdown Notes Service', () => {
  const storageBacking = new Map<string, string>();

  beforeEach(() => {
    storageBacking.clear();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => storageBacking.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storageBacking.set(k, v);
        },
        removeItem: (k: string) => {
          storageBacking.delete(k);
        },
        clear: () => {
          storageBacking.clear();
        },
      },
    });
  });

  it('sanitizes note document IDs and task IDs to Firestore-safe identifiers', () => {
    expect(sanitizeNoteDocId('task/123?abc#def')).toBe('note_task_123_abc_def');
    expect(sanitizeTaskFieldId('task/123?abc#def')).toBe('task_123_abc_def');
    expect(sanitizeNoteDocId('a'.repeat(200)).length).toBeLessThanOrEqual(128);
    expect(/^[a-zA-Z0-9_\-]+$/.test(sanitizeNoteDocId('weird id!@#'))).toBe(true);
  });

  it('persists, reads, clamps to MAX_TASK_NOTE_LENGTH, and deletes local markdown notes', () => {
    const oversized = 'x'.repeat(MAX_TASK_NOTE_LENGTH + 250);
    const saved = saveLocalTaskNote({
      noteId: sanitizeNoteDocId('task_abc'),
      taskId: 'task_abc',
      userId: 'local',
      content: oversized,
      createdAt: '2026-11-28T10:00:00.000Z',
      updatedAt: '2026-11-28T10:00:00.000Z',
    });

    expect(saved.content.length).toBe(MAX_TASK_NOTE_LENGTH);
    expect(storageBacking.has(TASK_NOTES_STORAGE_KEY)).toBe(true);

    const fetched = getLocalTaskNote('task_abc');
    expect(fetched?.content.length).toBe(MAX_TASK_NOTE_LENGTH);

    removeLocalTaskNote('task_abc');
    expect(getLocalTaskNote('task_abc')).toBeNull();
  });
});

describe('UI & Persistence Integration Contracts', () => {
  it('wires load-triggered stagger cycle and skeletons in HistoryPanel', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/history/HistoryPanel.tsx'), 'utf8');
    expect(src).toContain('listLoadCycle');
    expect(src).toContain('data-testid="history-task-list-skeleton"');
    expect(src).toContain('data-stagger-load-cycle={listLoadCycle}');
    expect(src).toContain('history-task-list-${openAnimationCycle}-${listLoadCycle}');
    expect(src).toContain('session-${openAnimationCycle}-${listLoadCycle}-${task.id}');
  });

  it('removes the Topbar search button and renders Suggested Actions horizontal scrollbar below the ChatView input', () => {
    const topbarSrc = readFileSync(resolve(process.cwd(), 'src/components/layout/Topbar.tsx'), 'utf8');
    expect(topbarSrc).not.toContain('<GlobalTaskSearch');
    expect(topbarSrc).not.toContain('topbar-global-search-trigger');

    const chatViewSrc = readFileSync(resolve(process.cwd(), 'src/components/agent/ChatView.tsx'), 'utf8');
    const inputIdx = chatViewSrc.indexOf('data-testid="manus-input-container"');
    const actionsIdx = chatViewSrc.indexOf('data-testid="chat-suggested-actions-bar"');
    expect(inputIdx).toBeGreaterThan(-1);
    expect(actionsIdx).toBeGreaterThan(inputIdx);
    expect(chatViewSrc).toContain('Summarize findings');
    expect(chatViewSrc).toContain('Find more sources');
    expect(chatViewSrc).toContain('Refine code');
    expect(chatViewSrc).toContain('overflow-x-auto touch-pan-x');
  });

  it('mounts TaskNotesPanel and Notes toggle inside TaskView in App.tsx', () => {
    const appSrc = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    const notesSrc = readFileSync(resolve(process.cwd(), 'src/components/agent/TaskNotesPanel.tsx'), 'utf8');
    expect(appSrc).toContain('TaskNotesPanel');
    expect(appSrc).toContain('data-testid="task-notes-toggle-btn"');
    expect(notesSrc).toContain('MarkdownRenderer');
    expect(notesSrc).toContain('data-testid="task-notes-textarea"');
    expect(notesSrc).toContain('data-testid="task-notes-preview"');
  });

  it('defines TaskNote schema in firebase-blueprint.json and enforces it in firestore.rules', () => {
    const blueprint = JSON.parse(
      readFileSync(resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8')
    );
    expect(blueprint.entities.TaskNote).toBeDefined();
    expect(blueprint.firestore['/users/{userId}/task_notes/{noteId}']).toBeDefined();

    const rules = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');
    expect(rules).toContain('function isValidTaskNote(');
    expect(rules).toContain('match /task_notes/{noteId}');
  });
});
