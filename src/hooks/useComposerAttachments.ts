import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  compressImageForAI,
  MAX_BINARY_INSPECT_BYTES,
  readFileAsBase64,
  validateFile,
  type AttachmentFileCategory,
} from '@/lib/fileValidation';
import { getFirebaseAuthorizationHeader } from '@/lib/firebaseAuthorization';
import { saveSharedFileToLibrary } from '@/lib/libraryStore';

export type AttachmentUploadStatus = 'uploading' | 'ready' | 'error';

export interface ComposerAttachmentItem {
  id: string;
  fingerprint: string;
  file: File;
  name: string;
  sanitizedName: string;
  mimeType: string;
  size: number;
  sizeFormatted: string;
  category: AttachmentFileCategory;
  extension: string;
  codeLanguage?: string;
  previewUrl?: string; // ObjectURL for image thumbnail (revoked automatically)
  status: AttachmentUploadStatus;
  progress: number; // 0..100
  error?: string | null;
  serverAttachmentId?: string;
  imageDataUrl?: string;
  pdfBase64?: string;
  extractedText?: string;
  pageCount?: number;
}

export interface SerializedMessageAttachmentMeta {
  id: string;
  name: string;
  category: AttachmentFileCategory;
  sizeFormatted: string;
  extension?: string;
  codeLanguage?: string;
  pageCount?: number;
  imageIndex?: number;
}

const MAX_ATTACHMENTS_PER_MESSAGE = 10;

function makeFingerprint(file: File): string {
  return `${file.name}::${file.size}::${file.lastModified}`;
}

function makeAttachmentId(): string {
  return `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function safeRevokeObjectUrl(url?: string): void {
  if (!url || !url.startsWith('blob:')) return;
  try {
    URL.revokeObjectURL(url);
  } catch {
    // ignore revoke errors in test/non-DOM environments
  }
}

/**
 * Uploads & validates a single File via the backend /api/attachments/upload route
 * (with automatic Netlify fallback), updating progress cleanly.
 */
async function uploadAndValidateAttachment(
  item: ComposerAttachmentItem,
  onProgress: (progress: number) => void
): Promise<{
  ok: boolean;
  error?: string;
  serverAttachmentId?: string;
  imageDataUrl?: string;
  pdfBase64?: string;
  extractedText?: string;
  pageCount?: number;
}> {
  const { file, category, sanitizedName, mimeType, size } = item;

  try {
    onProgress(18);

    let imageDataUrl: string | undefined;
    let base64Content: string | undefined;
    let textContent: string | undefined;

    if (category === 'image') {
      imageDataUrl = await compressImageForAI(file);
      onProgress(48);
      const commaIdx = imageDataUrl.indexOf(',');
      base64Content = commaIdx >= 0 ? imageDataUrl.slice(commaIdx + 1) : undefined;
    } else if (
      category === 'pdf' ||
      category === 'document' ||
      category === 'spreadsheet' ||
      category === 'presentation' ||
      ['pdf', 'docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt', 'odt', 'ods', 'odp'].includes(
        item.extension
      ) ||
      mimeType.includes('wordprocessingml') ||
      mimeType.includes('spreadsheetml') ||
      mimeType.includes('presentationml') ||
      mimeType === 'application/msword' ||
      mimeType === 'application/vnd.ms-excel' ||
      mimeType === 'application/vnd.ms-powerpoint'
    ) {
      if (size <= MAX_BINARY_INSPECT_BYTES) {
        base64Content = await readFileAsBase64(file);
      }
      onProgress(48);
    } else if (
      category === 'code' ||
      ['txt', 'md', 'csv', 'tsv', 'rtf'].includes(item.extension) ||
      mimeType.startsWith('text/')
    ) {
      textContent = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || '').slice(0, 36_000));
        reader.onerror = () => reject(new Error(`Failed to read "${sanitizedName}".`));
        reader.readAsText(file);
      });
      onProgress(48);
    } else {
      onProgress(48);
    }

    // Call backend validation & extraction route
    const authHeader = await getFirebaseAuthorizationHeader().catch(() => null);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authHeader) headers['Authorization'] = authHeader;

    const payloadBody = JSON.stringify({
      fileName: sanitizedName,
      mimeType: mimeType || 'application/octet-stream',
      sizeBytes: size,
      base64Content:
        base64Content && base64Content.length < 16 * 1024 * 1024 ? base64Content : undefined,
      textContent,
    });

    onProgress(72);

    const tryUpload = async (endpoint: string) => {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: payloadBody,
        });
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        if (!contentType.includes('application/json')) return null;
        const data = await res.json().catch(() => null);
        return { res, data };
      } catch {
        return null;
      }
    };

    const serverAttempt =
      (await tryUpload('/api/attachments/upload')) ||
      (await tryUpload('/.netlify/functions/attachments'));

    if (serverAttempt) {
      const { res, data } = serverAttempt;
      if (!res.ok || !data?.ok) {
        return {
          ok: false,
          error: data?.error || `Server rejected "${sanitizedName}" (HTTP ${res.status}).`,
        };
      }
      onProgress(100);
      return {
        ok: true,
        serverAttachmentId: data.attachment?.id,
        imageDataUrl,
        pdfBase64: data.attachment?.pdfBase64 || (category === 'pdf' ? base64Content : undefined),
        extractedText: data.attachment?.extractedText ?? textContent,
        pageCount: data.attachment?.pageCount,
      };
    }

    // Offline / static preview fallback when server endpoint is unreachable
    onProgress(100);
    return {
      ok: true,
      serverAttachmentId: `local_${item.id}`,
      imageDataUrl,
      pdfBase64: category === 'pdf' ? base64Content : undefined,
      extractedText: textContent,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || `Failed to process "${sanitizedName}".`,
    };
  }
}

/**
 * Builds the serialized message payload sent to the AI backend while preserving
 * structured attachment metadata for conversation history cards and full AI inspection.
 */
export function buildAttachmentsMessagePayload(
  userText: string,
  attachments: ComposerAttachmentItem[]
): string {
  const ready = attachments.filter((a) => a.status === 'ready');
  if (ready.length === 0) return userText.trim();

  let imageCounter = 0;
  const metaList: SerializedMessageAttachmentMeta[] = ready.map((att) => {
    const meta: SerializedMessageAttachmentMeta = {
      id: att.serverAttachmentId || att.id,
      name: att.name,
      category: att.category,
      sizeFormatted: att.sizeFormatted,
      extension: att.extension || undefined,
      codeLanguage: att.codeLanguage,
      pageCount: att.pageCount,
    };
    if (att.category === 'image' && att.imageDataUrl) {
      meta.imageIndex = imageCounter;
      imageCounter += 1;
    }
    return meta;
  });

  const blocks: string[] = [];
  blocks.push(`[ATTACHED_FILES_META:${encodeURIComponent(JSON.stringify(metaList))}]`);

  for (const att of ready) {
    if (att.category === 'image' && att.imageDataUrl) {
      blocks.push(`[Attached Image: ${att.sanitizedName}]\n[IMAGE_DATA_URL:${att.imageDataUrl}]`);
    } else if (att.category === 'pdf') {
      if (att.pdfBase64) {
        blocks.push(`[PDF_DATA_URL:data:application/pdf;base64,${att.pdfBase64}]`);
      }
      if (att.extractedText && att.extractedText.trim().length > 0) {
        blocks.push(
          `[ATTACHED_FILE_CONTENT_START name="${att.sanitizedName}" category="pdf"]\n${att.extractedText.slice(0, 28_000)}\n[ATTACHED_FILE_CONTENT_END]`
        );
      } else {
        blocks.push(`[Attached PDF Document: ${att.sanitizedName} (${att.sizeFormatted})]`);
      }
    } else if (att.extractedText && att.extractedText.trim().length > 0) {
      blocks.push(
        `[ATTACHED_FILE_CONTENT_START name="${att.sanitizedName}" category="${att.category}"]\n${att.extractedText.slice(0, 28_000)}\n[ATTACHED_FILE_CONTENT_END]`
      );
    } else {
      blocks.push(`[Attached File: ${att.sanitizedName} (${att.sizeFormatted}, ${att.category})]`);
    }
  }

  const trimmedQuestion = userText.trim();
  if (trimmedQuestion) {
    blocks.push(trimmedQuestion);
  } else if (ready.length === 1) {
    blocks.push(
      `Examine and analyze "${ready[0].name}" in detail. Summarize the key takeaways and extract any tables or structured data.`
    );
  } else {
    blocks.push(
      `Examine and analyze these ${ready.length} attached files in detail. Summarize the key takeaways and extract any tables or structured data.`
    );
  }

  return blocks.join('\n\n');
}

/**
 * Extracts structured attachment cards metadata from a stored user message string.
 */
export function extractMessageAttachmentsMeta(raw: any): SerializedMessageAttachmentMeta[] {
  if (!raw || typeof raw !== 'string') return [];
  const match = raw.match(/\[ATTACHED_FILES_META:([^\]]+)\]/i);
  if (!match) return [];
  try {
    const parsed = JSON.parse(decodeURIComponent(match[1]));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Extracts all embedded image data URLs from a user message string.
 */
export function extractAllUserImageAttachments(raw: any): string[] {
  if (!raw || typeof raw !== 'string') return [];
  const urls: string[] = [];
  const regex = /\[IMAGE_DATA_URL:(data:image\/[^\]]+)\]/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    if (match[1]) urls.push(match[1]);
  }
  return urls;
}

export function useComposerAttachments(options?: { maxFiles?: number }) {
  const maxFiles = options?.maxFiles ?? MAX_ATTACHMENTS_PER_MESSAGE;
  const [attachments, setAttachments] = useState<ComposerAttachmentItem[]>([]);
  const attachmentsRef = useRef<ComposerAttachmentItem[]>([]);
  const activeObjectUrlsRef = useRef<Set<string>>(new Set());
  const uploadAttemptRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    attachmentsRef.current = attachments;
  }, [attachments]);

  // Prevent memory leaks: revoke all active ObjectURLs on unmount
  useEffect(() => {
    return () => {
      activeObjectUrlsRef.current.forEach((url) => safeRevokeObjectUrl(url));
      activeObjectUrlsRef.current.clear();
      uploadAttemptRef.current.clear();
    };
  }, []);

  const processItem = useCallback(async (item: ComposerAttachmentItem) => {
    const attemptId = (uploadAttemptRef.current.get(item.id) ?? 0) + 1;
    uploadAttemptRef.current.set(item.id, attemptId);
    const isStale = () => uploadAttemptRef.current.get(item.id) !== attemptId;

    const result = await uploadAndValidateAttachment(item, (progress) => {
      if (isStale()) return;
      setAttachments((prev) =>
        prev.map((curr) =>
          curr.id === item.id && curr.status === 'uploading' ? { ...curr, progress } : curr
        )
      );
    });

    if (isStale()) return;

    setAttachments((prev) =>
      prev.map((curr) => {
        if (curr.id !== item.id) return curr;
        if (!result.ok) {
          return {
            ...curr,
            status: 'error',
            progress: 0,
            error: result.error || 'Upload failed. Tap retry.',
          };
        }
        return {
          ...curr,
          status: 'ready',
          progress: 100,
          error: null,
          serverAttachmentId: result.serverAttachmentId,
          imageDataUrl: result.imageDataUrl,
          pdfBase64: result.pdfBase64,
          extractedText: result.extractedText,
          pageCount: result.pageCount,
        };
      })
    );

    if (!result.ok) {
      toast.error(result.error || `Upload failed for ${item.name}`);
    }
  }, []);

  const addFiles = useCallback(
    (incomingFiles: File[] | FileList) => {
      const list = Array.from(incomingFiles || []);
      if (list.length === 0) return;

      const current = attachmentsRef.current;
      const existingFingerprints = new Set(current.map((a) => a.fingerprint));
      let availableSlots = Math.max(0, maxFiles - current.length);

      const itemsToAdd: ComposerAttachmentItem[] = [];

      for (const file of list) {
        const fingerprint = makeFingerprint(file);
        if (existingFingerprints.has(fingerprint)) {
          toast.info(`"${file.name}" is already attached.`);
          continue;
        }
        if (availableSlots <= 0) {
          toast.error(`You can attach up to ${maxFiles} files per message.`);
          break;
        }

        const val = validateFile(file);
        if (!val.valid) {
          toast.error(val.error || `Cannot attach "${file.name}".`);
          continue;
        }

        let previewUrl: string | undefined;
        if (val.isImage && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
          previewUrl = URL.createObjectURL(file);
          activeObjectUrlsRef.current.add(previewUrl);
        }

        const newItem: ComposerAttachmentItem = {
          id: makeAttachmentId(),
          fingerprint,
          file,
          name: file.name,
          sanitizedName: val.sanitizedName,
          mimeType: file.type || 'application/octet-stream',
          size: file.size,
          sizeFormatted: val.sizeFormatted,
          category: val.category,
          extension: val.extension,
          codeLanguage: val.codeLanguage,
          previewUrl,
          status: 'uploading',
          progress: 10,
          error: null,
        };

        existingFingerprints.add(fingerprint);
        availableSlots -= 1;
        itemsToAdd.push(newItem);

        // Preserve shared files in existing Library store non-blockingly
        saveSharedFileToLibrary(file, 'Shared in Chat').catch(() => undefined);
      }

      if (itemsToAdd.length === 0) return;

      setAttachments((prev) => [...prev, ...itemsToAdd]);
      for (const item of itemsToAdd) {
        void processItem(item);
      }
    },
    [maxFiles, processItem]
  );

  const removeAttachment = useCallback((id: string) => {
    uploadAttemptRef.current.delete(id);
    setAttachments((prev) => {
      const target = prev.find((a) => a.id === id);
      if (target?.previewUrl) {
        safeRevokeObjectUrl(target.previewUrl);
        activeObjectUrlsRef.current.delete(target.previewUrl);
      }
      return prev.filter((a) => a.id !== id);
    });
  }, []);

  const retryAttachment = useCallback(
    (id: string) => {
      const target = attachmentsRef.current.find((a) => a.id === id);
      if (!target) return;
      const resetItem: ComposerAttachmentItem = {
        ...target,
        status: 'uploading',
        progress: 12,
        error: null,
      };
      setAttachments((prev) => prev.map((a) => (a.id === id ? resetItem : a)));
      void processItem(resetItem);
    },
    [processItem]
  );

  const clearAttachments = useCallback((revokePreviewUrls = true) => {
    uploadAttemptRef.current.clear();
    setAttachments((prev) => {
      if (revokePreviewUrls) {
        for (const item of prev) {
          if (item.previewUrl) {
            safeRevokeObjectUrl(item.previewUrl);
            activeObjectUrlsRef.current.delete(item.previewUrl);
          }
        }
      }
      return [];
    });
  }, []);

  const restoreAttachments = useCallback((snapshot: ComposerAttachmentItem[]) => {
    const restored = snapshot.map((item) => {
      let nextPreview = item.previewUrl;
      if (
        item.category === 'image' &&
        !nextPreview &&
        item.file &&
        typeof URL !== 'undefined' &&
        typeof URL.createObjectURL === 'function'
      ) {
        nextPreview = URL.createObjectURL(item.file);
        activeObjectUrlsRef.current.add(nextPreview);
      }
      return { ...item, previewUrl: nextPreview };
    });
    setAttachments(restored);
  }, []);

  const hasUploading = attachments.some((a) => a.status === 'uploading');
  const hasErrors = attachments.some((a) => a.status === 'error');
  const readyAttachments = attachments.filter((a) => a.status === 'ready');

  return {
    attachments,
    readyAttachments,
    hasAttachments: attachments.length > 0,
    hasUploading,
    hasErrors,
    addFiles,
    removeAttachment,
    retryAttachment,
    clearAttachments,
    restoreAttachments,
  };
}
