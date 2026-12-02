import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  ChevronRight,
  FileText,
  FolderSync,
  LogOut,
  MoreVertical,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import { STUDY_QUICK_ACTIONS, type StudySelectedSource } from '@/lib/toolRegistry';

interface StudyModeHeaderProps {
  selectedSource: StudySelectedSource | null;
  loadingSource?: boolean;
  onOpenSourcePicker: () => void;
  onQuickUploadClick: () => void;
  onRefreshConnectors: () => void;
  onClearSource: () => void;
  onExitStudyMode: () => void;
  onOpenSettingsConnectors?: () => void;
  onSelectQuickAction?: (prompt: string) => void;
  disableQuickActions?: boolean;
}

export function StudyModeHeader({
  selectedSource,
  loadingSource = false,
  onOpenSourcePicker,
  onQuickUploadClick,
  onRefreshConnectors,
  onClearSource,
  onExitStudyMode,
  onOpenSettingsConnectors,
  onSelectQuickAction,
  disableQuickActions = false,
}: StudyModeHeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown, { passive: true });
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const isPdf = selectedSource?.mimeType === 'application/pdf' || selectedSource?.name.toLowerCase().endsWith('.pdf');
  const isImageSource = Boolean(selectedSource?.mimeType?.startsWith('image/'));

  return (
    <div
      data-testid="study-mode-header"
      className="shrink-0 border-b border-zinc-200/80 bg-white/95 px-3 py-2.5 backdrop-blur-md dark:border-white/10 dark:bg-[#111214]/95 sm:px-4"
    >
      {/* Top Study Mode Header Row matching Screenshot 1 */}
      <div className="mx-auto flex max-w-3xl items-center justify-between gap-2">
        <button
          type="button"
          onClick={onOpenSourcePicker}
          title="Select or switch Study source"
          aria-label="Open Study source menu"
          className="flex h-10 w-10 items-center justify-center rounded-full border border-zinc-200 bg-zinc-100 text-zinc-800 transition-colors hover:bg-zinc-200 dark:border-white/10 dark:bg-[#232428] dark:text-white dark:hover:bg-[#2E3036]"
        >
          <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" aria-hidden="true">
            <path d="M5 9H19" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
            <path d="M5 15H13.5" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
          </svg>
        </button>

        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-indigo-500 dark:text-sky-400" />
          <span className="text-[16px] font-semibold tracking-[-0.015em] text-zinc-900 dark:text-white">
            Study Mode
          </span>
        </div>

        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            title="Study Mode options"
            aria-label="Study Mode options"
            aria-expanded={menuOpen}
            className="flex h-10 w-10 items-center justify-center rounded-full border border-zinc-200 bg-zinc-100 text-zinc-800 transition-colors hover:bg-zinc-200 dark:border-white/10 dark:bg-[#232428] dark:text-white dark:hover:bg-[#2E3036]"
          >
            <MoreVertical className="h-[18px] w-[18px]" />
          </button>

          {menuOpen && (
            <div
              role="menu"
              className="absolute right-0 top-[calc(100%+8px)] z-[90] w-56 overflow-hidden rounded-2xl border border-zinc-200 bg-white p-1.5 shadow-xl dark:border-white/10 dark:bg-[#202124]"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenSourcePicker();
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13.5px] font-medium text-zinc-800 hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-white/10"
              ><span>
                <FolderSync className="h-4 w-4 text-sky-500" />
                Switch study source
              </span></button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onQuickUploadClick();
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13.5px] font-medium text-zinc-800 hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-white/10"
              >
                <Upload className="h-4 w-4 text-emerald-500" />
                <span>Upload PDF / DOCX / TXT / Image</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onRefreshConnectors();
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13.5px] font-medium text-zinc-800 hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-white/10"
              >
                <RefreshCw className="h-4 w-4 text-indigo-500" />
                <span>Refresh connectors</span>
              </button>
              {selectedSource && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onClearSource();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13.5px] font-medium text-zinc-800 hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-white/10"
                ><span>
                  <Trash2 className="h-4 w-4 text-amber-500" />
                  Clear selected source
                </span></button>
              )}
              <div className="my-1 border-t border-zinc-200 dark:border-white/10" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onExitStudyMode();
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13.5px] font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
              >
                <LogOut className="h-4 w-4" />
                <span>Exit Study Mode</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Selected Source Card Pill matching Screenshot 1 */}
      <div className="mx-auto mt-2.5 flex max-w-3xl flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11.5px] font-medium text-zinc-500 dark:text-zinc-400">
            {selectedSource
              ? `Source-isolated to ${selectedSource.connectorName}${selectedSource.pageCount ? ` • ${selectedSource.pageCount} page${selectedSource.pageCount > 1 ? 's' : ''}` : ''}`
              : 'Select a PDF or connected document to study'}
          </span>

          <button
            type="button"
            onClick={onOpenSourcePicker}
            disabled={loadingSource}
            data-testid="study-selected-source-pill"
            className="inline-flex max-w-full items-center gap-2.5 rounded-full border border-zinc-200 bg-zinc-100 px-3.5 py-2 text-[13.5px] font-semibold text-zinc-900 shadow-sm transition-all hover:bg-zinc-200/80 active:scale-[0.985] dark:border-white/10 dark:bg-[#232428] dark:text-white dark:hover:bg-[#2C2D33]"
          >
            {isPdf ? (
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-rose-500/15 text-[9.5px] font-extrabold tracking-tight text-rose-500">
                PDF
              </span>
            ) : isImageSource ? (
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-emerald-500/15 text-[9.5px] font-extrabold tracking-tight text-emerald-500">
                IMG
              </span>
            ) : (
              <FileText className="h-4 w-4 shrink-0 text-sky-500" />
            )}
            <span className="max-w-[220px] truncate sm:max-w-[320px]">
              {loadingSource
                ? 'Reading document...'
                : selectedSource
                  ? selectedSource.name
                  : 'Choose Study Source'}
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400" />
          </button>
        </div>

        {/* Unreadable / Expired Authorization Warning */}
        {selectedSource && !selectedSource.readable && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-300/60 bg-amber-50 px-3.5 py-2.5 text-[12.5px] text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />
              <span>
                {selectedSource.errorMessage ||
                  `Could not read "${selectedSource.name}". Study Mode will not substitute unrelated knowledge.`}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {selectedSource.requiresReconnect && onOpenSettingsConnectors && (
                <button
                  type="button"
                  onClick={onOpenSettingsConnectors}
                  className="rounded-lg bg-amber-500 px-2.5 py-1 text-[12px] font-semibold text-white hover:bg-amber-600"
                >
                  Reconnect
                </button>
              )}
              <button
                type="button"
                onClick={onOpenSourcePicker}
                className="rounded-lg border border-amber-400/50 px-2.5 py-1 text-[12px] font-medium hover:bg-amber-500/15"
              >
                Switch source
              </button>
            </div>
          </div>
        )}

        {/* Study Quick Action Chips */}
        {selectedSource?.readable && onSelectQuickAction && (
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5 pt-0.5">
            {STUDY_QUICK_ACTIONS.map((action) => (
              <button
                key={action.id}
                type="button"
                disabled={disableQuickActions}
                onClick={() => onSelectQuickAction(action.prompt)}
                className="shrink-0 rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-[12px] font-medium text-zinc-700 transition-colors hover:border-indigo-400/50 hover:bg-indigo-50/70 hover:text-indigo-700 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.05] dark:text-zinc-200 dark:hover:border-sky-400/40 dark:hover:bg-sky-500/15 dark:hover:text-sky-200"
              >
                {action.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
