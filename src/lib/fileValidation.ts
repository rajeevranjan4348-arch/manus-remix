/**
 * File validation, type classification, sanitization, and extraction utilities
 * for Deku AI's multi-attachment composer and AI inspection pipeline.
 */

export type AttachmentFileCategory =
  | 'pdf'
  | 'image'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'code'
  | 'audio'
  | 'video'
  | 'other';

export interface FileValidationResult {
  valid: boolean;
  error?: string;
  sanitizedName: string;
  sizeFormatted: string;
  category: AttachmentFileCategory;
  extension: string;
  codeLanguage?: string;
  isImage: boolean;
  isText: boolean;
  isPdf: boolean;
}

export const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_BINARY_INSPECT_BYTES = 12 * 1024 * 1024; // 12 MB for binary PDF/DOCX server extraction

export const SUPPORTED_IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'];
export const SUPPORTED_DOC_EXTENSIONS = ['doc', 'docx', 'txt', 'rtf', 'md', 'odt'];
export const SUPPORTED_SPREADSHEET_EXTENSIONS = ['xls', 'xlsx', 'csv', 'tsv', 'ods'];
export const SUPPORTED_PRESENTATION_EXTENSIONS = ['ppt', 'pptx', 'odp', 'key'];
export const SUPPORTED_CODE_EXTENSIONS = [
  'js', 'ts', 'jsx', 'tsx', 'py', 'java', 'html', 'htm', 'css', 'scss', 'sass',
  'json', 'xml', 'yaml', 'yml', 'sql', 'rs', 'go', 'c', 'cpp', 'h', 'hpp',
  'cs', 'php', 'rb', 'swift', 'kt', 'dart', 'vue', 'svelte', 'toml', 'ini',
];
export const SUPPORTED_AUDIO_EXTENSIONS = ['mp3', 'wav', 'm4a', 'ogg', 'aac', 'flac', 'opus', 'weba'];
export const SUPPORTED_VIDEO_EXTENSIONS = ['mp4', 'mov', 'webm', 'mkv', 'avi', 'm4v'];

export const SUPPORTED_TEXT_EXTENSIONS = [
  'txt', 'md', 'csv', 'tsv', 'rtf', ...SUPPORTED_CODE_EXTENSIONS,
];

// Dangerous executable / active script formats strictly rejected for security
export const BLOCKED_DANGEROUS_EXTENSIONS = new Set([
  'exe', 'dll', 'bat', 'cmd', 'com', 'msi', 'msp', 'scr', 'pif',
  'vbs', 'vbe', 'jse', 'wsf', 'wsh', 'ps1', 'psm1', 'app', 'dmg',
  'pkg', 'deb', 'rpm', 'apk', 'ipa', 'jar', 'elf', 'so', 'dylib', 'svg',
]);

export const BLOCKED_DANGEROUS_MIMES = new Set([
  'application/x-msdownload',
  'application/x-msdos-program',
  'application/x-dosexec',
  'application/x-executable',
  'application/x-sh',
  'application/x-bat',
  'application/vnd.microsoft.portable-executable',
  'image/svg+xml',
]);

const CODE_LANGUAGE_MAP: Record<string, string> = {
  js: 'JS',
  ts: 'TS',
  jsx: 'JSX',
  tsx: 'TSX',
  py: 'PY',
  java: 'JAVA',
  html: 'HTML',
  htm: 'HTML',
  css: 'CSS',
  scss: 'SCSS',
  sass: 'SASS',
  json: 'JSON',
  xml: 'XML',
  yaml: 'YAML',
  yml: 'YAML',
  sql: 'SQL',
  rs: 'RUST',
  go: 'GO',
  c: 'C',
  cpp: 'C++',
  h: 'H',
  hpp: 'C++',
  cs: 'C#',
  php: 'PHP',
  rb: 'RB',
  swift: 'SWIFT',
  kt: 'KT',
  dart: 'DART',
  vue: 'VUE',
  svelte: 'SVELTE',
  toml: 'TOML',
  ini: 'INI',
};

/**
 * Sanitize filename to prevent directory traversal, null bytes, or injection characters.
 */
export function sanitizeFilename(filename: string): string {
  if (!filename) return 'unnamed_file';
  return filename
    .replace(/\0/g, '')
    .replace(/^.*[\\\/]/, '')
    .replace(/[^a-zA-Z0-9._\- ()]/g, '_')
    .replace(/\.{2,}/g, '.')
    .trim()
    .slice(0, 140) || 'unnamed_file';
}

/**
 * Format bytes to human-readable string
 */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

/**
 * Extract lowercase extension without leading dot.
 */
export function getFileExtension(filename: string): string {
  const safe = sanitizeFilename(filename);
  const parts = safe.split('.');
  if (parts.length < 2) return '';
  return (parts.pop() || '').toLowerCase();
}

/**
 * Return concise language label for code files (e.g. 'TS', 'PY', 'JSON').
 */
export function getCodeLanguageBadge(filename: string): string | undefined {
  const ext = getFileExtension(filename);
  return CODE_LANGUAGE_MAP[ext];
}

/**
 * Classify a file into its visual/functional attachment category.
 */
export function detectFileCategory(filename: string, mimeType = ''): AttachmentFileCategory {
  const ext = getFileExtension(filename);
  const mime = (mimeType || '').toLowerCase();

  if (mime === 'application/pdf' || ext === 'pdf') {
    return 'pdf';
  }
  if (
    (mime.startsWith('image/') && mime !== 'image/svg+xml') ||
    SUPPORTED_IMAGE_EXTENSIONS.includes(ext)
  ) {
    return 'image';
  }
  if (
    SUPPORTED_SPREADSHEET_EXTENSIONS.includes(ext) ||
    mime.includes('spreadsheet') ||
    mime === 'application/vnd.ms-excel' ||
    mime === 'text/csv'
  ) {
    return 'spreadsheet';
  }
  if (
    SUPPORTED_PRESENTATION_EXTENSIONS.includes(ext) ||
    mime.includes('presentation') ||
    mime === 'application/vnd.ms-powerpoint'
  ) {
    return 'presentation';
  }
  if (SUPPORTED_CODE_EXTENSIONS.includes(ext) || mime === 'application/json') {
    return 'code';
  }
  if (
    SUPPORTED_DOC_EXTENSIONS.includes(ext) ||
    mime.includes('wordprocessingml') ||
    mime === 'application/msword' ||
    mime === 'application/rtf' ||
    mime === 'text/plain' ||
    mime === 'text/markdown'
  ) {
    return 'document';
  }
  if (mime.startsWith('audio/') || SUPPORTED_AUDIO_EXTENSIONS.includes(ext)) {
    return 'audio';
  }
  if (mime.startsWith('video/') || SUPPORTED_VIDEO_EXTENSIONS.includes(ext)) {
    return 'video';
  }
  return 'other';
}

/**
 * Validate file on client side before previewing or uploading.
 */
export function validateFile(file: File): FileValidationResult {
  const sanitizedName = sanitizeFilename(file.name);
  const sizeFormatted = formatFileSize(file.size);
  const extension = getFileExtension(sanitizedName);
  const mime = (file.type || '').toLowerCase();
  const category = detectFileCategory(sanitizedName, mime);
  const codeLanguage = category === 'code' ? getCodeLanguageBadge(sanitizedName) : undefined;
  const isImage = category === 'image';
  const isPdf = category === 'pdf';
  const isText =
    category === 'code' ||
    extension === 'txt' ||
    extension === 'md' ||
    extension === 'csv' ||
    extension === 'tsv' ||
    extension === 'rtf' ||
    mime.startsWith('text/');

  if (file.size <= 0) {
    return {
      valid: false,
      error: `"${sanitizedName}" is empty (0 bytes) and cannot be attached.`,
      sanitizedName,
      sizeFormatted,
      category,
      extension,
      codeLanguage,
      isImage: false,
      isText: false,
      isPdf: false,
    };
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    return {
      valid: false,
      error: `"${sanitizedName}" is too large (${sizeFormatted}). Maximum allowed size is 25 MB.`,
      sanitizedName,
      sizeFormatted,
      category,
      extension,
      codeLanguage,
      isImage: false,
      isText: false,
      isPdf: false,
    };
  }

  if (BLOCKED_DANGEROUS_EXTENSIONS.has(extension) || BLOCKED_DANGEROUS_MIMES.has(mime)) {
    return {
      valid: false,
      error: `File type ".${extension || mime}" is blocked for security reasons.`,
      sanitizedName,
      sizeFormatted,
      category: 'other',
      extension,
      isImage: false,
      isText: false,
      isPdf: false,
    };
  }

  return {
    valid: true,
    sanitizedName,
    sizeFormatted,
    category,
    extension,
    codeLanguage,
    isImage,
    isText,
    isPdf,
  };
}

/**
 * Compress and resize an image File into a compact DataURL suitable for Vision AI and smooth UI rendering
 */
export async function compressImageForAI(file: File, maxDimension = 1024, quality = 0.82): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const rawDataUrl = e.target?.result as string;
      if (!rawDataUrl || typeof Image === 'undefined' || typeof document === 'undefined') {
        resolve(rawDataUrl || '');
        return;
      }
      const img = new Image();
      img.onload = () => {
        try {
          let { width, height } = img;
          if (width > maxDimension || height > maxDimension) {
            if (width >= height) {
              height = Math.round((height * maxDimension) / width);
              width = maxDimension;
            } else {
              width = Math.round((width * maxDimension) / height);
              height = maxDimension;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, width);
          canvas.height = Math.max(1, height);
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(rawDataUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const outputMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
          const compressed = canvas.toDataURL(outputMime, quality);
          resolve(compressed || rawDataUrl);
        } catch {
          resolve(rawDataUrl);
        }
      };
      img.onerror = () => resolve(rawDataUrl);
      img.src = rawDataUrl;
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Read a File as raw base64 (without the data:...;base64, prefix).
 */
export function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Failed to read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

/**
 * Read file content optimized for AI agent consumption
 */
export async function readFileForAI(file: File): Promise<{
  dataUrl?: string;
  pdfBase64?: string;
  textContent?: string;
  summary: string;
}> {
  const val = validateFile(file);
  if (!val.valid) {
    throw new Error(val.error || 'Invalid file');
  }

  // 1. Images: Compress and read as DataURL for Vision AI models
  if (val.isImage) {
    const dataUrl = await compressImageForAI(file);
    return {
      dataUrl,
      summary: `[Attached Image: ${val.sanitizedName} (${val.sizeFormatted})]`,
    };
  }

  // 2. Text, Code, CSV, JSON: Read text content up to safe boundary
  if (val.isText) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const fullText = (e.target?.result as string) || '';
        const previewText = fullText.slice(0, 30000);
        const truncatedNotice =
          fullText.length > 30000
            ? `\n... [Truncated ${fullText.length - 30000} additional characters]`
            : '';
        resolve({
          textContent: fullText,
          summary: `[Attached File: ${val.sanitizedName} (${val.sizeFormatted})]\n\`\`\`\n${previewText}${truncatedNotice}\n\`\`\``,
        });
      };
      reader.onerror = () => reject(new Error('Failed to read text file.'));
      reader.readAsText(file);
    });
  }

  // 3. PDF: Read base64 for native Gemini PDF analysis when within safe size limit
  if (val.isPdf) {
    if (file.size <= MAX_BINARY_INSPECT_BYTES) {
      const pdfBase64 = await readFileAsBase64(file);
      return {
        pdfBase64,
        summary: `[Attached PDF Document: ${val.sanitizedName} (${val.sizeFormatted})]`,
      };
    }
    return {
      summary: `[Attached PDF Document: ${val.sanitizedName} (${val.sizeFormatted})]`,
    };
  }

  return {
    summary: `[Attached File: ${val.sanitizedName} (${val.sizeFormatted})]`,
  };
}

/**
 * Use browser File Picker API if available with fallback to HTML input
 */
export async function pickFilesNative(options: {
  acceptTypes?: 'image' | 'file';
  multiple?: boolean;
}): Promise<File[]> {
  const isImageOnly = options.acceptTypes === 'image';

  if (typeof window !== 'undefined' && 'showOpenFilePicker' in window) {
    try {
      const pickerOptions: any = {
        multiple: Boolean(options.multiple),
        types: isImageOnly
          ? [
              {
                description: 'Images',
                accept: {
                  'image/*': ['.png', '.jpg', '.jpeg', '.webp', '.gif'],
                },
              },
            ]
          : [
              {
                description: 'Documents, Spreadsheets, Presentations, Media & Code',
                accept: {
                  'text/*': ['.txt', '.md', '.csv', '.tsv', '.json', '.js', '.ts', '.tsx', '.py', '.java', '.html', '.css'],
                  'application/pdf': ['.pdf'],
                  'application/msword': ['.doc'],
                  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
                  'application/vnd.ms-excel': ['.xls'],
                  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
                  'application/vnd.ms-powerpoint': ['.ppt'],
                  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['.pptx'],
                  'image/*': ['.png', '.jpg', '.jpeg', '.webp', '.gif'],
                },
              },
            ],
      };
      const handles = await (window as any).showOpenFilePicker(pickerOptions);
      const files: File[] = [];
      for (const handle of handles) {
        const f = await handle.getFile();
        files.push(f);
      }
      return files;
    } catch (e: any) {
      if (e.name === 'AbortError') {
        return [];
      }
    }
  }

  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = Boolean(options.multiple);
    if (isImageOnly) {
      input.accept = 'image/png,image/jpeg,image/webp,image/gif,image/*';
    } else {
      input.accept =
        '.pdf,.doc,.docx,.txt,.rtf,.md,.xls,.xlsx,.csv,.ppt,.pptx,.js,.ts,.jsx,.tsx,.py,.java,.html,.css,.json,image/*,audio/*,video/*';
    }
    input.onchange = () => {
      const files = Array.from(input.files || []);
      resolve(files);
    };
    input.click();
  });
}
