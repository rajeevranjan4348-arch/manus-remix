import React, { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  Code2,
  File,
  FileAudio2,
  FileSpreadsheet,
  FileText,
  FileVideo2,
  Presentation,
  RotateCw,
  X,
} from 'lucide-react';
import type { AttachmentFileCategory } from '@/lib/fileValidation';
import type {
  ComposerAttachmentItem,
  SerializedMessageAttachmentMeta,
} from '@/hooks/useComposerAttachments';

/**
 * Red PDF file icon matching the supplied ChatGPT-style reference screenshot.
 */
function PdfAttachmentIcon({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={`inline-flex flex-col items-start justify-center select-none ${
        compact ? 'scale-90 origin-left' : ''
      }`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 28 16"
        className={compact ? 'h-3.5 w-6' : 'h-4 w-7'}
        fill="none"
      >
        <path
          d="M3 14V5.5C3 3.57 4.57 2 6.5 2H17.2C18 2 18.77 2.32 19.33 2.88L23.12 6.67C23.68 7.23 24 8 24 8.8V14"
          stroke="#EF233C"
          strokeWidth="2.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M17.5 2.4V6.8C17.5 7.46 18.04 8 18.7 8H23.3"
          stroke="#EF233C"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className="-mt-0.5 text-[11px] font-black leading-none tracking-[0.04em] text-[#EF233C]">
        PDF
      </span>
    </div>
  );
}

/**
 * Renders the file-type colored icon for non-image attachments.
 */
export function AttachmentTypeIcon({
  category,
  codeLanguage,
  compact = false,
}: {
  category: AttachmentFileCategory;
  codeLanguage?: string;
  compact?: boolean;
}) {
  if (category === 'pdf') {
    return <PdfAttachmentIcon compact={compact} />;
  }

  const iconSize = compact ? 18 : 22;

  switch (category) {
    case 'document':
      return (
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-sky-500/18 text-sky-400">
          <FileText size={iconSize} strokeWidth={2.2} />
        </span>
      );
    case 'spreadsheet':
      return (
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/18 text-emerald-400">
          <FileSpreadsheet size={iconSize} strokeWidth={2.2} />
        </span>
      );
    case 'presentation':
      return (
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-orange-500/18 text-orange-400">
          <Presentation size={iconSize} strokeWidth={2.2} />
        </span>
      );
    case 'code':
      return (
        <span className="inline-flex items-center gap-1 rounded-xl bg-violet-500/18 px-2 py-1 text-violet-300">
          <Code2 size={compact ? 15 : 17} strokeWidth={2.3} />
          {codeLanguage && (
            <span className="text-[10px] font-bold tracking-wide">{codeLanguage}</span>
          )}
        </span>
      );
    case 'audio':
      return (
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-pink-500/18 text-pink-400">
          <FileAudio2 size={iconSize} strokeWidth={2.2} />
        </span>
      );
    case 'video':
      return (
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-500/18 text-indigo-400">
          <FileVideo2 size={iconSize} strokeWidth={2.2} />
        </span>
      );
    default:
      return (
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-zinc-500/20 text-zinc-300">
          <File size={iconSize} strokeWidth={2.2} />
        </span>
      );
  }
}

interface ComposerAttachmentPreviewProps {
  attachments: ComposerAttachmentItem[];
  onRemove: (id: string) => void;
  onRetry: (id: string) => void;
}

/**
 * ChatGPT-style attachment preview row rendered directly INSIDE the chat composer
 * above the message textarea. Supports multiple files & images, horizontal scrolling,
 * tap-to-zoom image lightbox, progress bars, error states with retry, and smooth animations.
 */
export function ComposerAttachmentPreview({
  attachments,
  onRemove,
  onRetry,
}: ComposerAttachmentPreviewProps) {
  const [lightboxImage, setLightboxImage] = useState<{ url: string; name: string } | null>(null);

  if (!attachments || attachments.length === 0) return null;

  return (
    <>
      <div
        data-testid="composer-attachment-preview-row"
        className="w-full max-w-full overflow-x-auto no-scrollbar pt-0.5 pb-1.5"
      >
        <div className="flex items-stretch gap-2.5 w-max max-w-none">
          <AnimatePresence initial={false}>
            {attachments.map((item) => {
              const isImage = item.category === 'image' && Boolean(item.previewUrl || item.imageDataUrl);
              const thumbUrl = item.previewUrl || item.imageDataUrl;
              const isUploading = item.status === 'uploading';
              const isError = item.status === 'error';

              return (
                <motion.div
                  key={item.id}
                  layout
                  initial={{ opacity: 0, scale: 0.9, y: 4 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.86, y: -4 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  data-testid={`composer-attachment-card-${item.category}`}
                  data-attachment-status={item.status}
                  className={
                    isImage
                      ? 'group relative h-[108px] w-[108px] sm:h-[116px] sm:w-[116px] shrink-0 overflow-hidden rounded-[18px] border border-black/10 dark:border-white/15 bg-[#202124] shadow-sm'
                      : 'group relative flex min-h-[108px] w-[128px] sm:min-h-[116px] sm:w-[138px] shrink-0 flex-col justify-between overflow-hidden rounded-[18px] border border-[#E2E2E5] dark:border-white/15 bg-[#F5F5F7] dark:bg-[#232428] p-3 text-[#111111] dark:text-white shadow-sm'
                  }
                >
                  {/* Top-right circular remove (X) button */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemove(item.id);
                    }}
                    data-testid={`remove-attachment-${item.id}`}
                    aria-label={`Remove ${item.name}`}
                    title={`Remove ${item.name}`}
                    className="absolute right-1.5 top-1.5 z-20 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm transition-all hover:bg-black/80 active:scale-90 cursor-pointer"
                  >
                    <X size={13} strokeWidth={2.6} />
                  </button>

                  {isImage && thumbUrl ? (
                    <button
                      type="button"
                      onClick={() => setLightboxImage({ url: thumbUrl, name: item.name })}
                      aria-label={`Preview ${item.name}`}
                      className="block h-full w-full cursor-zoom-in focus:outline-none"
                    >
                      <img
                        src={thumbUrl}
                        alt={item.name}
                        className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                      />
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent px-2 pb-1.5 pt-4 text-left">
                        <span className="block truncate text-[11px] font-medium text-white/95">
                          {item.name}
                        </span>
                      </div>
                    </button>
                  ) : (
                    <>
                      {/* File-type icon header */}
                      <div className="pr-6">
                        <AttachmentTypeIcon
                          category={item.category}
                          codeLanguage={item.codeLanguage}
                        />
                      </div>

                      {/* Filename body matching reference screenshot */}
                      <div className="mt-2 min-w-0">
                        <p
                          title={item.name}
                          className="line-clamp-3 break-words text-[13px] font-semibold leading-[1.28] tracking-[-0.01em] text-[#111111] dark:text-white"
                        >
                          {item.name}
                        </p>
                      </div>
                    </>
                  )}

                  {/* Upload progress bar overlay */}
                  {isUploading && (
                    <div
                      aria-label={`Uploading ${item.name}`}
                      className="absolute inset-x-0 bottom-0 z-10 bg-black/65 px-2.5 py-1.5 backdrop-blur-xs"
                    >
                      <div className="h-1 w-full overflow-hidden rounded-full bg-white/20">
                        <div
                          className="h-full rounded-full bg-sky-400 transition-all duration-200"
                          style={{ width: `${Math.max(12, Math.min(100, item.progress))}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {/* Error + Retry overlay */}
                  {isError && (
                    <div
                      role="alert"
                      className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1.5 bg-black/82 p-2.5 text-center backdrop-blur-xs"
                    >
                      <AlertCircle className="h-4 w-4 text-rose-400 shrink-0" />
                      <span className="line-clamp-2 text-[10.5px] font-medium text-rose-200 leading-tight">
                        {item.error || 'Upload failed'}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRetry(item.id);
                        }}
                        className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-white/25 cursor-pointer"
                      >
                        <RotateCw size={10} />
                        Retry
                      </button>
                    </div>
                  )}
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      </div>

      {/* Full-size Image Lightbox Modal */}
      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Image preview: ${lightboxImage.name}`}
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-[140] flex items-center justify-center bg-black/82 p-4 backdrop-blur-sm animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-h-[88vh] max-w-[92vw] overflow-hidden rounded-2xl border border-white/15 bg-[#18191D] shadow-2xl animate-in zoom-in-95 duration-150"
          >
            <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-2.5 text-white">
              <span className="truncate text-sm font-semibold">{lightboxImage.name}</span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label="Close image preview"
                className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 active:scale-95 transition-all cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
            <div className="flex items-center justify-center bg-black/40 p-2">
              <img
                src={lightboxImage.url}
                alt={lightboxImage.name}
                className="max-h-[76vh] max-w-[88vw] rounded-xl object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * Conversation history attachment cards rendered neatly above user message bubbles.
 */
export function MessageAttachmentCards({
  attachments,
  imageUrls,
}: {
  attachments: SerializedMessageAttachmentMeta[];
  imageUrls: string[];
}) {
  const [lightboxImage, setLightboxImage] = useState<{ url: string; name: string } | null>(null);

  if (!attachments || attachments.length === 0) return null;

  return (
    <>
      <div
        data-testid="message-attachment-cards"
        className="mb-1.5 flex flex-wrap justify-end gap-2 max-w-full"
      >
        {attachments.map((att) => {
          const imgUrl =
            att.category === 'image' && typeof att.imageIndex === 'number'
              ? imageUrls[att.imageIndex]
              : undefined;

          if (imgUrl) {
            return (
              <button
                key={att.id}
                type="button"
                onClick={() => setLightboxImage({ url: imgUrl, name: att.name })}
                className="group relative h-24 w-24 overflow-hidden rounded-2xl border border-zinc-200 dark:border-white/15 bg-[#26272B] shadow-xs cursor-zoom-in"
                title={att.name}
              >
                <img
                  src={imgUrl}
                  alt={att.name}
                  className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                />
              </button>
            );
          }

          return (
            <div
              key={att.id}
              className="flex items-center gap-2.5 rounded-2xl border border-[#E2E2E5] dark:border-white/15 bg-[#F5F5F7] dark:bg-[#232428] px-3 py-2 text-[#111111] dark:text-white shadow-xs max-w-[240px]"
            >
              <AttachmentTypeIcon
                category={att.category}
                codeLanguage={att.codeLanguage}
                compact
              />
              <div className="min-w-0 text-left">
                <div className="truncate text-[12.5px] font-semibold leading-tight text-[#111111] dark:text-white">
                  {att.name}
                </div>
                <div className="text-[10.5px] text-muted-foreground tabular-nums">
                  {att.sizeFormatted}
                  {att.pageCount ? ` • ${att.pageCount}p` : ''}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Image preview: ${lightboxImage.name}`}
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-[140] flex items-center justify-center bg-black/82 p-4 backdrop-blur-sm animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-h-[88vh] max-w-[92vw] overflow-hidden rounded-2xl border border-white/15 bg-[#18191D] shadow-2xl animate-in zoom-in-95 duration-150"
          >
            <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-2.5 text-white">
              <span className="truncate text-sm font-semibold">{lightboxImage.name}</span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label="Close image preview"
                className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 active:scale-95 transition-all cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
            <div className="flex items-center justify-center bg-black/40 p-2">
              <img
                src={lightboxImage.url}
                alt={lightboxImage.name}
                className="max-h-[76vh] max-w-[88vw] rounded-xl object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
