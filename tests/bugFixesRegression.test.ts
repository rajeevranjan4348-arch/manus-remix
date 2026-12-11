import { describe, it, expect, beforeEach } from 'vitest';
import { resolveMultiPartDirectAnswers } from '../server/multiPartFallback';
import {
  MODEL_CATALOG,
  SELECTED_MODEL_STORAGE_KEY,
  getSelectedModelId,
  setSelectedModelId,
  resolveAgentModelForSelection,
  resolveResponseModelBadge,
} from '../src/lib/modelCatalog';
import {
  ENABLED_CONNECTORS_STORAGE_KEY,
  DEFAULT_ENABLED_CONNECTORS,
  getEnabledConnectorIds,
  setEnabledConnectorIds,
  toggleEnabledConnectorId,
} from '../src/lib/activeConnectors';
import { getLibraryItems, syncTasksToLibrary } from '../src/lib/libraryStore';
import { generateConciseChatTitle } from '../src/lib/chatTitle';

function installMemoryLocalStorage() {
  const store = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
}

describe('Deku AI Confirmed Bug Fixes Regression Suite', () => {
  beforeEach(() => {
    installMemoryLocalStorage();
  });

  describe('Tier 1: Multi-part prompt completeness', () => {
    it('answers both arithmetic and factual sub-questions in a combined prompt', () => {
      const answer = resolveMultiPartDirectAnswers(
        'What is 17 * 24, and what is the capital of Japan?'
      );
      expect(answer).not.toBeNull();
      expect(answer).toContain('408');
      expect(answer).toContain('Tokyo');
    });

    it('handles multiple arithmetic expressions and capitals in one prompt', () => {
      const answer = resolveMultiPartDirectAnswers(
        'Calculate 12 + 8 and 9 * 7, plus tell me the capital of France.'
      );
      expect(answer).not.toBeNull();
      expect(answer).toContain('20');
      expect(answer).toContain('63');
      expect(answer).toContain('Paris');
    });
  });

  describe('Tier 1: Unified model catalog & routing', () => {
    it('persists selected model and resolves matching backend model & response badge', () => {
      expect(MODEL_CATALOG.length).toBeGreaterThanOrEqual(5);

      const selected = setSelectedModelId('manus-1.6-max');
      expect(selected.id).toBe('manus-1.6-max');
      expect(localStorage.getItem(SELECTED_MODEL_STORAGE_KEY)).toBe('manus-1.6-max');
      expect(getSelectedModelId()).toBe('manus-1.6-max');

      const routedModel = resolveAgentModelForSelection('manus-1.6-max');
      expect(routedModel).toBe('google/manus-1.6-max');

      const badge = resolveResponseModelBadge({
        requestedModel: 'google/manus-1.6-max',
        actualModel: 'gemini-3.1-pro-preview',
        fallbackUsed: false,
      });
      expect(badge.label).toBe('Overdrive');
      expect(badge.label).not.toMatch(/faux|%/i);
    });

    it('falls back to active selected model badge when executionMetadata is absent', () => {
      setSelectedModelId('claude-3.5-sonnet');
      const badge = resolveResponseModelBadge(null);
      expect(badge.label).toBe('Blackwhip');
    });
  });

  describe('Tier 2: Shared Connectors state synchronization', () => {
    it('returns default enabled connectors and syncs toggles via localStorage', () => {
      expect(getEnabledConnectorIds()).toEqual(DEFAULT_ENABLED_CONNECTORS);

      const toggledOff = toggleEnabledConnectorId('gmail');
      expect(toggledOff.enabled).toBe(false);
      expect(getEnabledConnectorIds()).not.toContain('gmail');

      const toggledOn = toggleEnabledConnectorId('docs');
      expect(toggledOn.enabled).toBe(true);
      expect(getEnabledConnectorIds()).toContain('docs');

      setEnabledConnectorIds(['web_search', 'drive']);
      expect(JSON.parse(localStorage.getItem(ENABLED_CONNECTORS_STORAGE_KEY) || '[]')).toEqual([
        'web_search',
        'drive',
      ]);
    });
  });

  describe('Tier 2: Remove fabricated Library PDFs', () => {
    it('does not fabricate 890 KB Task Document Output PDFs for plain-text tasks', () => {
      syncTasksToLibrary([
        {
          id: 'task_plain_1',
          title: 'Quick question',
          prompt: 'What is 17 * 24, and what is the capital of Japan?',
          outputFormat: 'report',
          created_at: new Date().toISOString(),
        },
      ]);

      expect(getLibraryItems()).toEqual([]);
    });

    it('prunes legacy fabricated placeholder entries with url === "#"', () => {
      localStorage.setItem(
        'manus_library_files',
        JSON.stringify([
          {
            id: 'lib-task-doc-old',
            name: 'Chat - Executive Report.pdf',
            type: 'doc',
            size: '890 KB',
            createdAt: new Date().toISOString(),
            source: 'Task Document Output',
            url: '#',
          },
          {
            id: 'lib-shared-real',
            name: 'quarterly.pdf',
            type: 'doc',
            size: '120 KB',
            createdAt: new Date().toISOString(),
            source: 'File Attachment',
            url: 'data:application/pdf;base64,JVBERi0=',
          },
        ])
      );

      const items = getLibraryItems();
      expect(items).toHaveLength(1);
      expect(items[0].id).toBe('lib-shared-real');
    });
  });

  describe('Tier 4: Concise chat title generation', () => {
    it('produces a concise 3-6 word plain-text title without markdown or filler prefixes', () => {
      const title = generateConciseChatTitle(
        'Can you please explain what is 17 * 24 and what is the capital of Japan?',
        '- **17 × 24 = 408**\n- **Tokyo** is the capital of Japan.'
      );
      const wordCount = title.split(/\s+/).filter(Boolean).length;
      expect(wordCount).toBeGreaterThanOrEqual(2);
      expect(wordCount).toBeLessThanOrEqual(6);
      expect(title).not.toMatch(/\*\*|[#`]/);
      expect(title.toLowerCase()).not.toContain('can you please');
    });
  });
});
