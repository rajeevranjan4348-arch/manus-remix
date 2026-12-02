import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  BookOpen,
  Search,
  Plus,
  Pencil,
  Trash2,
  Check,
  X,
  RefreshCw,
  Clock,
  Brain,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { auth } from '@/lib/firebase';
import { useFirebase } from '@/context/FirebaseContext';
import { longTermMemory, type MemoryRecord } from '@/lib/longTermMemory';

type MemoryCategory = MemoryRecord['category'];
type MemoryFilter = 'all' | 'retrieved' | MemoryCategory;

const CATEGORY_LABELS: Record<MemoryCategory, string> = {
  preference: 'Preference',
  fact: 'Fact',
  instruction: 'Instruction',
  project_context: 'Project',
};

const CATEGORY_OPTIONS: { id: MemoryCategory; label: string }[] = [
  { id: 'preference', label: 'Preference' },
  { id: 'fact', label: 'Fact' },
  { id: 'instruction', label: 'Instruction' },
  { id: 'project_context', label: 'Project' },
];

const MAX_KEY_LENGTH = 80;
const MAX_VALUE_LENGTH = 600;

function formatRelativeTime(iso?: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffMs = Date.now() - ts;
  if (diffMs < 60_000) return 'just now';
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  try {
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

export interface PersonalizationMemoriesSectionProps {
  /** Optional override primarily for testing */
  userIdOverride?: string;
}

export function PersonalizationMemoriesSection({ userIdOverride }: PersonalizationMemoriesSectionProps = {}) {
  const { user: fbUser } = useFirebase();
  const activeUserId = userIdOverride || fbUser?.uid || auth?.currentUser?.uid || 'usr_manus_default';

  const [memories, setMemories] = useState<MemoryRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeFilter, setActiveFilter] = useState<MemoryFilter>('all');

  // Add new memory state
  const [isAdding, setIsAdding] = useState<boolean>(false);
  const [newKey, setNewKey] = useState<string>('');
  const [newValue, setNewValue] = useState<string>('');
  const [newCategory, setNewCategory] = useState<MemoryCategory>('preference');
  const [isSubmittingNew, setIsSubmittingNew] = useState<boolean>(false);

  // Edit specific memory state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editKey, setEditKey] = useState<string>('');
  const [editValue, setEditValue] = useState<string>('');
  const [editCategory, setEditCategory] = useState<MemoryCategory>('fact');
  const [isSavingEdit, setIsSavingEdit] = useState<boolean>(false);

  // Inline delete / clear confirmation states
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState<boolean>(false);
  const [isClearingAll, setIsClearingAll] = useState<boolean>(false);

  const loadMemories = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      try {
        const list = forceRefresh
          ? await longTermMemory.refreshMemories(activeUserId)
          : await longTermMemory.getMemories(activeUserId);
        setMemories(Array.isArray(list) ? list : []);
      } catch {
        setMemories([]);
      } finally {
        setLoading(false);
      }
    },
    [activeUserId]
  );

  useEffect(() => {
    void loadMemories(true);
  }, [loadMemories]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleMemoryEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ userId?: string }>).detail;
      if (!detail?.userId || detail.userId === activeUserId) {
        void loadMemories(false);
      }
    };
    window.addEventListener('manus_memory_updated', handleMemoryEvent);
    return () => window.removeEventListener('manus_memory_updated', handleMemoryEvent);
  }, [activeUserId, loadMemories]);

  const retrievedCount = useMemo(
    () => memories.filter((m) => (m.retrievalCount ?? 0) > 0 || Boolean(m.lastRetrievedAt)).length,
    [memories]
  );

  const filteredMemories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return memories.filter((record) => {
      if (activeFilter === 'retrieved') {
        if (!((record.retrievalCount ?? 0) > 0 || Boolean(record.lastRetrievedAt))) {
          return false;
        }
      } else if (activeFilter !== 'all' && record.category !== activeFilter) {
        return false;
      }

      if (!q) return true;
      return (
        record.key.toLowerCase().includes(q) ||
        record.value.toLowerCase().includes(q) ||
        CATEGORY_LABELS[record.category].toLowerCase().includes(q) ||
        (record.source || '').toLowerCase().includes(q)
      );
    });
  }, [memories, searchQuery, activeFilter]);

  const startEditing = (record: MemoryRecord) => {
    setConfirmDeleteId(null);
    setEditingId(record.id);
    setEditKey(record.key);
    setEditValue(record.value);
    setEditCategory(record.category);
  };

  const cancelEditing = () => {
    setEditingId(null);
    setEditKey('');
    setEditValue('');
  };

  const handleSaveEdit = async (id: string) => {
    const trimmedKey = editKey.trim();
    const trimmedValue = editValue.trim();
    if (!trimmedKey || !trimmedValue) {
      toast.error('Please enter both a label and memory content');
      return;
    }

    setIsSavingEdit(true);
    try {
      const res = await longTermMemory.updateMemoryVerified(activeUserId, id, {
        key: trimmedKey,
        value: trimmedValue,
        category: editCategory,
      });
      if (!res.persisted || !res.record) {
        toast.error(res.error || 'Could not update memory');
        return;
      }
      setMemories((prev) => prev.map((m) => (m.id === id ? res.record! : m)));
      cancelEditing();
      toast.success('Memory updated');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleToggleEnabled = async (record: MemoryRecord) => {
    setBusyId(record.id);
    try {
      const nextEnabled = !record.isEnabled;
      const res = await longTermMemory.updateMemoryVerified(activeUserId, record.id, {
        isEnabled: nextEnabled,
      });
      if (!res.persisted || !res.record) {
        toast.error(res.error || 'Could not update memory status');
        return;
      }
      setMemories((prev) => prev.map((m) => (m.id === record.id ? res.record! : m)));
      toast.success(nextEnabled ? 'Memory enabled for AI recall' : 'Memory paused');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteMemory = async (id: string) => {
    setBusyId(id);
    try {
      const res = await longTermMemory.deleteMemoryVerified(activeUserId, id);
      if (!res.persisted) {
        toast.error(res.error || 'Could not delete memory');
        return;
      }
      setMemories((prev) => prev.filter((m) => m.id !== id));
      setConfirmDeleteId(null);
      if (editingId === id) {
        cancelEditing();
      }
      toast.success('Memory deleted');
    } finally {
      setBusyId(null);
    }
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedKey = newKey.trim();
    const trimmedValue = newValue.trim();
    if (!trimmedKey || !trimmedValue) {
      toast.error('Please provide both a label and a memory detail');
      return;
    }

    setIsSubmittingNew(true);
    try {
      const res = await longTermMemory.addMemoryVerified({
        userId: activeUserId,
        category: newCategory,
        key: trimmedKey,
        value: trimmedValue,
        source: 'Settings · Personalization',
      });
      if (!res.persisted || !res.record) {
        toast.error(res.error || 'Could not save memory');
        return;
      }
      const updatedList = await longTermMemory.getMemories(activeUserId);
      setMemories(updatedList);
      setNewKey('');
      setNewValue('');
      setNewCategory('preference');
      setIsAdding(false);
      toast.success('Memory saved');
    } finally {
      setIsSubmittingNew(false);
    }
  };

  const handleClearAll = async () => {
    setIsClearingAll(true);
    try {
      await longTermMemory.clearAllMemories(activeUserId);
      setMemories([]);
      setConfirmClearAll(false);
      setEditingId(null);
      setConfirmDeleteId(null);
      toast.success('All saved memories cleared');
    } catch {
      toast.error('Failed to clear memories');
    } finally {
      setIsClearingAll(false);
    }
  };

  const filterTabs: { id: MemoryFilter; label: string; count?: number }[] = [
    { id: 'all', label: 'All', count: memories.length },
    { id: 'retrieved', label: 'Retrieved by AI', count: retrievedCount },
    { id: 'preference', label: 'Preferences' },
    { id: 'fact', label: 'Facts' },
    { id: 'instruction', label: 'Instructions' },
    { id: 'project_context', label: 'Project' },
  ];

  return (
    <section
      data-testid="personalization-memories-section"
      className="pt-5 border-t border-border/50 space-y-3.5"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <BookOpen size={14} className="text-foreground shrink-0" />
            <p className="text-xs font-semibold text-foreground">Saved Memories</p>
            <span
              data-testid="saved-memories-count"
              className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted text-muted-foreground"
            >
              {memories.length}
            </span>
          </div>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            View, edit, pause, or delete specific memories that Deku AI saves and retrieves across chats.
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void loadMemories(true)}
            disabled={loading}
            aria-label="Refresh saved memories"
            title="Refresh saved memories"
            className="p-1.5 rounded-lg border border-border/60 text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={12} className={cn(loading && 'animate-spin')} />
          </button>

          <button
            type="button"
            data-testid="add-memory-toggle-btn"
            onClick={() => {
              setIsAdding((prev) => !prev);
              setConfirmClearAll(false);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-foreground text-background text-[11px] font-medium hover:opacity-90 transition-opacity cursor-pointer"
          >
            {isAdding ? <X size={12} /> : <Plus size={12} />}
            <span>{isAdding ? 'Close' : 'Add Memory'}</span>
          </button>

          {memories.length > 0 &&
            (confirmClearAll ? (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  data-testid="confirm-clear-memories-btn"
                  disabled={isClearingAll}
                  onClick={() => void handleClearAll()}
                  className="px-2 py-1.5 rounded-lg bg-destructive text-destructive-foreground text-[11px] font-medium hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(false)}
                  className="px-2 py-1.5 rounded-lg text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                data-testid="clear-all-memories-btn"
                onClick={() => {
                  setConfirmClearAll(true);
                  setIsAdding(false);
                }}
                className="px-2.5 py-1.5 rounded-lg border border-destructive/30 text-destructive hover:bg-destructive/10 text-[11px] font-medium transition-colors cursor-pointer"
              >
                Clear All
              </button>
            ))}
        </div>
      </div>

      {/* Add Memory Inline Form */}
      {isAdding && (
        <form
          onSubmit={handleAddMemory}
          data-testid="add-memory-form"
          className="p-3 rounded-xl border border-border/70 bg-muted/20 space-y-2.5"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="sm:col-span-2">
              <label htmlFor="new-memory-key" className="text-[11px] font-medium text-foreground block mb-1">
                Label
              </label>
              <input
                id="new-memory-key"
                data-testid="new-memory-key-input"
                type="text"
                maxLength={MAX_KEY_LENGTH}
                placeholder="e.g. Preferred name, Favorite framework"
                value={newKey}
                onChange={(e) => setNewKey(e.target.value)}
                className="w-full text-xs bg-background border border-border/70 rounded-lg px-2.5 py-1.5 text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-1 focus:ring-foreground/20"
              />
            </div>
            <div>
              <label htmlFor="new-memory-category" className="text-[11px] font-medium text-foreground block mb-1">
                Category
              </label>
              <select
                id="new-memory-category"
                data-testid="new-memory-category-select"
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
                className="w-full text-xs bg-background border border-border/70 rounded-lg px-2.5 py-1.5 text-foreground focus:outline-none focus:ring-1 focus:ring-foreground/20"
              >
                {CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="new-memory-value" className="text-[11px] font-medium text-foreground">
                Memory Detail
              </label>
              <span className="text-[10px] font-mono text-muted-foreground">
                {newValue.length}/{MAX_VALUE_LENGTH}
              </span>
            </div>
            <textarea
              id="new-memory-value"
              data-testid="new-memory-value-input"
              rows={2}
              maxLength={MAX_VALUE_LENGTH}
              placeholder="e.g. Call me Alex and respond with TypeScript code examples."
              value={newValue}
              onChange={(e) => setNewValue(e.target.value)}
              className="w-full text-xs bg-background border border-border/70 rounded-lg p-2.5 text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-1 focus:ring-foreground/20 resize-none leading-relaxed"
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setIsAdding(false);
                setNewKey('');
                setNewValue('');
              }}
              className="px-2.5 py-1 rounded-lg text-xs text-muted-foreground hover:text-foreground cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="save-new-memory-btn"
              disabled={isSubmittingNew || !newKey.trim() || !newValue.trim()}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-foreground text-background text-xs font-medium hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
            >
              <Check size={12} />
              <span>{isSubmittingNew ? 'Saving...' : 'Save Memory'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Search & Filter Controls */}
      {memories.length > 0 && (
        <div className="space-y-2">
          <div className="relative">
            <Search
              size={14}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
            />
            <input
              type="text"
              data-testid="memories-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search saved memories..."
              aria-label="Search saved memories"
              className="w-full text-xs bg-muted/30 border border-border/70 rounded-lg pl-8 pr-7 py-1.5 text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-1 focus:ring-foreground/20"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear memory search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X size={12} />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {filterTabs.map((tab) => {
              const selected = activeFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`memory-filter-${tab.id}`}
                  aria-pressed={selected}
                  onClick={() => setActiveFilter(tab.id)}
                  className={cn(
                    'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer shrink-0',
                    selected
                      ? 'bg-foreground text-background border-foreground font-semibold'
                      : 'border-border/60 text-muted-foreground hover:text-foreground bg-card/40'
                  )}
                >
                  <span>{tab.label}</span>
                  {typeof tab.count === 'number' && (
                    <span className={cn('text-[10px] font-mono', selected ? 'opacity-80' : 'text-muted-foreground')}>
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Memories List / Empty / Loading States */}
      {loading ? (
        <div className="space-y-2" data-testid="memories-loading">
          {[0, 1].map((idx) => (
            <div
              key={idx}
              className="p-3 rounded-xl border border-border/50 bg-muted/20 animate-pulse space-y-2"
            >
              <div className="h-3 w-1/3 rounded bg-muted" />
              <div className="h-3 w-3/4 rounded bg-muted/80" />
            </div>
          ))}
        </div>
      ) : memories.length === 0 ? (
        <div
          data-testid="memories-empty-state"
          className="p-4 rounded-xl border border-dashed border-border/70 bg-muted/15 text-center space-y-1.5"
        >
          <Brain size={20} className="mx-auto mb-1 text-muted-foreground/40" />
          <p className="text-xs font-medium text-foreground">No saved memories yet</p>
          <p className="text-[11px] text-muted-foreground leading-relaxed max-w-sm mx-auto">
            Ask Deku AI to remember your preferences in any chat (for example, &ldquo;Remember that my preferred name is Alex&rdquo;) or add one manually above.
          </p>
        </div>
      ) : filteredMemories.length === 0 ? (
        <div
          data-testid="memories-no-results"
          className="p-4 rounded-xl border border-border/60 bg-muted/15 text-center space-y-2"
        >
          <p className="text-xs text-muted-foreground">No memories match your current search or filter.</p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setActiveFilter('all');
            }}
            className="px-2.5 py-1 rounded-lg border border-border/70 text-[11px] font-medium text-foreground hover:bg-muted/50 transition-colors cursor-pointer"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="space-y-2" data-testid="saved-memories-list">
          {filteredMemories.map((record) => {
            const isEditing = editingId === record.id;
            const isConfirmingDelete = confirmDeleteId === record.id;
            const isBusy = busyId === record.id;
            const wasRetrieved = (record.retrievalCount ?? 0) > 0 || Boolean(record.lastRetrievedAt);
            const retrievedTimeLabel = formatRelativeTime(record.lastRetrievedAt);
            const updatedTimeLabel = formatRelativeTime(record.updatedAt);

            return (
              <div
                key={record.id}
                data-testid={`memory-item-${record.id}`}
                data-memory-enabled={record.isEnabled ? 'true' : 'false'}
                data-memory-retrieved={wasRetrieved ? 'true' : 'false'}
                className={cn(
                  'p-3 rounded-xl border transition-colors min-w-0',
                  record.isEnabled
                    ? 'border-border/60 bg-card/40 hover:border-border'
                    : 'border-border/40 bg-muted/20 opacity-75'
                )}
              >
                {isEditing ? (
                  <div
                    className="space-y-2.5"
                    data-testid={`memory-edit-form-${record.id}`}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.stopPropagation();
                        cancelEditing();
                      }
                    }}
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div className="sm:col-span-2">
                        <label className="text-[10px] font-medium text-muted-foreground block mb-1">
                          Label
                        </label>
                        <input
                          type="text"
                          data-testid={`memory-edit-key-${record.id}`}
                          maxLength={MAX_KEY_LENGTH}
                          value={editKey}
                          onChange={(e) => setEditKey(e.target.value)}
                          aria-label="Edit memory label"
                          className="w-full text-xs bg-background border border-border/70 rounded-lg px-2.5 py-1.5 text-foreground focus:outline-none focus:ring-1 focus:ring-foreground/20"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-medium text-muted-foreground block mb-1">
                          Category
                        </label>
                        <select
                          data-testid={`memory-edit-category-${record.id}`}
                          value={editCategory}
                          onChange={(e) => setEditCategory(e.target.value as MemoryCategory)}
                          aria-label="Edit memory category"
                          className="w-full text-xs bg-background border border-border/70 rounded-lg px-2.5 py-1.5 text-foreground focus:outline-none focus:ring-1 focus:ring-foreground/20"
                        >
                          {CATEGORY_OPTIONS.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[10px] font-medium text-muted-foreground">
                          Memory Content
                        </label>
                        <span className="text-[10px] font-mono text-muted-foreground">
                          {editValue.length}/{MAX_VALUE_LENGTH}
                        </span>
                      </div>
                      <textarea
                        rows={2}
                        data-testid={`memory-edit-value-${record.id}`}
                        maxLength={MAX_VALUE_LENGTH}
                        value={editValue}
                        onChange={(e) => setEditValue(e.target.value)}
                        aria-label="Edit memory content"
                        className="w-full text-xs bg-background border border-border/70 rounded-lg p-2.5 text-foreground focus:outline-none focus:ring-1 focus:ring-foreground/20 resize-none leading-relaxed"
                      />
                    </div>

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        data-testid={`memory-edit-cancel-${record.id}`}
                        onClick={cancelEditing}
                        disabled={isSavingEdit}
                        className="px-2.5 py-1 rounded-lg text-xs text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        data-testid={`memory-edit-save-${record.id}`}
                        disabled={isSavingEdit || !editKey.trim() || !editValue.trim()}
                        onClick={() => void handleSaveEdit(record.id)}
                        className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-foreground text-background text-xs font-medium hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
                      >
                        <Check size={12} />
                        <span>{isSavingEdit ? 'Saving...' : 'Save'}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2 min-w-0">
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-foreground break-words">
                            {record.key}
                          </span>
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                            {CATEGORY_LABELS[record.category] || 'Saved'}
                          </span>
                          {wasRetrieved && (
                            <span
                              data-testid={`memory-retrieved-badge-${record.id}`}
                              title={
                                record.lastRetrievedAt
                                  ? `Last retrieved by AI at ${new Date(record.lastRetrievedAt).toLocaleString()}`
                                  : 'Retrieved by AI'
                              }
                              className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded border border-border/70 bg-muted/60 text-foreground"
                            >
                              <Clock size={12} className="shrink-0" />
                              <span>
                                Retrieved
                                {(record.retrievalCount ?? 0) > 1 ? ` ${record.retrievalCount}×` : ''}
                                {retrievedTimeLabel ? ` · ${retrievedTimeLabel}` : ''}
                              </span>
                            </span>
                          )}
                          {!record.isEnabled && (
                            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded border border-border/60 text-muted-foreground">
                              Paused
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-foreground/85 mt-1 leading-relaxed break-words whitespace-pre-wrap">
                          {record.value}
                        </p>
                      </div>

                      {/* Row Action Controls */}
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={record.isEnabled}
                          aria-label={record.isEnabled ? `Pause memory ${record.key}` : `Enable memory ${record.key}`}
                          data-testid={`memory-toggle-${record.id}`}
                          disabled={isBusy}
                          onClick={() => void handleToggleEnabled(record)}
                          title={record.isEnabled ? 'Active in AI recall' : 'Paused from AI recall'}
                          className={cn(
                            'relative inline-flex h-4 w-7 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none mr-1 disabled:opacity-50',
                            record.isEnabled ? 'bg-foreground' : 'bg-muted'
                          )}
                        >
                          <span
                            className={cn(
                              'pointer-events-none inline-block h-3 w-3 rounded-full bg-background shadow-xs transform transition duration-200 ease-in-out',
                              record.isEnabled ? 'translate-x-3' : 'translate-x-0'
                            )}
                          />
                        </button>

                        <button
                          type="button"
                          data-testid={`memory-edit-btn-${record.id}`}
                          onClick={() => startEditing(record)}
                          disabled={isBusy}
                          aria-label={`Edit memory ${record.key}`}
                          title="Edit memory"
                          className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Pencil size={12} />
                        </button>

                        {isConfirmingDelete ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              data-testid={`memory-delete-confirm-${record.id}`}
                              disabled={isBusy}
                              onClick={() => void handleDeleteMemory(record.id)}
                              className="px-2 py-1 rounded-md bg-destructive text-destructive-foreground text-[10px] font-medium hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              data-testid={`memory-delete-cancel-${record.id}`}
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-1.5 py-1 rounded-md text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            data-testid={`memory-delete-btn-${record.id}`}
                            onClick={() => setConfirmDeleteId(record.id)}
                            disabled={isBusy}
                            aria-label={`Delete memory ${record.key}`}
                            title="Delete memory"
                            className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground pt-1 border-t border-border/30">
                      <span className="truncate">{record.source || 'Saved memory'}</span>
                      {updatedTimeLabel && <span>Updated {updatedTimeLabel}</span>}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
