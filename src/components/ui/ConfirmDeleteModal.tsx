import React, { useEffect } from 'react';
import { Loader2, Trash2 } from 'lucide-react';

export interface ConfirmDeleteModalProps {
  isOpen: boolean;
  title?: string;
  itemName?: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  isDeleting?: boolean;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
  testId?: string;
}

/**
 * Reusable accessible modal confirmation dialog shown before deleting any user item.
 * Matches Deku AI's native dialog palette and spring motion without altering existing layouts.
 */
export function ConfirmDeleteModal({
  isOpen,
  title = 'Delete item?',
  itemName,
  description,
  confirmLabel = 'Delete',
  cancelLabel = 'Cancel',
  isDeleting = false,
  onCancel,
  onConfirm,
  testId = 'confirm-delete-modal',
}: ConfirmDeleteModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isDeleting) {
        event.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isDeleting, onCancel]);

  if (!isOpen) return null;

  const resolvedDescription =
    description ||
    (itemName
      ? `Are you sure you want to delete "${itemName}"? This action cannot be undone.`
      : 'Are you sure you want to delete this item? This action cannot be undone.');

  return (
    <div
      data-testid={testId}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={`${testId}-title`}
      aria-describedby={`${testId}-desc`}
      onClick={(e) => {
        e.stopPropagation();
        if (!isDeleting) onCancel();
      }}
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/55 backdrop-blur-xs p-4 animate-in fade-in duration-150"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl border border-[#E5E5E5] dark:border-[#262626] bg-[#FFFFFF] dark:bg-[#141414] p-5 shadow-2xl text-[#111111] dark:text-[#F5F5F5] animate-in zoom-in-95 duration-150"
      >
        <div className="flex flex-col items-center text-center">
          <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-red-500/10 text-red-600 dark:text-red-400">
            <Trash2 size={20} aria-hidden="true" />
          </div>
          <h3
            id={`${testId}-title`}
            className="text-base font-semibold tracking-tight text-[#111111] dark:text-[#FFFFFF]"
          >
            {title}
          </h3>
          <p
            id={`${testId}-desc`}
            className="mt-1.5 text-xs leading-relaxed text-[#666666] dark:text-[#A3A3A3] break-words max-w-full"
          >
            {resolvedDescription}
          </p>
        </div>

        <div className="mt-5 flex items-center gap-2.5">
          <button
            type="button"
            data-testid={`${testId}-cancel`}
            disabled={isDeleting}
            onClick={onCancel}
            className="flex-1 rounded-xl border border-[#E5E5E5] dark:border-[#2D2D2D] bg-[#F5F5F5] dark:bg-[#1E1E1E] px-4 py-2.5 text-xs font-semibold text-[#111111] dark:text-[#F5F5F5] hover:bg-[#EBEBEB] dark:hover:bg-[#282828] transition-colors cursor-pointer disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            data-testid={`${testId}-confirm`}
            disabled={isDeleting}
            onClick={() => void onConfirm()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-red-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-red-700 transition-colors cursor-pointer disabled:opacity-50"
          >
            {isDeleting && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
            <span>{isDeleting ? 'Deleting...' : confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
