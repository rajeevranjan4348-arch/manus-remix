import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  Bold,
  Check,
  Code,
  Copy,
  Eye,
  FileText,
  Heading2,
  Italic,
  List,
  ListChecks,
  Loader2,
  Pencil,
  Save,
  Columns2,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { MarkdownRenderer } from '@/components/agent/MarkdownRenderer';
import {
  deleteTaskNote,
  getLocalTaskNote,
  loadTaskNote,
  MAX_TASK_NOTE_LENGTH,
  saveTaskNote,
  subscribeToTaskNote,
  TASK_NOTES_UPDATED_EVENT,
  type TaskNoteRecord,
} from '@/lib/taskNotesService';
import { cn } from '@/lib/utils';
import { ConfirmDeleteModal } from '@/components/ui/ConfirmDeleteModal';

type NotesViewMode = 'write' | 'preview' | 'split';
type SaveStatus = 'idle' | 'unsaved' | 'saving' | 'saved' | 'error';

interface TaskNotesPanelProps {
  taskId: string;
  taskTitle?: string;
  isOpen: boolean;
  onClose: () => void;
  onNotePresenceChange?: (hasNote: boolean) => void;
}

function formatSavedTime(isoString: string | null): string {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function TaskNotesPanel({
  taskId,
  taskTitle,
  isOpen,
  onClose,
  onNotePresenceChange,
}: TaskNotesPanelProps) {
  const prefersReducedMotion = useReducedMotion();
  const [content, setContent] = useState('');
  const [viewMode, setViewMode] = useState<NotesViewMode>('write');
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [isInitialLoading, setIsInitialLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const autoSaveTimerRef = useRef<number | null>(null);
  const lastSavedContentRef = useRef<string>('');
  const contentRef = useRef<string>('');
  const activeTaskIdRef = useRef<string>(taskId);

  useEffect(() => {
    activeTaskIdRef.current = taskId;
  }, [taskId]);

  useEffect(() => {
    contentRef.current = content;
  }, [content]);

  // Load note when taskId changes
  useEffect(() => {
    if (!taskId) return;
    let cancelled = false;

    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }

    const local = getLocalTaskNote(taskId);
    const initialContent = local?.content || '';
    contentRef.current = initialContent;
    setContent(initialContent);
    lastSavedContentRef.current = initialContent;
    setLastSavedAt(local?.updatedAt || null);
    setSaveStatus(initialContent ? 'saved' : 'idle');
    setConfirmClear(false);
    onNotePresenceChange?.(initialContent.trim().length > 0);

    setIsInitialLoading(true);
    void loadTaskNote(taskId)
      .then((loaded) => {
        if (cancelled) return;
        const nextContent = loaded?.content || '';
        contentRef.current = nextContent;
        setContent(nextContent);
        lastSavedContentRef.current = nextContent;
        setLastSavedAt(loaded?.updatedAt || null);
        setSaveStatus(nextContent ? 'saved' : 'idle');
        onNotePresenceChange?.(nextContent.trim().length > 0);
      })
      .finally(() => {
        if (!cancelled) setIsInitialLoading(false);
      });

    const unsubscribe = subscribeToTaskNote(taskId, (remote) => {
      if (cancelled || !remote) return;
      // Only update editor if there are no local unsaved changes
      if (lastSavedContentRef.current === remote.content) return;
      if (contentRef.current !== lastSavedContentRef.current) return;
      lastSavedContentRef.current = remote.content;
      contentRef.current = remote.content;
      setContent(remote.content);
      setLastSavedAt(remote.updatedAt);
      setSaveStatus(remote.content ? 'saved' : 'idle');
      onNotePresenceChange?.(remote.content.trim().length > 0);
    });

    const handleLocalNoteEvent = (event: Event) => {
      if (cancelled) return;
      const detail = (event as CustomEvent<{ taskId?: string; note?: TaskNoteRecord | null }>)?.detail;
      if (!detail || detail.taskId !== taskId) return;
      const updated = detail.note;
      const nextContent = updated?.content || '';
      if (nextContent === lastSavedContentRef.current) return;
      lastSavedContentRef.current = nextContent;
      contentRef.current = nextContent;
      setContent(nextContent);
      setLastSavedAt(updated?.updatedAt || null);
      setSaveStatus(nextContent ? 'saved' : 'idle');
      onNotePresenceChange?.(nextContent.trim().length > 0);
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.scrollTop = textareaRef.current.scrollHeight;
        }
      });
    };

    window.addEventListener(TASK_NOTES_UPDATED_EVENT, handleLocalNoteEvent);

    return () => {
      cancelled = true;
      unsubscribe();
      window.removeEventListener(TASK_NOTES_UPDATED_EVENT, handleLocalNoteEvent);
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
        if (contentRef.current !== lastSavedContentRef.current) {
          void saveTaskNote(taskId, contentRef.current).catch(() => {});
        }
      }
    };
  }, [taskId]);

  const persistNow = useCallback(
    async (textToSave: string, showToast = false) => {
      const targetId = activeTaskIdRef.current;
      if (!targetId) return;

      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }

      setSaveStatus('saving');
      try {
        const saved = await saveTaskNote(targetId, textToSave);
        if (activeTaskIdRef.current !== targetId) return;
        lastSavedContentRef.current = saved.content;
        setLastSavedAt(saved.updatedAt);
        setSaveStatus('saved');
        onNotePresenceChange?.(saved.content.trim().length > 0);
        if (showToast) {
          toast.success('Task notes saved');
        }
      } catch {
        if (activeTaskIdRef.current !== targetId) return;
        setSaveStatus('error');
        toast.error('Could not save task notes');
      }
    },
    [onNotePresenceChange]
  );

  const handleContentChange = (nextValue: string) => {
    const clamped =
      nextValue.length > MAX_TASK_NOTE_LENGTH
        ? nextValue.slice(0, MAX_TASK_NOTE_LENGTH)
        : nextValue;
    contentRef.current = clamped;
    setContent(clamped);
    setConfirmClear(false);

    if (clamped === lastSavedContentRef.current) {
      setSaveStatus(clamped ? 'saved' : 'idle');
      return;
    }

    setSaveStatus('unsaved');
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = window.setTimeout(() => {
      void persistNow(clamped, false);
    }, 900);
  };

  // Cmd/Ctrl+S shortcut inside panel
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void persistNow(content, true);
      } else if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, content, persistNow, onClose]);

  const applyMarkdownFormat = (prefix: string, suffix = '', placeholder = '') => {
    const textarea = textareaRef.current;
    if (!textarea) {
      const appended = `${content}${content && !content.endsWith('\n') ? '\n' : ''}${prefix}${placeholder}${suffix}`;
      handleContentChange(appended);
      return;
    }

    const start = textarea.selectionStart ?? content.length;
    const end = textarea.selectionEnd ?? content.length;
    const selected = content.slice(start, end) || placeholder;
    const next = `${content.slice(0, start)}${prefix}${selected}${suffix}${content.slice(end)}`;
    handleContentChange(next);

    requestAnimationFrame(() => {
      textarea.focus();
      const cursorStart = start + prefix.length;
      const cursorEnd = cursorStart + selected.length;
      textarea.setSelectionRange(cursorStart, cursorEnd);
    });
  };

  const handleCopy = async () => {
    if (!content.trim()) return;
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      toast.success('Markdown notes copied');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('Failed to copy notes');
    }
  };

  const handleClear = () => {
    setConfirmClear(true);
  };

  const confirmClearNotes = async () => {
    setConfirmClear(false);
    setContent('');
    lastSavedContentRef.current = '';
    setLastSavedAt(null);
    setSaveStatus('idle');
    onNotePresenceChange?.(false);
    await deleteTaskNote(taskId);
    toast.success('Task notes cleared');
  };

  const wordCount = content.trim() ? content.trim().split(/\s+/).length : 0;
  const charCount = content.length;

  const statusLabel =
    saveStatus === 'saving'
      ? 'Saving...'
      : saveStatus === 'unsaved'
        ? 'Unsaved'
        : saveStatus === 'error'
          ? 'Sync error'
          : saveStatus === 'saved' && lastSavedAt
            ? `Saved ${formatSavedTime(lastSavedAt)}`
            : 'Markdown';

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Mobile backdrop */}
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/35 backdrop-blur-[2px] z-40 lg:hidden"
            aria-hidden="true"
          />

          <motion.aside
            data-testid="task-notes-panel"
            aria-label="Task Markdown Notes"
            initial={prefersReducedMotion ? false : { opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, x: 24 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className={cn(
              'fixed inset-y-0 right-0 z-50 w-full max-w-md lg:static lg:z-20 lg:w-[380px] xl:w-[430px] shrink-0',
              'flex flex-col bg-[#FFFFFF] dark:bg-[#0B0B0B] border-l border-[#E0E0E0] dark:border-[#262626] shadow-2xl lg:shadow-none'
            )}
            style={{
              paddingBottom: 'env(safe-area-inset-bottom, 0px)',
            }}
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[#E0E0E0] dark:border-[#262626] shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-[#F2F2F2] dark:bg-[#171717] border border-[#E0E0E0] dark:border-[#262626] flex items-center justify-center text-[#000000] dark:text-[#FFFFFF] shrink-0">
                  <FileText size={16} />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-[#000000] dark:text-[#FFFFFF] leading-tight">
                    Task Notes
                  </h2>
                  <p
                    data-testid="task-notes-status"
                    className="text-[11px] text-[#777777] dark:text-[#999999] truncate tabular-nums"
                  >
                    {isInitialLoading ? 'Loading notes...' : statusLabel}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  data-testid="task-notes-save-btn"
                  onClick={() => void persistNow(content, true)}
                  disabled={saveStatus === 'saving'}
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg bg-[#000000] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#000000] text-xs font-semibold hover:opacity-90 active:scale-[0.98] transition-[transform,opacity] cursor-pointer disabled:opacity-50"
                  title="Save notes (Ctrl/Cmd+S)"
                >
                  {saveStatus === 'saving' ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Save size={14} />
                  )}
                  <span>Save</span>
                </button>

                <button
                  type="button"
                  data-testid="task-notes-close-btn"
                  onClick={onClose}
                  className="w-9 h-9 rounded-lg flex items-center justify-center text-[#777777] hover:text-[#000000] dark:hover:text-[#FFFFFF] hover:bg-[#F2F2F2] dark:hover:bg-[#1A1A1A] transition-colors cursor-pointer"
                  aria-label="Close task notes"
                  title="Close notes (Esc)"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* Task Context Subtitle */}
            {taskTitle && (
              <div className="px-4 py-2 bg-[#FAFAFA] dark:bg-[#111111] border-b border-[#E0E0E0] dark:border-[#262626] shrink-0">
                <p className="text-[11px] text-[#777777] dark:text-[#999999] truncate">
                  <span className="font-semibold text-[#000000] dark:text-[#FFFFFF]">Task:</span>{' '}
                  {taskTitle}
                </p>
              </div>
            )}

            {/* Mode Switcher & Formatting Toolbar */}
            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[#E0E0E0] dark:border-[#262626] bg-[#FFFFFF] dark:bg-[#0B0B0B] shrink-0">
              {/* Segmented Mode Control */}
              <div
                role="tablist"
                aria-label="Notes editor mode"
                className="inline-flex items-center p-0.5 rounded-lg bg-[#F2F2F2] dark:bg-[#171717] border border-[#E0E0E0] dark:border-[#262626]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'write'}
                  data-testid="task-notes-mode-write"
                  onClick={() => setViewMode('write')}
                  className={cn(
                    'inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer',
                    viewMode === 'write'
                      ? 'bg-[#000000] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#000000]'
                      : 'text-[#666666] dark:text-[#AAAAAA] hover:text-[#000000] dark:hover:text-[#FFFFFF]'
                  )}
                >
                  <Pencil size={12} />
                  <span>Write</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'preview'}
                  data-testid="task-notes-mode-preview"
                  onClick={() => setViewMode('preview')}
                  className={cn(
                    'inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer',
                    viewMode === 'preview'
                      ? 'bg-[#000000] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#000000]'
                      : 'text-[#666666] dark:text-[#AAAAAA] hover:text-[#000000] dark:hover:text-[#FFFFFF]'
                  )}
                >
                  <Eye size={12} />
                  <span>Preview</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'split'}
                  data-testid="task-notes-mode-split"
                  onClick={() => setViewMode('split')}
                  className={cn(
                    'hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer',
                    viewMode === 'split'
                      ? 'bg-[#000000] dark:bg-[#FFFFFF] text-[#FFFFFF] dark:text-[#000000]'
                      : 'text-[#666666] dark:text-[#AAAAAA] hover:text-[#000000] dark:hover:text-[#FFFFFF]'
                  )}
                >
                  <Columns2 size={12} />
                  <span>Split</span>
                </button>
              </div>

              {/* Copy / Clear Actions */}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  disabled={!content.trim()}
                  className="p-1.5 rounded-lg text-[#777777] hover:text-[#000000] dark:hover:text-[#FFFFFF] hover:bg-[#F2F2F2] dark:hover:bg-[#1A1A1A] transition-colors cursor-pointer disabled:opacity-35"
                  title="Copy markdown"
                  aria-label="Copy markdown notes"
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                </button>
                <button
                  type="button"
                  data-testid="task-notes-clear-btn"
                  onClick={handleClear}
                  disabled={!content.trim()}
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:opacity-35 text-[#777777] hover:text-[#000000] dark:hover:text-[#FFFFFF] hover:bg-[#F2F2F2] dark:hover:bg-[#1A1A1A]"
                  title="Clear notes"
                  aria-label="Clear notes"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>

            {/* Markdown Quick-Insert Bar (shown when Write or Split is active) */}
            {viewMode !== 'preview' && (
              <div className="flex items-center gap-1 px-3 py-1.5 border-b border-[#E0E0E0] dark:border-[#262626] bg-[#FAFAFA] dark:bg-[#111111] overflow-x-auto no-scrollbar shrink-0">
                <button
                  type="button"
                  onClick={() => applyMarkdownFormat('## ', '', 'Heading')}
                  className="p-1.5 rounded-md text-[#555555] dark:text-[#BBBBBB] hover:text-[#000000] dark:hover:text-[#FFFFFF] hover:bg-[#EAEAEA] dark:hover:bg-[#1F1F1F] transition-colors cursor-pointer"
                  title="Heading"
                  aria-label="Insert heading"
                >
                  <Heading2 size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => applyMarkdownFormat('**', '**', 'bold')}
                  className="p-1.5 rounded-md text-[#555555] dark:text-[#BBBBBB] hover:text-[#000000] dark:hover:text-[#FFFFFF] hover:bg-[#EAEAEA] dark:hover:bg-[#1F1F1F] transition-colors cursor-pointer"
                  title="Bold"
                  aria-label="Insert bold text"
                >
                  <Bold size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => applyMarkdownFormat('*', '*', 'italic')}
                  className="p-1.5 rounded-md text-[#555555] dark:text-[#BBBBBB] hover:text-[#000000] dark:hover:text-[#FFFFFF] hover:bg-[#EAEAEA] dark:hover:bg-[#1F1F1F] transition-colors cursor-pointer"
                  title="Italic"
                  aria-label="Insert italic text"
                >
                  <Italic size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => applyMarkdownFormat('`', '`', 'code')}
                  className="p-1.5 rounded-md text-[#555555] dark:text-[#BBBBBB] hover:text-[#000000] dark:hover:text-[#FFFFFF] hover:bg-[#EAEAEA] dark:hover:bg-[#1F1F1F] transition-colors cursor-pointer"
                  title="Inline code"
                  aria-label="Insert inline code"
                >
                  <Code size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => applyMarkdownFormat('- ', '', 'List item')}
                  className="p-1.5 rounded-md text-[#555555] dark:text-[#BBBBBB] hover:text-[#000000] dark:hover:text-[#FFFFFF] hover:bg-[#EAEAEA] dark:hover:bg-[#1F1F1F] transition-colors cursor-pointer"
                  title="Bullet list"
                  aria-label="Insert bullet list"
                >
                  <List size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => applyMarkdownFormat('- [ ] ', '', 'Action item')}
                  className="p-1.5 rounded-md text-[#555555] dark:text-[#BBBBBB] hover:text-[#000000] dark:hover:text-[#FFFFFF] hover:bg-[#EAEAEA] dark:hover:bg-[#1F1F1F] transition-colors cursor-pointer"
                  title="Checklist"
                  aria-label="Insert checklist item"
                >
                  <ListChecks size={14} />
                </button>
              </div>
            )}

            {/* Editor / Preview Workspace */}
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              {(viewMode === 'write' || viewMode === 'split') && (
                <div
                  className={cn(
                    'flex-1 min-h-0 flex flex-col',
                    viewMode === 'split' && 'border-b border-[#E0E0E0] dark:border-[#262626]'
                  )}
                >
                  <textarea
                    ref={textareaRef}
                    data-testid="task-notes-textarea"
                    value={content}
                    onChange={(e) => handleContentChange(e.target.value)}
                    placeholder="Write persistent markdown notes for this task...&#10;&#10;## Key Takeaways&#10;- Decision or finding&#10;- [ ] Next action item"
                    maxLength={MAX_TASK_NOTE_LENGTH}
                    spellCheck
                    className="w-full h-full flex-1 resize-none bg-transparent p-4 text-sm font-mono leading-relaxed text-[#000000] dark:text-[#FFFFFF] placeholder:text-[#999999] dark:placeholder:text-[#666666] focus:outline-none overflow-y-auto"
                  />
                </div>
              )}

              {(viewMode === 'preview' || viewMode === 'split') && (
                <div
                  data-testid="task-notes-preview"
                  className="flex-1 min-h-0 overflow-y-auto p-4 bg-[#FAFAFA]/60 dark:bg-[#101010]"
                >
                  {content.trim() ? (
                    <MarkdownRenderer content={content} />
                  ) : (
                    <div className="h-full flex flex-col items-center justify-center text-center py-10 px-4">
                      <FileText size={20} className="text-[#999999] mb-2" />
                      <p className="text-xs font-medium text-[#555555] dark:text-[#AAAAAA]">
                        Nothing to preview yet
                      </p>
                      <p className="text-[11px] text-[#888888] mt-1">
                        Switch to Write mode to jot down markdown notes, code snippets, or checklists.
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between px-4 py-2 border-t border-[#E0E0E0] dark:border-[#262626] bg-[#FAFAFA] dark:bg-[#111111] text-[11px] text-[#777777] dark:text-[#999999] shrink-0 tabular-nums">
              <span>
                {wordCount} {wordCount === 1 ? 'word' : 'words'}
              </span>
              <span>
                {charCount.toLocaleString()} / {MAX_TASK_NOTE_LENGTH.toLocaleString()} chars
              </span>
            </div>
          </motion.aside>
          <ConfirmDeleteModal
            isOpen={confirmClear}
            title="Clear task notes?"
            itemName={taskTitle || 'Task notes'}
            confirmLabel="Clear notes"
            onCancel={() => setConfirmClear(false)}
            onConfirm={confirmClearNotes}
            testId="task-notes-delete-modal"
          />
        </>
      )}
    </AnimatePresence>
  );
}
