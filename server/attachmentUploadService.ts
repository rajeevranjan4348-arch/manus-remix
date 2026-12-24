import crypto from 'crypto';
import {
  extractTextFromDocxBuffer,
  extractTextFromPdfBuffer,
  extractTextFromXlsxBuffer,
  extractTextFromPptxBuffer,
  extractTextFromCsvOrTsv,
  extractTextFromLegacyOfficeBuffer,
} from './studySourceService';

export type ServerAttachmentCategory =
  | 'pdf'
  | 'image'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'code'
  | 'audio'
  | 'video'
  | 'other';

export interface ValidatedAttachmentResult {
  ok: boolean;
  error?: string;
  code?: 'INVALID_FILE' | 'BLOCKED_TYPE' | 'FILE_TOO_LARGE' | 'UNREADABLE';
  attachment?: {
    id: string;
    name: string;
    mimeType: string;
    sizeBytes: number;
    category: ServerAttachmentCategory;
    extractedText?: string;
    pdfBase64?: string;
    pageCount?: number;
    validatedAt: string;
  };
}

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_INLINE_PDF_BYTES = 12 * 1024 * 1024; // 12 MB
const MAX_TEXT_EXTRACT_CHARS = 36_000;

const BLOCKED_EXTENSIONS = new Set([
  'exe', 'dll', 'bat', 'cmd', 'com', 'msi', 'msp', 'scr', 'pif',
  'vbs', 'vbe', 'jse', 'wsf', 'wsh', 'ps1', 'psm1', 'sh', 'app', 'dmg',
  'pkg', 'deb', 'rpm', 'apk', 'ipa', 'jar', 'elf', 'so', 'dylib', 'svg',
]);

const BLOCKED_MIMES = new Set([
  'application/x-msdownload',
  'application/x-msdos-program',
  'application/x-dosexec',
  'application/x-executable',
  'application/x-sh',
  'application/x-bat',
  'application/vnd.microsoft.portable-executable',
  'image/svg+xml',
]);

const CODE_EXTENSIONS = new Set([
  'js', 'ts', 'jsx', 'tsx', 'py', 'java', 'html', 'htm', 'css', 'scss',
  'json', 'xml', 'yaml', 'yml', 'sql', 'rs', 'go', 'c', 'cpp', 'h', 'cs', 'php', 'rb', 'swift', 'kt',
]);

function sanitizeServerFilename(rawName: string): string {
  return String(rawName || 'file')
    .replace(/\0/g, '')
    .replace(/^.*[\\\/]/, '')
    .replace(/[^a-zA-Z0-9._\- ()]/g, '_')
    .replace(/\.{2,}/g, '.')
    .trim()
    .slice(0, 140) || 'file';
}

function classifyServerCategory(name: string, mimeType: string): ServerAttachmentCategory {
  const ext = name.includes('.') ? (name.split('.').pop() || '').toLowerCase() : '';
  const mime = (mimeType || '').toLowerCase();
  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(ext)) return 'image';
  if (['xls', 'xlsx', 'csv', 'tsv', 'ods'].includes(ext) || mime.includes('spreadsheet') || mime === 'text/csv') {
    return 'spreadsheet';
  }
  if (['ppt', 'pptx', 'odp', 'key'].includes(ext) || mime.includes('presentation')) return 'presentation';
  if (CODE_EXTENSIONS.has(ext) || mime === 'application/json') return 'code';
  if (['doc', 'docx', 'txt', 'rtf', 'md', 'odt'].includes(ext) || mime.startsWith('text/') || mime.includes('wordprocessingml')) {
    return 'document';
  }
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'm4a', 'ogg', 'aac', 'flac', 'opus'].includes(ext)) return 'audio';
  if (mime.startsWith('video/') || ['mp4', 'mov', 'webm', 'mkv', 'avi'].includes(ext)) return 'video';
  return 'other';
}

function hasValidMagicBytes(buf: Buffer, category: ServerAttachmentCategory, ext: string): boolean {
  if (buf.byteLength < 2) return category === 'document' || category === 'code' || category === 'other';
  // Block Windows PE / ELF executables even if renamed
  if (buf[0] === 0x4d && buf[1] === 0x5a) return false; // MZ (EXE/DLL)
  if (buf.byteLength >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return false; // ELF

  if (category === 'pdf') {
    const header = buf.subarray(0, 8).toString('latin1');
    return header.includes('%PDF-');
  }
  if (category === 'image') {
    if (ext === 'png') return buf.byteLength >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    if (ext === 'jpg' || ext === 'jpeg') return buf[0] === 0xff && buf[1] === 0xd8;
    if (ext === 'gif') return buf.subarray(0, 4).toString('latin1').startsWith('GIF8');
    if (ext === 'webp') return buf.byteLength >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP';
    if (ext === 'bmp') return buf.byteLength >= 2 && buf[0] === 0x42 && buf[1] === 0x4d;
  }
  return true;
}

/**
 * Validates and processes a single uploaded attachment securely on the server.
 * Reuses existing PDF/DOCX extractors and verifies safe extensions, MIME types, sizes, and magic bytes.
 */
export function validateAndProcessUploadedAttachment(params: {
  userId: string;
  fileName: string;
  mimeType?: string;
  sizeBytes?: number;
  base64Content?: string;
  textContent?: string;
}): ValidatedAttachmentResult {
  const validatedAt = new Date().toISOString();
  const safeName = sanitizeServerFilename(params.fileName);
  const ext = safeName.includes('.') ? (safeName.split('.').pop() || '').toLowerCase() : '';
  const mime = String(params.mimeType || 'application/octet-stream').toLowerCase().slice(0, 120);

  if (BLOCKED_EXTENSIONS.has(ext) || BLOCKED_MIMES.has(mime)) {
    return {
      ok: false,
      code: 'BLOCKED_TYPE',
      error: `File type ".${ext || mime}" is not allowed for security reasons.`,
    };
  }

  const category = classifyServerCategory(safeName, mime);
  const attachmentId = `att_${crypto.randomBytes(8).toString('hex')}`;

  let extractedText: string | undefined;
  let pdfBase64: string | undefined;
  let pageCount: number | undefined;
  let resolvedSize = Number(params.sizeBytes || 0);

  if (typeof params.base64Content === 'string' && params.base64Content.trim().length > 0) {
    const maxRawBase64Length = Math.ceil(MAX_UPLOAD_BYTES / 3) * 4 + 2 * 1024 * 1024;
    if (params.base64Content.length > maxRawBase64Length) {
      return {
        ok: false,
        code: 'FILE_TOO_LARGE',
        error: `"${safeName}" exceeds the 25 MB upload limit.`,
      };
    }
    const cleanB64 = params.base64Content.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
    if (cleanB64.length > Math.ceil(MAX_UPLOAD_BYTES / 3) * 4) {
      return {
        ok: false,
        code: 'FILE_TOO_LARGE',
        error: `"${safeName}" exceeds the 25 MB upload limit.`,
      };
    }
    const buf = Buffer.from(cleanB64, 'base64');
    resolvedSize = buf.byteLength;

    if (resolvedSize <= 0) {
      return {
        ok: false,
        code: 'INVALID_FILE',
        error: `"${safeName}" is empty (0 bytes).`,
      };
    }
    if (resolvedSize > MAX_UPLOAD_BYTES) {
      return {
        ok: false,
        code: 'FILE_TOO_LARGE',
        error: `"${safeName}" exceeds the 25 MB upload limit.`,
      };
    }

    if (!hasValidMagicBytes(buf, category, ext)) {
      return {
        ok: false,
        code: 'BLOCKED_TYPE',
        error: `"${safeName}" failed binary header verification for its declared file type.`,
      };
    }

    if (category === 'pdf') {
      const parsed = extractTextFromPdfBuffer(buf);
      pageCount = parsed.pageCount;
      extractedText = parsed.text || undefined;
      if (buf.byteLength <= MAX_INLINE_PDF_BYTES) {
        pdfBase64 = cleanB64;
      }
    } else if (ext === 'docx' || ext === 'doc' || mime.includes('wordprocessingml') || mime === 'application/msword') {
      extractedText =
        (ext === 'doc'
          ? extractTextFromDocxBuffer(buf) || extractTextFromLegacyOfficeBuffer(buf, 'doc')
          : extractTextFromDocxBuffer(buf)) || undefined;
    } else if (ext === 'xlsx' || ext === 'xls' || mime.includes('spreadsheetml') || mime === 'application/vnd.ms-excel') {
      const parsed = extractTextFromXlsxBuffer(buf);
      pageCount = parsed.sheetCount || undefined;
      extractedText = parsed.text || undefined;
    } else if (ext === 'pptx' || ext === 'ppt' || mime.includes('presentationml') || mime === 'application/vnd.ms-powerpoint') {
      const parsed = extractTextFromPptxBuffer(buf);
      pageCount = parsed.slideCount || undefined;
      extractedText = parsed.text || undefined;
    } else if (ext === 'csv' || ext === 'tsv' || mime === 'text/csv' || mime === 'text/tab-separated-values') {
      const rawCsv = buf.toString('utf8').slice(0, MAX_TEXT_EXTRACT_CHARS);
      extractedText = extractTextFromCsvOrTsv(rawCsv, safeName) || rawCsv;
    } else if (category === 'code' || ext === 'txt' || ext === 'md' || ext === 'rtf') {
      extractedText = buf.toString('utf8').slice(0, MAX_TEXT_EXTRACT_CHARS);
    }
  } else if (typeof params.textContent === 'string') {
    resolvedSize = Math.max(resolvedSize, Buffer.byteLength(params.textContent, 'utf8'));
    if (resolvedSize <= 0) {
      return {
        ok: false,
        code: 'INVALID_FILE',
        error: `"${safeName}" is empty (0 bytes).`,
      };
    }
    if (resolvedSize > MAX_UPLOAD_BYTES) {
      return {
        ok: false,
        code: 'FILE_TOO_LARGE',
        error: `"${safeName}" exceeds the 25 MB upload limit.`,
      };
    }
    if (ext === 'csv' || ext === 'tsv' || mime === 'text/csv' || mime === 'text/tab-separated-values') {
      extractedText =
        extractTextFromCsvOrTsv(params.textContent.slice(0, MAX_TEXT_EXTRACT_CHARS), safeName) ||
        params.textContent.slice(0, MAX_TEXT_EXTRACT_CHARS);
    } else {
      extractedText = params.textContent.slice(0, MAX_TEXT_EXTRACT_CHARS);
    }
  } else if (resolvedSize <= 0) {
    return {
      ok: false,
      code: 'INVALID_FILE',
      error: `Missing file payload for "${safeName}".`,
    };
  } else if (resolvedSize > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      code: 'FILE_TOO_LARGE',
      error: `"${safeName}" exceeds the 25 MB upload limit.`,
    };
  }

  return {
    ok: true,
    attachment: {
      id: attachmentId,
      name: safeName,
      mimeType: mime,
      sizeBytes: resolvedSize,
      category,
      extractedText,
      pdfBase64,
      pageCount,
      validatedAt,
    },
  };
}
