import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Calendar, Clock, FileText, History, Loader2, Search, Tag, X } from 'lucide-react';
import {
  filterGlobalTasks,
  loadGlobalSearchableTasks,
  parseGlobalSearchQuery,
  type GlobalDateFilter,
  type SearchableTaskRecord,
} from '@/lib/globalTaskSearch';
import { getAvailableTags, type TaskTag } from '@/lib/taskTaggingService';
import { TASK_NOTES_UPDATED_EVENT } from '@/lib/taskNotesService';
import {
  WORKSPACE_DROPDOWN_SPRING_VARIANTS,
  WORKSPACE_REDUCED_MOTION_VARIANTS,
} from '@/lib/panelMotion';
import { cn } from '@/lib/utils';

interface GlobalTaskSearchProps {
  onSelectTask?: (taskId: string) => void;
  onOpenHistory?: () => void;
}

const DATE_FILTER_OPTIONS: Array<{ id: GlobalDateFilter; label: string }> = [
  { id: 'all', label: 'Any Date' },
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'week', label: '7 Days' },
  { id: 'month', label: '30 Days' },
];

const AVAILABLE_TAGS: TaskTag[] = getAvailableTags();

function formatRelativeDate(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Date.now() - date.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function GlobalTaskSearch({ onSelectTask, onOpenHistory }: GlobalTaskSearchProps) {
  const prefersReducedMotion = useReducedMotion();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [dateFilter, setDateFilter] = useState<GlobalDateFilter>('all');
  const [tagFilter, setTagFilter] = useState<TaskTag | 'all'>('all');
  const [tasks, setTasks] = useState<SearchableTaskRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const desktopInputRef = useRef<HTMLInputElement>(null);
  const mobileInputRef = useRef<HTMLInputElement>(null);

  const refreshTasks = useCallback(async () => {
    setIsLoading(true);
    try {
      const loaded = await loadGlobalSearchableTasks();
      setTasks(loaded);
    } catch {
      // Non-fatal fallback
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Load tasks whenever dropdown opens or workspace data changes
  useEffect(() => {
    if (!isOpen) return;
    void refreshTasks();
  }, [isOpen, refreshTasks]);

  useEffect(() => {
    const handleRefresh = () => {
      if (isOpen) {
        void refreshTasks();
      }
    };
    window.addEventListener('manus_library_updated', handleRefresh);
    window.addEventListener(TASK_NOTES_UPDATED_EVENT, handleRefresh);
    return () => {
      window.removeEventListener('manus_library_updated', handleRefresh);
      window.removeEventListener(TASK_NOTES_UPDATED_EVENT, handleRefresh);
    };
  }, [isOpen, refreshTasks]);

  // Global Cmd/Ctrl+K shortcut
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsOpen(true);
        requestAnimationFrame(() => {
          if (window.innerWidth >= 768) {
            desktopInputRef.current?.focus();
          } else {
            mobileInputRef.current?.focus();
          }
        });
      } else if (e.key === 'Escape' && isOpen) {
        setIsOpen(false);
        desktopInputRef.current?.blur();
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [isOpen]);

  // Passive outside pointerdown dismissal
  useEffect(() => {
    if (!isOpen) return;
    const handlePointerOutside = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerOutside, { passive: true });
    return () => document.removeEventListener('pointerdown', handlePointerOutside);
  }, [isOpen]);

  const parsedQuery = useMemo(() => parseGlobalSearchQuery(query), [query]);

  const results = useMemo(() => {
    return filterGlobalTasks(tasks, {
      query,
      dateFilter,
      tagFilter,
    });
  }, [tasks, query, dateFilter, tagFilter]);

  const visibleResults = useMemo(() => results.slice(0, 12), [results]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, dateFilter, tagFilter, isOpen]);

  const hasActiveFilters =
    query.trim().length > 0 || dateFilter !== 'all' || tagFilter !== 'all';

  const handleSelectResult = (taskId: string) => {
    setIsOpen(false);
    if (onSelectTask) {
      onSelectTask(taskId);
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) setIsOpen(true);
      setActiveIndex((prev) =>
        visibleResults.length > 0 ? (prev + 1) % visibleResults.length : 0
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        visibleResults.length > 0
          ? (prev - 1 + visibleResults.length) % visibleResults.length
          : 0
      );
    } else if (e.key === 'Enter' && visibleResults[activeIndex]) {
      e.preventDefault();
      handleSelectResult(visibleResults[activeIndex].task.id);
    } else if (e.key === 'Escape') {
      setIsOpen(false);
      e.currentTarget.blur();
    }
  };

  const handleClearAll = () => {
    setQuery('');
    setDateFilter('all');
    setTagFilter('all');
  };

  const dropdownVariants = prefersReducedMotion
    ? WORKSPACE_REDUCED_MOTION_VARIANTS
    : WORKSPACE_DROPDOWN_SPRING_VARIANTS;

  return (
    <div ref={containerRef} className="relative flex items-center">
      {/* Mobile Search Trigger Button (< md) */}
      <button
        type="button"
        data-testid="topbar-global-search-trigger"
        onClick={() => {
          setIsOpen((prev) => !prev);
          requestAnimationFrame(() => mobileInputRef.current?.focus());
        }}
        className={cn(
          'md:hidden min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center transition-colors cursor-pointer',
          isOpen
            ? 'bg-[#000000] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#000000]'
            : 'text-muted-foreground hover:text-foreground hover:bg-manus-soft dark:hover:bg-accent'
        )}
        aria-label="Search past tasks"
        aria-expanded={isOpen}
        title="Search past tasks (Ctrl/Cmd+K)"
      >
        <Search size={20} />
      </button>

      {/* Desktop / Tablet Compact Search Input (md+) */}
      <div className="hidden md:flex items-center relative w-44 lg:w-56 xl:w-64">
        <Search
          size={14}
          className="absolute left-3 text-[#777777] dark:text-[#999999] pointer-events-none"
        />
        <input
          ref={desktopInputRef}
          type="text"
          data-testid="topbar-global-search-input"
          value={query}
          onFocus={() => setIsOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onKeyDown={handleInputKeyDown}
          placeholder="Search tasks, #tag, date..."
          aria-label="Search past agent tasks by keyword, date, or tag"
          aria-expanded={isOpen}
          className="w-full h-9 pl-8 pr-12 rounded-xl bg-[#FFFFFF] dark:bg-[#141414] border border-[#E0E0E0] dark:border-[#2E2E2E] hover:border-[#777777] focus:border-[#000000] dark:focus:border-[#FFFFFF] text-xs text-[#000000] dark:text-[#FFFFFF] placeholder:text-[#888888] focus:outline-none transition-colors"
        />
        {hasActiveFilters ? (
          <button
            type="button"
            onClick={handleClearAll}
            className="absolute right-2 p-1 rounded-md text-[#777777] hover:text-[#000000] dark:hover:text-[#FFFFFF] cursor-pointer"
            aria-label="Clear search filters"
            title="Clear search"
          >
            <X size={14} />
          </button>
        ) : (
          <kbd className="absolute right-2.5 text-[10px] font-mono text-[#888888] pointer-events-none select-none">
            ⌘K
          </kbd>
        )}
      </div>

      {/* Dropdown Search Popover */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            data-testid="topbar-global-search-dropdown"
            variants={dropdownVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            className={cn(
              'fixed md:absolute left-3 right-3 md:left-0 md:right-auto top-[4.25rem] md:top-11 md:w-[440px] lg:w-[480px] z-50',
              'rounded-2xl border border-[#E0E0E0] dark:border-[#2A2A2A] bg-[#FFFFFF]/98 dark:bg-[#121212]/98 backdrop-blur-xl shadow-2xl overflow-hidden origin-top-left will-change-transform'
            )}
          >
            {/* Mobile Input inside dropdown */}
            <div className="md:hidden p-3 border-b border-[#E0E0E0] dark:border-[#262626]">
              <div className="relative flex items-center">
                <Search size={16} className="absolute left-3 text-[#777777] pointer-events-none" />
                <input
                  ref={mobileInputRef}
                  type="text"
                  data-testid="topbar-global-search-mobile-input"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={handleInputKeyDown}
                  placeholder="Search keyword, #tag, or date:today..."
                  aria-label="Search past agent tasks"
                  className="w-full h-10 pl-9 pr-9 rounded-xl bg-[#FAFAFA] dark:bg-[#1A1A1A] border border-[#E0E0E0] dark:border-[#2E2E2E] focus:border-[#000000] dark:focus:border-[#FFFFFF] text-sm text-[#000000] dark:text-[#FFFFFF] placeholder:text-[#888888] focus:outline-none"
                />
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleClearAll}
                    className="absolute right-2.5 p-1 text-[#777777] hover:text-[#000000] dark:hover:text-[#FFFFFF]"
                    aria-label="Clear search"
                  >
                    <X size={16} />
                  </button>
                )}
              </div>
            </div>

            {/* Filter Controls: Date & Tags */}
            <div className="px-3 py-2.5 space-y-2 border-b border-[#E0E0E0] dark:border-[#262626] bg-[#FAFAFA] dark:bg-[#0E0E0E]">
              {/* Date Filters */}
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-[#777777] shrink-0 mr-1">
                  <Calendar size={12} />
                  Date
                </span>
                {DATE_FILTER_OPTIONS.map((opt) => {
                  const isActive =
                    (parsedQuery.datePreset ? parsedQuery.datePreset === opt.id : dateFilter === opt.id) &&
                    !parsedQuery.exactDate;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`global-search-date-${opt.id}`}
                      onClick={() => setDateFilter(opt.id)}
                      className={cn(
                        'px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer border',
                        isActive
                          ? 'bg-[#000000] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#000000] border-[#000000] dark:border-[#FFFFFF]'
                          : 'bg-[#FFFFFF] dark:bg-[#161616] text-[#555555] dark:text-[#BBBBBB] border-[#E0E0E0] dark:border-[#2A2A2A] hover:border-[#000000] dark:hover:border-[#FFFFFF]'
                      )}
                    >
                      {opt.label}
                    </button>
                  );
                })}
                {parsedQuery.exactDate && (
                  <span className="px-2 py-1 rounded-md text-[11px] font-mono bg-[#000000] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#000000] shrink-0">
                    {parsedQuery.exactDate}
                  </span>
                )}
              </div>

              {/* Tag Filters */}
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-[#777777] shrink-0 mr-1">
                  <Tag size={12} />
                  Tag
                </span>
                <button
                  type="button"
                  data-testid="global-search-tag-all"
                  onClick={() => setTagFilter('all')}
                  className={cn(
                    'px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer border',
                    !parsedQuery.tag && tagFilter === 'all'
                      ? 'bg-[#000000] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#000000] border-[#000000] dark:border-[#FFFFFF]'
                      : 'bg-[#FFFFFF] dark:bg-[#161616] text-[#555555] dark:text-[#BBBBBB] border-[#E0E0E0] dark:border-[#2A2A2A] hover:border-[#000000] dark:hover:border-[#FFFFFF]'
                  )}
                >
                  All
                </button>
                {AVAILABLE_TAGS.map((tag) => {
                  const isActive = parsedQuery.tag ? parsedQuery.tag === tag : tagFilter === tag;
                  return (
                    <button
                      key={tag}
                      type="button"
                      data-testid={`global-search-tag-${tag.toLowerCase()}`}
                      onClick={() => setTagFilter((prev) => (prev === tag ? 'all' : tag))}
                      className={cn(
                        'px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer border',
                        isActive
                          ? 'bg-[#000000] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#000000] border-[#000000] dark:border-[#FFFFFF]'
                          : 'bg-[#FFFFFF] dark:bg-[#161616] text-[#555555] dark:text-[#BBBBBB] border-[#E0E0E0] dark:border-[#2A2A2A] hover:border-[#000000] dark:hover:border-[#FFFFFF]'
                      )}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Results List */}
            <div className="max-h-[340px] overflow-y-auto divide-y divide-[#EFEFEF] dark:divide-[#1E1E1E]">
              {isLoading && tasks.length === 0 ? (
                <div className="py-4 px-4 space-y-2" aria-busy="true" aria-label="Loading past tasks">
                  {[0, 1, 2].map((idx) => (
                    <div key={idx} className="rounded-lg border border-border/50 bg-muted/20 animate-pulse p-2.5 space-y-1.5">
                      <div className="h-2.5 w-2/5 rounded bg-muted" />
                      <div className="h-2 w-4/5 rounded bg-muted/80" />
                    </div>
                  ))}
                </div>
              ) : visibleResults.length === 0 ? (
                <div className="py-10 px-4 text-center space-y-1.5">
                  <Search size={20} className="mx-auto mb-1 text-muted-foreground/40" />
                  <p className="text-xs font-semibold text-[#000000] dark:text-[#FFFFFF]">
                    {hasActiveFilters ? 'No matching past tasks' : 'No saved tasks yet'}
                  </p>
                  <p className="text-[11px] text-[#777777]">
                    {hasActiveFilters
                      ? 'Try another keyword, date range, or #tag filter.'
                      : 'Completed tasks and conversations will appear here for instant lookup.'}
                  </p>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={handleClearAll}
                      className="mt-2 inline-flex items-center px-3 py-1 rounded-lg bg-[#000000] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#000000] text-[11px] font-semibold cursor-pointer"
                    >
                      Reset filters
                    </button>
                  )}
                </div>
              ) : (
                visibleResults.map((item, idx) => {
                  const isHighlighted = idx === activeIndex;
                  const primaryTag = item.task.tags[0] || 'General';
                  const hasNoteMatch = item.matchedFields.includes('note');
                  const hasNote = Boolean(item.task.noteContent?.trim());

                  return (
                    <button
                      key={item.task.id}
                      type="button"
                      data-testid="topbar-global-search-result"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handleSelectResult(item.task.id)}
                      className={cn(
                        'w-full text-left px-3.5 py-2.5 transition-colors cursor-pointer flex flex-col gap-1',
                        isHighlighted
                          ? 'bg-[#F2F2F2] dark:bg-[#1C1C1C]'
                          : 'hover:bg-[#FAFAFA] dark:hover:bg-[#171717]'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#000000] dark:text-[#FFFFFF] truncate">
                          {item.task.title}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[10px] font-mono text-[#777777] shrink-0 tabular-nums">
                          <Clock size={12} />
                          {formatRelativeDate(item.task.created_at)}
                        </span>
                      </div>

                      {item.snippet && (
                        <p className="text-[11px] text-[#666666] dark:text-[#999999] line-clamp-1">
                          {hasNoteMatch && (
                            <span className="font-semibold text-[#000000] dark:text-[#FFFFFF] mr-1">
                              Note:
                            </span>
                          )}
                          {item.snippet}
                        </p>
                      )}

                      <div className="flex items-center gap-2 text-[10px] text-[#777777] dark:text-[#888888]">
                        <span className="font-medium text-[#333333] dark:text-[#CCCCCC]">
                          {primaryTag}
                        </span>
                        {item.task.tags.slice(1, 3).map((extraTag) => (
                          <span key={extraTag}>· {extraTag}</span>
                        ))}
                        {hasNote && (
                          <span className="inline-flex items-center gap-0.5 text-[#000000] dark:text-[#FFFFFF] font-medium ml-auto">
                            <FileText size={12} />
                            Notes
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between px-3.5 py-2 border-t border-[#E0E0E0] dark:border-[#262626] bg-[#FAFAFA] dark:bg-[#0E0E0E] text-[11px] text-[#777777]">
              <span className="tabular-nums">
                {results.length} {results.length === 1 ? 'task' : 'tasks'}
                {tasks.length > 0 && hasActiveFilters ? ` of ${tasks.length}` : ''}
              </span>
              <div className="flex items-center gap-3">
                <span className="hidden sm:inline text-[10px] font-mono">
                  Tip: #coding · date:today
                </span>
                {onOpenHistory && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsOpen(false);
                      onOpenHistory();
                    }}
                    className="inline-flex items-center gap-1 font-semibold text-[#000000] dark:text-[#FFFFFF] hover:underline cursor-pointer"
                  >
                    <History size={12} />
                    <span>Open History</span>
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
