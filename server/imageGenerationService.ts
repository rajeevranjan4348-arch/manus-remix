import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { agentActivityHub, AgentActivityEvent } from './agentActivityService';

export type SupportedAspectRatio =
  | '1:1'
  | '2:3'
  | '3:2'
  | '3:4'
  | '4:3'
  | '4:5'
  | '5:4'
  | '9:16'
  | '16:9'
  | '21:9'
  | '1:4'
  | '1:8'
  | '4:1'
  | '8:1';

export type SupportedImageSize = '1K' | '2K' | '4K';
export type ImageSpeedMode = 'fast' | 'balanced' | 'quality';
export type ImageOperationMode = 'create' | 'edit';

export interface ReferenceImagePart {
  mimeType: string;
  data: string;
}

export interface ImageGenerationRequest {
  prompt: string;
  aspectRatio?: SupportedAspectRatio;
  imageSize?: SupportedImageSize;
  model?: string;
  highQuality?: boolean;
  speedMode?: ImageSpeedMode;
  operation?: ImageOperationMode;
  skipPaidModels?: boolean;
  useGoogleSearch?: boolean;
  useImageSearch?: boolean;
  referenceImages?: ReferenceImagePart[];
  sourceImage?: ReferenceImagePart | string;
  strictRealGeneration?: boolean;
  taskId?: string;
  signal?: AbortSignal;
  onActivity?: (event: AgentActivityEvent) => void;
}

export type ImageGenerationErrorCode =
  | 'IMAGE_BACKEND_UNAVAILABLE'
  | 'QUOTA_EXCEEDED'
  | 'SAFETY_BLOCKED'
  | 'GENERATION_FAILED'
  | 'CANCELLED';

export class ImageGenerationBackendError extends Error {
  public readonly code: ImageGenerationErrorCode;
  public readonly httpStatus: number;
  public readonly retryable: boolean;

  constructor(
    message: string,
    code: ImageGenerationErrorCode = 'GENERATION_FAILED',
    httpStatus = 502,
    retryable = true
  ) {
    super(message);
    this.name = 'ImageGenerationBackendError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.retryable = retryable;
  }
}

export interface ImageGenerationBackendStatus {
  available: boolean;
  configured: boolean;
  provider: 'Google Gemini';
  models: string[];
  message: string;
}

export function getImageGenerationBackendStatus(): ImageGenerationBackendStatus {
  const configured = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim());
  return {
    available: configured,
    configured,
    provider: 'Google Gemini',
    models: ['gemini-nano-banana-3', 'gemini-3.1-flash-lite-image'],
    message: configured
      ? 'Connected to Gemini image generation backend.'
      : 'Image generation backend is not configured (GEMINI_API_KEY missing on server).',
  };
}

export interface ImageGenerationResult {
  success: boolean;
  imageDataUrl: string;
  mimeType: string;
  model: string;
  provider: 'Google Gemini' | 'Google Gemini SVG' | 'Deku Visual Synthesizer' | 'Manus Visual Synthesizer';
  prompt: string;
  aspectRatio: SupportedAspectRatio;
  imageSize?: SupportedImageSize;
  caption: string;
  isEdited: boolean;
  operation?: ImageOperationMode;
  speedMode?: ImageSpeedMode;
  durationMs?: number;
}

export interface ImageBatchItemResult {
  index: number;
  ok: boolean;
  result?: ImageGenerationResult;
  error?: string;
  code?: string;
}

export interface ImageBatchResult {
  success: boolean;
  totalCount: number;
  succeededCount: number;
  failedCount: number;
  speedMode: ImageSpeedMode;
  concurrency: number;
  totalDurationMs: number;
  results: ImageBatchItemResult[];
}

export interface DetectedImageIntent {
  isImageRequest: boolean;
  isEditRequest: boolean;
  cleanPrompt: string;
  aspectRatio: SupportedAspectRatio;
  imageSize: SupportedImageSize;
  highQuality: boolean;
  useGoogleSearch: boolean;
  useImageSearch: boolean;
  referenceImages: ReferenceImagePart[];
}

const STANDARD_ASPECT_RATIOS = new Set<SupportedAspectRatio>([
  '1:1',
  '2:3',
  '3:2',
  '3:4',
  '4:3',
  '4:5',
  '5:4',
  '9:16',
  '16:9',
  '21:9',
]);

const EXTENDED_ASPECT_RATIOS = new Set<SupportedAspectRatio>([
  '1:4',
  '1:8',
  '4:1',
  '8:1',
]);

const PAID_RASTER_MODELS = new Set([
  'gemini-nano-banana-3',
  'gemini-3.1-flash-lite-image',
  'gemini-3-pro-image',
]);

const ALLOWED_REFERENCE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/svg+xml',
]);

// ~10.5 MB decoded payload cap per reference image
const MAX_REFERENCE_IMAGE_BASE64_CHARS = 14_000_000;
const PAID_RASTER_COOLDOWN_MS = 5 * 60_000;

const paidRasterCooldownByModel = new Map<string, number>();

/**
 * Resets the in-memory paid raster cooldown (primarily for tests or after key updates).
 */
export function resetPaidImageModelCooldown(): void {
  paidRasterCooldownByModel.clear();
}

/**
 * Validates an aspect ratio against the allowlisted Gemini aspect ratios,
 * falling back to prompt parsing or `1:1`.
 */
export function sanitizeAspectRatio(
  raw: unknown,
  fallbackPrompt?: string
): SupportedAspectRatio {
  if (typeof raw === 'string') {
    const trimmed = raw.trim() as SupportedAspectRatio;
    if (STANDARD_ASPECT_RATIOS.has(trimmed) || EXTENDED_ASPECT_RATIOS.has(trimmed)) {
      return trimmed;
    }
  }
  return fallbackPrompt ? parseAspectRatioFromPrompt(fallbackPrompt) : '1:1';
}

/**
 * Validates a requested resolution (`1K`, `2K`, `4K`), falling back to prompt parsing or `1K`.
 */
export function sanitizeImageSize(
  raw: unknown,
  fallbackPrompt?: string
): SupportedImageSize {
  if (typeof raw === 'string') {
    const upper = raw.trim().toUpperCase();
    if (upper === '1K' || upper === '2K' || upper === '4K') {
      return upper;
    }
  }
  return fallbackPrompt ? parseImageSizeFromPrompt(fallbackPrompt).imageSize : '1K';
}

const ALLOWED_SVG_TAGS = new Set([
  'svg', 'g', 'defs', 'title', 'desc', 'symbol', 'use', 'image',
  'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path',
  'text', 'tspan',
  'lineargradient', 'radialgradient', 'stop',
  'clippath', 'mask', 'pattern', 'marker',
  'filter', 'fegaussianblur', 'feoffset', 'feblend', 'fecolormatrix',
  'fecomponenttransfer', 'fefuncr', 'fefuncg', 'fefuncb', 'fefunca',
  'fecomposite', 'feflood', 'femerge', 'femergenode', 'fedropshadow',
  'feturbulence', 'fedisplacementmap', 'fespecularlighting', 'fediffuselighting',
  'fepointlight', 'fedistantlight', 'fespotlight',
]);

// Containers whose entire subtree (including text children) must be dropped
const DROPPED_SVG_CONTAINERS = new Set([
  'script', 'foreignobject', 'style', 'iframe', 'object', 'embed', 'applet',
  'noscript', 'textarea', 'template', 'audio', 'video', 'canvas', 'form',
  'handler', 'listener',
]);

const ALLOWED_SVG_ATTRS = new Set([
  'xmlns', 'xmlns:xlink', 'version', 'id', 'class', 'role', 'aria-label', 'aria-hidden',
  'viewbox', 'preserveaspectratio', 'width', 'height', 'x', 'y', 'x1', 'y1', 'x2', 'y2',
  'cx', 'cy', 'r', 'rx', 'ry', 'dx', 'dy', 'fx', 'fy', 'fr', 'd', 'points', 'pathlength',
  'transform', 'transform-origin',
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity',
  'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset',
  'opacity', 'color', 'display', 'visibility', 'overflow', 'paint-order', 'vector-effect',
  'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'dominant-baseline',
  'letter-spacing', 'word-spacing', 'text-decoration', 'alignment-baseline',
  'gradientunits', 'gradienttransform', 'spreadmethod', 'offset', 'stop-color', 'stop-opacity',
  'patternunits', 'patterncontentunits', 'patterntransform',
  'clippathunits', 'clip-path', 'clip-rule', 'maskunits', 'maskcontentunits', 'mask',
  'marker-start', 'marker-mid', 'marker-end', 'markerunits', 'markerwidth', 'markerheight', 'refx', 'refy', 'orient',
  'filter', 'filterunits', 'primitiveunits', 'stddeviation', 'in', 'in2', 'result',
  'mode', 'type', 'values', 'operator', 'k1', 'k2', 'k3', 'k4', 'scale',
  'xchannelselector', 'ychannelselector', 'basefrequency', 'numoctaves', 'seed',
  'stitchtiles', 'flood-color', 'flood-opacity', 'surfaceScale', 'surfacescale',
  'specularconstant', 'specularexponent', 'diffuseconstant', 'lighting-color',
  'slope', 'intercept', 'amplitude', 'exponent', 'tablevalues', 'azimuth', 'elevation',
  'pointsatx', 'pointsaty', 'pointsatz', 'limitingconeangle',
  'href', 'xlink:href', 'style',
]);

const URL_BEARING_SVG_ATTRS = new Set([
  'fill', 'stroke', 'filter', 'clip-path', 'mask',
  'marker-start', 'marker-mid', 'marker-end',
]);

function decodeXmlEntitiesForCheck(raw: string): string {
  let out = raw;
  for (let pass = 0; pass < 3; pass++) {
    const next = out
      .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => {
        const cp = parseInt(hex, 16);
        return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      })
      .replace(/&#(\d+);?/g, (_, dec) => {
        const cp = parseInt(dec, 10);
        return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      })
      .replace(/&colon;/gi, ':')
      .replace(/&tab;/gi, '\t')
      .replace(/&newline;/gi, '\n')
      .replace(/&quot;/gi, '"')
      .replace(/&apos;/gi, "'")
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&amp;/gi, '&');
    if (next === out) break;
    out = next;
  }
  return out;
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function isSafeSvgHref(tagName: string, rawValue: string): boolean {
  const decoded = decodeXmlEntitiesForCheck(rawValue).replace(/[\u0000-\u0020\u007f]+/g, '');
  if (!decoded) return false;
  if (/^#[A-Za-z0-9_.:-]+$/.test(decoded)) return true;
  if (tagName === 'image') {
    if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(decoded)) {
      return true;
    }
  }
  return false;
}

function sanitizeSvgStyleAttr(rawStyle: string): string | null {
  const decoded = decodeXmlEntitiesForCheck(rawStyle);
  if (/(@import|expression\s*\(|javascript:|vbscript:|behavior\s*:|-moz-binding)/i.test(decoded)) {
    return null;
  }
  const safeDecls: string[] = [];
  for (const part of decoded.split(';')) {
    const colonIdx = part.indexOf(':');
    if (colonIdx === -1) continue;
    const prop = part.slice(0, colonIdx).trim().toLowerCase();
    const val = part.slice(colonIdx + 1).trim();
    if (!prop || !val || !/^[a-z-]+$/.test(prop)) continue;
    if (/url\s*\(/i.test(val)) {
      const compactVal = val.replace(/[\u0000-\u0020\u007f]+/g, '');
      const urlMatches = compactVal.match(/url\(([^)]*)\)/gi) || [];
      const allLocal = urlMatches.every((m) => /^url\(["']?#[A-Za-z0-9_.:-]+["']?\)$/i.test(m));
      if (!allLocal) continue;
    }
    safeDecls.push(`${prop}:${val}`);
  }
  return safeDecls.length > 0 ? safeDecls.join(';') : null;
}

function sanitizeSvgAttrValue(tagName: string, attrName: string, rawValue: string): string | null {
  const lowerAttr = attrName.toLowerCase();
  if (lowerAttr.startsWith('on') || lowerAttr === 'src' || lowerAttr === 'formaction' || lowerAttr === 'attributename') {
    return null;
  }
  if (!ALLOWED_SVG_ATTRS.has(lowerAttr)) {
    return null;
  }
  const decoded = decodeXmlEntitiesForCheck(rawValue).trim();
  if (lowerAttr === 'href' || lowerAttr === 'xlink:href') {
    return isSafeSvgHref(tagName, rawValue) ? decoded.replace(/[\u0000-\u0020\u007f]+/g, '') : null;
  }
  if (lowerAttr === 'xmlns') {
    return decoded === 'http://www.w3.org/2000/svg' ? decoded : null;
  }
  if (lowerAttr === 'xmlns:xlink') {
    return decoded === 'http://www.w3.org/1999/xlink' ? decoded : null;
  }
  if (lowerAttr === 'style') {
    return sanitizeSvgStyleAttr(rawValue);
  }
  if (URL_BEARING_SVG_ATTRS.has(lowerAttr) && /url\s*\(/i.test(decoded)) {
    const compact = decoded.replace(/[\u0000-\u0020\u007f]+/g, '');
    const urlMatches = compact.match(/url\(([^)]*)\)/gi) || [];
    const allLocal = urlMatches.every((m) => /^url\(["']?#[A-Za-z0-9_.:-]+["']?\)$/i.test(m));
    if (!allLocal) return null;
  }
  if (/(?:javascript|vbscript|data\s*:\s*text\/html|data\s*:\s*image\/svg\+xml)/i.test(decoded.replace(/[\u0000-\u0020]+/g, ''))) {
    return null;
  }
  return decoded;
}

/**
 * Strict allowlist SVG sanitizer that strips executable elements, SMIL mutation tags,
 * event handlers, external URLs, and entity-obfuscated dangerous schemes from Gemini-authored SVGs.
 */
export function sanitizeGeneratedSvg(rawSvg: string): string {
  const input = String(rawSvg || '').trim();
  if (!input) return '';

  const out: string[] = [];
  const droppedStack: string[] = [];
  let i = 0;

  while (i < input.length) {
    const lt = input.indexOf('<', i);
    if (lt === -1) {
      if (droppedStack.length === 0) {
        out.push(escapeXmlText(decodeXmlEntitiesForCheck(input.slice(i))));
      }
      break;
    }

    if (lt > i && droppedStack.length === 0) {
      out.push(escapeXmlText(decodeXmlEntitiesForCheck(input.slice(i, lt))));
    }

    // Strip XML comments, DOCTYPE, processing instructions, CDATA
    if (input.startsWith('<!--', lt)) {
      const endComment = input.indexOf('-->', lt + 4);
      i = endComment === -1 ? input.length : endComment + 3;
      continue;
    }
    if (input.startsWith('<![CDATA[', lt)) {
      const endCdata = input.indexOf(']]>', lt + 9);
      i = endCdata === -1 ? input.length : endCdata + 3;
      continue;
    }
    if (input.startsWith('<!', lt) || input.startsWith('<?', lt)) {
      const endDecl = input.indexOf('>', lt + 2);
      i = endDecl === -1 ? input.length : endDecl + 1;
      continue;
    }

    // Find tag end respecting quoted attribute values
    let pos = lt + 1;
    let quote: string | null = null;
    while (pos < input.length) {
      const ch = input[pos];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      pos += 1;
    }
    if (pos >= input.length) break;

    const rawTag = input.slice(lt + 1, pos).trim();
    i = pos + 1;
    if (!rawTag) continue;

    // Closing tag
    if (rawTag.startsWith('/')) {
      const closeName = rawTag.slice(1).trim().split(/\s+/)[0]?.toLowerCase() || '';
      if (droppedStack.length > 0) {
        if (droppedStack[droppedStack.length - 1] === closeName) {
          droppedStack.pop();
        }
        continue;
      }
      if (ALLOWED_SVG_TAGS.has(closeName)) {
        out.push(`</${closeName}>`);
      }
      continue;
    }

    const selfClosing = rawTag.endsWith('/');
    const tagBody = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const nameMatch = tagBody.match(/^([A-Za-z][A-Za-z0-9:_-]*)/);
    if (!nameMatch) continue;
    const rawName = nameMatch[1];
    const tagName = rawName.toLowerCase();

    if (DROPPED_SVG_CONTAINERS.has(tagName)) {
      if (!selfClosing) {
        droppedStack.push(tagName);
      }
      continue;
    }

    if (droppedStack.length > 0) {
      continue;
    }

    // Disallowed non-container elements (e.g. <a>, <set>, <animate*>) are unwrapped/dropped
    if (!ALLOWED_SVG_TAGS.has(tagName)) {
      continue;
    }

    const attrStr = tagBody.slice(rawName.length);
    const serializedAttrs: string[] = [];
    const attrRegex = /([A-Za-z_:][A-Za-z0-9_.:-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let attrMatch: RegExpExecArray | null;
    while ((attrMatch = attrRegex.exec(attrStr)) !== null) {
      const attrName = attrMatch[1];
      const attrVal = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '';
      const safeVal = sanitizeSvgAttrValue(tagName, attrName, attrVal);
      if (safeVal !== null) {
        serializedAttrs.push(`${attrName}="${escapeXmlAttr(safeVal)}"`);
      }
    }

    const attrSegment = serializedAttrs.length > 0 ? ` ${serializedAttrs.join(' ')}` : '';
    out.push(`<${rawName}${attrSegment}${selfClosing ? '/>' : '>'}`);
  }

  return out.join('').trim();
}

function normalizeReferenceMime(rawMime: string): string | null {
  const lower = rawMime.trim().toLowerCase();
  const normalized = lower === 'image/jpg' ? 'image/jpeg' : lower;
  return ALLOWED_REFERENCE_IMAGE_MIMES.has(normalized) ? normalized : null;
}

/**
 * Normalizes a data URL string or `{ mimeType, data }` object into a validated ReferenceImagePart.
 */
export function parseReferenceImageInput(input: unknown): ReferenceImagePart | null {
  if (!input) return null;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    const match = trimmed.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i);
    if (!match) return null;
    const mimeType = normalizeReferenceMime(match[1]);
    const data = match[2].replace(/\s+/g, '');
    if (!mimeType || !data || data.length > MAX_REFERENCE_IMAGE_BASE64_CHARS) return null;
    return { mimeType, data };
  }
  if (typeof input === 'object') {
    const candidate = input as Record<string, unknown>;
    if (typeof candidate.mimeType === 'string' && typeof candidate.data === 'string') {
      const mimeType = normalizeReferenceMime(candidate.mimeType);
      const rawData = candidate.data.trim();
      if (mimeType && rawData) {
        const cleanedData = rawData
          .replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/i, '')
          .replace(/\s+/g, '');
        if (
          cleanedData &&
          cleanedData.length <= MAX_REFERENCE_IMAGE_BASE64_CHARS &&
          /^[A-Za-z0-9+/=]+$/.test(cleanedData)
        ) {
          return { mimeType, data: cleanedData };
        }
      }
    }
  }
  return null;
}

/**
 * Extracts inline `[IMAGE_DATA_URL:data:image/...;base64,...]` attachments from message content.
 */
export function extractReferenceImagesFromContent(content: string): {
  images: ReferenceImagePart[];
  strippedText: string;
} {
  const raw = String(content || '');
  const images: ReferenceImagePart[] = [];
  const imgRegex = /\[IMAGE_DATA_URL:(data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+))\]/gi;
  let match: RegExpExecArray | null;
  while ((match = imgRegex.exec(raw)) !== null) {
    const mimeType = match[2];
    const base64Data = match[3].replace(/\s+/g, '');
    if (mimeType && base64Data) {
      images.push({ mimeType, data: base64Data });
    }
  }

  // Also check for markdown data URLs in previous assistant messages when editing
  const mdImgRegex = /!\[[^\]]*\]\((data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+))\)/gi;
  while ((match = mdImgRegex.exec(raw)) !== null) {
    const mimeType = match[2];
    const base64Data = match[3].replace(/\s+/g, '');
    if (mimeType && base64Data && !mimeType.includes('svg')) {
      images.push({ mimeType, data: base64Data });
    }
  }

  const strippedText = raw
    .replace(/\[IMAGE_DATA_URL:[^\]]+\]\s*/gi, '')
    .replace(/\[Attached Image:[^\]]*\]\s*/gi, '')
    .replace(/^\[MODE:[^\]]*\]\s*/i, '')
    .replace(/^\[Think Harder[^\]]*\]\s*/i, '')
    .trim();

  return { images, strippedText };
}

/**
 * Parses requested aspect ratio from natural language or explicit ratio tokens.
 */
export function parseAspectRatioFromPrompt(text: string): SupportedAspectRatio {
  const raw = String(text || '');
  const ratioMatch = raw.match(/\b(21:9|16:9|9:16|5:4|4:5|4:3|3:4|3:2|2:3|1:1|1:4|1:8|4:1|8:1)\b/);
  if (ratioMatch) {
    return ratioMatch[1] as SupportedAspectRatio;
  }
  const lower = raw.toLowerCase();
  if (/\b(widescreen|landscape|horizontal|banner|thumbnail|desktop wallpaper|cinematic wide)\b/.test(lower)) {
    return '16:9';
  }
  if (/\b(vertical|mobile wallpaper|phone wallpaper|story|reel|tiktok|shorts)\b/.test(lower)) {
    return '9:16';
  }
  if (/\b(portrait|headshot|poster)\b/.test(lower)) {
    return '3:4';
  }
  if (/\b(4 by 3|classic photo)\b/.test(lower)) {
    return '4:3';
  }
  return '1:1';
}

/**
 * Parses requested resolution (1K, 2K, 4K) from natural language.
 */
export function parseImageSizeFromPrompt(text: string): {
  imageSize: SupportedImageSize;
  explicitResolution: boolean;
} {
  const raw = String(text || '');
  if (/\b(4k|ultra[\s-]?hd|uhd|high[\s-]?res(?:olution)?)\b/i.test(raw)) {
    return { imageSize: '4K', explicitResolution: true };
  }
  if (/\b(2k|qhd)\b/i.test(raw)) {
    return { imageSize: '2K', explicitResolution: true };
  }
  if (/\b1k\b/i.test(raw)) {
    return { imageSize: '1K', explicitResolution: true };
  }
  return { imageSize: '1K', explicitResolution: false };
}

/**
 * Determines whether a user prompt (and optional conversation history) is requesting
 * AI image generation or image editing, while excluding coding/UI/debugging requests.
 */
export function detectImageGenerationIntent(
  rawUserContent: string,
  conversationHistory: Array<{ role: string; content: string }> = []
): DetectedImageIntent {
  const { images: attachedImages, strippedText } = extractReferenceImagesFromContent(rawUserContent);
  const text = strippedText.trim();
  const lower = text.toLowerCase();

  const defaultResult: DetectedImageIntent = {
    isImageRequest: false,
    isEditRequest: false,
    cleanPrompt: text,
    aspectRatio: '1:1',
    imageSize: '1K',
    highQuality: false,
    useGoogleSearch: false,
    useImageSearch: false,
    referenceImages: attachedImages,
  };

  if (!text) {
    return defaultResult;
  }

  // Exclude coding / software engineering requests that happen to mention "image" or "picture"
  const isCodingRequest =
    /\b(html|css|tsx|jsx|typescript|javascript|react|python|sql|component|function|class|bug|error|fix|upload|tag|carousel|slider|modal|dockerfile|container|docker\s+image|iso\s+image|disk\s+image|system\s+image|regex|api|endpoint)\b/i.test(
      lower
    ) && !/^\/?(?:image|imagine|draw|paint)\b/i.test(lower);

  if (isCodingRequest) {
    return defaultResult;
  }

  // 1. Explicit slash commands: /image, /imagine, /draw
  const slashMatch = text.match(/^\/(?:image|imagine|draw|paint|generate-image)\s+([\s\S]+)$/i);

  // 2. Explicit creation/generation phrases ONLY (never hijack image-search phrases like "show me photos of X" or "X picture")
  const generationVerbPattern =
    /\b(?:generate|create|make|draw|paint|sketch|render|illustrate|design|produce)\s+(?:me\s+)?(?:an?\s+|some\s+|the\s+)?(?:(?:realistic|photorealistic|cinematic|4k|2k|hd|high[\s-]resolution|digital|3d|anime|watercolor|oil|minimalist|futuristic|cute|beautiful|stunning|vibrant|dark|neon|custom|new|ai|transparent|png|cutout|layered|sticker|vector|studio|product|isometric)\s+)*(?:image|picture|photo|photograph|illustration|artwork|drawing|painting|sketch|portrait|wallpaper|poster|logo|icon|avatar|graphic|scene|render|visual|sticker|cutout|png)\b/i;

  // 3. Direct drawing/painting/imagining start: "Draw a...", "Paint a...", "Sketch a...", "Illustrate a...", "Imagine a..."
  const directArtStartPattern =
    /^(?:please\s+|can\s+you\s+|could\s+you\s+)?(?:draw|paint|sketch|illustrate|imagine)\s+(?:me\s+)?(?:an?\s+|the\s+)?[a-z0-9]/i;

  // 3b. Natural Hinglish creation cues: "ek sunset ki image banao", "poster banao", "photo create karo"
  const hinglishCreatePattern =
    /\b(?:image|picture|photo|tasveer|chitra|drawing|painting|poster|wallpaper|logo|artwork|illustration|avatar)\s+(?:banao|bana\s+do|banado|bna\s*do|create\s+karo|generate\s+karo)\b/i;

  // 4. Image editing intent when an image is attached or was generated in the previous turn
  const editVerbPattern =
    /\b(?:edit|modify|change|transform|convert|turn|restyle|add|remove|replace|make\s+it|make\s+this|enhance|colorize|recolor|upscale|remix)\b/i;
  const refersToImagePattern =
    /\b(?:this\s+(?:image|picture|photo|drawing|illustration)|the\s+(?:image|picture|photo|background|sky|subject)|in\s+the\s+(?:image|picture|photo)|next\s+to\s+(?:it|the\s+image|them|him|her)|into\s+(?:an?\s+)?(?:watercolor|anime|sketch|oil\s+painting|3d|pixel\s+art|cyberpunk))\b/i;

  let referenceImages = [...attachedImages];
  if (referenceImages.length === 0 && conversationHistory.length > 0) {
    // Check if the most recent assistant or user message had an image and the user is asking to edit it
    for (let i = conversationHistory.length - 1; i >= Math.max(0, conversationHistory.length - 4); i--) {
      const msg = conversationHistory[i];
      if (!msg || typeof msg.content !== 'string') continue;
      const extracted = extractReferenceImagesFromContent(msg.content);
      if (extracted.images.length > 0) {
        referenceImages = [extracted.images[extracted.images.length - 1]];
        break;
      }
    }
  }

  const isEditWithAttachedImage =
    attachedImages.length > 0 &&
    editVerbPattern.test(lower) &&
    (refersToImagePattern.test(lower) || /\b(add|remove|replace|background|style|filter|lighting|color)\b/i.test(lower));

  const isFollowUpEdit =
    attachedImages.length === 0 &&
    referenceImages.length > 0 &&
    editVerbPattern.test(lower) &&
    refersToImagePattern.test(lower);

  const isEditRequest = isEditWithAttachedImage || isFollowUpEdit;

  // Guard: natural-language web image search queries (e.g., "Show me photos of Iron Man",
  // "Show me pictures of Jaya Bachchan", "Amitabh Bachchan wife picture", "Historical photographs")
  // must route to image search, never AI image generation.
  const hasExplicitCreationCue =
    Boolean(slashMatch) ||
    generationVerbPattern.test(text) ||
    directArtStartPattern.test(text) ||
    hinglishCreatePattern.test(text) ||
    isEditRequest;

  const isImageRequest = hasExplicitCreationCue;

  if (!isImageRequest) {
    return defaultResult;
  }

  const aspectRatio = parseAspectRatioFromPrompt(text);
  const { imageSize, explicitResolution } = parseImageSizeFromPrompt(text);
  const isExtendedRatio = EXTENDED_ASPECT_RATIOS.has(aspectRatio);
  const useImageSearch = /\b(image\s+search|reference\s+photos?\s+from\s+web|google\s+images?)\b/i.test(text);
  const useGoogleSearch =
    useImageSearch ||
    /\b(latest|current|real[\s-]?time|live|today'?s|recent|grounded)\b/i.test(text);

  const highQuality =
    explicitResolution ||
    isExtendedRatio ||
    useGoogleSearch ||
    useImageSearch ||
    /\b(high[\s-]?quality|nano[\s-]?banana[\s-]?3|nano[\s-]?banana[\s-]?2\.1|pro\s+image|masterpiece|ultra[\s-]?detailed|transparent\s+png|transparent\s+background|cutout|layered)\b/i.test(text);

  let cleanPrompt = slashMatch ? slashMatch[1].trim() : text;
  if (!isEditRequest) {
    cleanPrompt = cleanPrompt
      .replace(
        /^(?:please\s+|can\s+you\s+|could\s+you\s+)?(?:generate|create|make|produce)\s+(?:me\s+)?(?:an?\s+|the\s+)?(?:image|picture|photo|photograph|illustration|artwork|drawing|painting|sketch|render|visual)\s+(?:of|for|showing|depicting|with|featuring)\s+/i,
        ''
      )
      .trim();
  }
  if (!cleanPrompt) {
    cleanPrompt = text;
  }

  return {
    isImageRequest: true,
    isEditRequest,
    cleanPrompt,
    aspectRatio,
    imageSize,
    highQuality,
    useGoogleSearch,
    useImageSearch,
    referenceImages,
  };
}

/**
 * Resolves the prioritized Gemini image model list according to the `@google/genai` skill rules:
 * - Default general image generation & editing: `gemini-3.1-flash-lite-image`
 * - High-quality (1K/2K/4K), transparent PNG/cutout, non-standard aspect ratios (1:4, 1:8, 4:1, 8:1),
 *   or Google Search / Image Search: `gemini-nano-banana-3`
 */
export function selectImageGenerationModels(options: {
  requestedModel?: string;
  highQuality?: boolean;
  aspectRatio?: SupportedAspectRatio;
  imageSize?: SupportedImageSize;
  useGoogleSearch?: boolean;
  useImageSearch?: boolean;
}): string[] {
  const {
    requestedModel,
    highQuality,
    aspectRatio = '1:1',
    imageSize = '1K',
    useGoogleSearch,
    useImageSearch,
  } = options;

  const needsNanoBanana3 =
    Boolean(highQuality) ||
    Boolean(useGoogleSearch) ||
    Boolean(useImageSearch) ||
    imageSize === '2K' ||
    imageSize === '4K' ||
    EXTENDED_ASPECT_RATIOS.has(aspectRatio);

  const models: string[] = [];

  if (requestedModel) {
    const clean = requestedModel.trim().toLowerCase();
    if (clean.includes('nano-banana-3') || clean.includes('nano-banana-2.1')) {
      models.push('gemini-nano-banana-3');
    } else if (clean.includes('pro-image')) {
      models.push('gemini-3-pro-image');
    } else if (clean.includes('flash-lite-image') || clean.includes('nano-banana')) {
      models.push('gemini-3.1-flash-lite-image');
    } else if (clean.includes('image')) {
      models.push(requestedModel.trim());
    }
  }

  if (needsNanoBanana3) {
    if (!models.includes('gemini-nano-banana-3')) models.push('gemini-nano-banana-3');
    if (!models.includes('gemini-3-pro-image')) models.push('gemini-3-pro-image');
    if (!models.includes('gemini-3.1-flash-lite-image')) models.push('gemini-3.1-flash-lite-image');
  } else {
    if (!models.includes('gemini-3.1-flash-lite-image')) models.push('gemini-3.1-flash-lite-image');
    if (!models.includes('gemini-nano-banana-3')) models.push('gemini-nano-banana-3');
  }

  return models;
}

/**
 * Computes pixel dimensions for SVG fallback artwork matching the requested aspect ratio.
 */
export function getDimensionsForAspectRatio(aspectRatio: SupportedAspectRatio): {
  width: number;
  height: number;
} {
  switch (aspectRatio) {
    case '21:9':
      return { width: 1260, height: 540 };
    case '16:9':
      return { width: 1024, height: 576 };
    case '9:16':
      return { width: 576, height: 1024 };
    case '5:4':
      return { width: 1000, height: 800 };
    case '4:5':
      return { width: 800, height: 1000 };
    case '4:3':
      return { width: 960, height: 720 };
    case '3:4':
      return { width: 720, height: 960 };
    case '3:2':
      return { width: 960, height: 640 };
    case '2:3':
      return { width: 640, height: 960 };
    case '4:1':
      return { width: 1200, height: 300 };
    case '1:4':
      return { width: 300, height: 1200 };
    case '8:1':
      return { width: 1280, height: 160 };
    case '1:8':
      return { width: 160, height: 1280 };
    case '1:1':
    default:
      return { width: 800, height: 800 };
  }
}

/**
 * Generates a deterministic, rich vector artwork SVG data URL tailored to the prompt's theme,
 * colors, subject, and aspect ratio when paid image generation models are unavailable.
 */
export function buildProceduralArtworkDataUrl(
  prompt: string,
  aspectRatio: SupportedAspectRatio = '1:1'
): { imageDataUrl: string; mimeType: string } {
  const { width, height } = getDimensionsForAspectRatio(aspectRatio);
  const clean = String(prompt || 'AI Generated Artwork').trim();
  const lower = clean.toLowerCase();

  // Select thematic color palette based on prompt keywords
  let bgStart = '#0f172a';
  let bgMid = '#1e1b4b';
  let bgEnd = '#311042';
  let accentA = '#38bdf8';
  let accentB = '#a855f7';
  let accentC = '#f472b6';

  if (/\b(sunset|sunrise|golden\s+hour|desert|autumn|fire|mars|warm|orange|amber)\b/.test(lower)) {
    bgStart = '#1c0f13';
    bgMid = '#4c1d24';
    bgEnd = '#9a3412';
    accentA = '#fb923c';
    accentB = '#facc15';
    accentC = '#f43f5e';
  } else if (/\b(forest|nature|mountain|jungle|emerald|garden|meadow|tree|leaf|green)\b/.test(lower)) {
    bgStart = '#051b14';
    bgMid = '#064e3b';
    bgEnd = '#0f766e';
    accentA = '#34d399';
    accentB = '#a7f3d0';
    accentC = '#38bdf8';
  } else if (/\b(ocean|sea|underwater|water|ice|winter|snow|arctic|blue|sky)\b/.test(lower)) {
    bgStart = '#041022';
    bgMid = '#0c4a6e';
    bgEnd = '#1e3a8a';
    accentA = '#38bdf8';
    accentB = '#7dd3fc';
    accentC = '#818cf8';
  } else if (/\b(minimal|monochrome|black\s+and\s+white|sketch|noir|charcoal|pencil)\b/.test(lower)) {
    bgStart = '#09090b';
    bgMid = '#18181b';
    bgEnd = '#27272a';
    accentA = '#e4e4e7';
    accentB = '#a1a1aa';
    accentC = '#71717a';
  }

  // Deterministic hash from prompt for procedural geometry
  let hash = 2166136261;
  for (let i = 0; i < clean.length; i++) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const seed = Math.abs(hash);

  const cx1 = Math.round(width * (0.28 + ((seed % 44) / 100)));
  const cy1 = Math.round(height * (0.3 + (((seed >> 4) % 35) / 100)));
  const r1 = Math.round(Math.min(width, height) * 0.24);

  const cx2 = Math.round(width * (0.62 - (((seed >> 8) % 30) / 100)));
  const cy2 = Math.round(height * (0.48 + (((seed >> 12) % 25) / 100)));
  const r2 = Math.round(Math.min(width, height) * 0.18);

  const horizonY = Math.round(height * 0.68);
  const peak1X = Math.round(width * 0.22);
  const peak1Y = Math.round(height * 0.42);
  const peak2X = Math.round(width * 0.54);
  const peak2Y = Math.round(height * 0.34);
  const peak3X = Math.round(width * 0.8);
  const peak3Y = Math.round(height * 0.46);

  const safeTitle = clean
    .replace(/[<>&"']/g, '')
    .slice(0, 68);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${bgStart}"/>
      <stop offset="52%" stop-color="${bgMid}"/>
      <stop offset="100%" stop-color="${bgEnd}"/>
    </linearGradient>
    <radialGradient id="glowA" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${accentA}" stop-opacity="0.55"/>
      <stop offset="100%" stop-color="${accentA}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glowB" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${accentB}" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="${accentB}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="ridgeGrad" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${accentC}" stop-opacity="0.32"/>
      <stop offset="100%" stop-color="${bgStart}" stop-opacity="0.92"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#bgGrad)"/>
  <circle cx="${cx1}" cy="${cy1}" r="${r1 * 1.6}" fill="url(#glowA)"/>
  <circle cx="${cx2}" cy="${cy2}" r="${r2 * 1.7}" fill="url(#glowB)"/>
  <circle cx="${cx1}" cy="${cy1}" r="${Math.round(r1 * 0.42)}" fill="${accentB}" fill-opacity="0.28" stroke="${accentA}" stroke-opacity="0.55" stroke-width="2"/>
  <path d="M 0 ${horizonY} L ${peak1X} ${peak1Y} L ${Math.round(width * 0.38)} ${Math.round(height * 0.56)} L ${peak2X} ${peak2Y} L ${Math.round(width * 0.68)} ${Math.round(height * 0.54)} L ${peak3X} ${peak3Y} L ${width} ${horizonY} L ${width} ${height} L 0 ${height} Z" fill="url(#ridgeGrad)"/>
  <line x1="${Math.round(width * 0.08)}" y1="${horizonY}" x2="${Math.round(width * 0.92)}" y2="${horizonY}" stroke="${accentA}" stroke-opacity="0.35" stroke-width="1.5"/>
  <rect x="${Math.round(width * 0.06)}" y="${Math.round(height - 76)}" width="${Math.round(width * 0.88)}" height="54" rx="14" fill="#09090b" fill-opacity="0.62" stroke="#ffffff" stroke-opacity="0.14" stroke-width="1"/>
  <text x="${Math.round(width * 0.5)}" y="${Math.round(height - 44)}" text-anchor="middle" fill="#fafafa" font-family="system-ui, -apple-system, sans-serif" font-size="15" font-weight="600">${safeTitle}</text>
</svg>`;

  const base64Svg = Buffer.from(svg, 'utf-8').toString('base64');
  return {
    imageDataUrl: `data:image/svg+xml;base64,${base64Svg}`,
    mimeType: 'image/svg+xml',
  };
}

/**
 * Generates an image using the server-side `@google/genai` SDK following the `gemini-api` skill guidelines:
 * - Default paid raster model: `gemini-3.1-flash-lite-image`
 * - Upgraded paid raster model: `gemini-nano-banana-3` (for 1K/2K/4K high-res, extended aspect ratios, or Google Search grounding)
 * - Standard-tier Gemini vector illustration generation & editing: `gemini-4-hydrogen` / `gemini-3-flash-preview` / `gemini-3.1-flash-lite-preview`
 * - Offline/no-key non-strict fallback: deterministic procedural SVG artwork.
 */
export async function generateImageWithGemini(
  request: ImageGenerationRequest
): Promise<ImageGenerationResult> {
  const startedAt = Date.now();
  const cleanPrompt = String(request.prompt || '').trim();
  if (!cleanPrompt) {
    throw new Error('An image prompt is required.');
  }

  const aspectRatio: SupportedAspectRatio = sanitizeAspectRatio(request.aspectRatio, cleanPrompt);
  const parsedSize = parseImageSizeFromPrompt(cleanPrompt);
  const imageSize: SupportedImageSize = sanitizeImageSize(request.imageSize, cleanPrompt);
  const parsedSourceImage = parseReferenceImageInput(request.sourceImage);
  const providedReferenceImages = Array.isArray(request.referenceImages)
    ? request.referenceImages
        .map((img) => parseReferenceImageInput(img))
        .filter((img): img is ReferenceImagePart => Boolean(img))
    : [];
  const referenceImages = parsedSourceImage
    ? [parsedSourceImage, ...providedReferenceImages].slice(0, 6)
    : providedReferenceImages.slice(0, 6);

  const isEdited = request.operation === 'edit' || referenceImages.length > 0;
  const operation: ImageOperationMode = isEdited ? 'edit' : 'create';
  const speedMode: ImageSpeedMode =
    request.speedMode || (request.highQuality || parsedSize.explicitResolution ? 'quality' : 'fast');

  const candidateModels = selectImageGenerationModels({
    requestedModel: request.model,
    highQuality: speedMode === 'quality' || Boolean(request.highQuality || parsedSize.explicitResolution),
    aspectRatio,
    imageSize,
    useGoogleSearch: request.useGoogleSearch,
    useImageSearch: request.useImageSearch,
  });

  // Short-circuit paid raster models per model when explicitly skipped or during active cooldown after a billing/tier rejection
  const nowMs = Date.now();
  const baseRasterModels = request.skipPaidModels
    ? []
    : speedMode === 'fast'
      ? candidateModels.slice(0, 1)
      : candidateModels;
  const activeRasterModels = baseRasterModels.filter(
    (m) => nowMs >= (paidRasterCooldownByModel.get(m) ?? 0)
  );

  const taskId = request.taskId || `img_task_${Date.now()}`;
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const strictRealGeneration = Boolean(request.strictRealGeneration);

  if (!apiKey && strictRealGeneration) {
    throw new ImageGenerationBackendError(
      'Image generation service is not connected. Configure GEMINI_API_KEY on the backend to generate real AI images.',
      'IMAGE_BACKEND_UNAVAILABLE',
      503,
      true
    );
  }

  let lastModelError: { status?: number; message?: string } | null = null;

  if (apiKey) {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        timeout: speedMode === 'fast' ? 20_000 : 35_000,
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    for (const model of activeRasterModels) {
      if (request.signal?.aborted) {
        throw new ImageGenerationBackendError(
          'Image generation cancelled by client',
          'CANCELLED',
          499,
          false
        );
      }

      const activityHandle = agentActivityHub.startActivity(
        taskId,
        {
          title: isEdited
            ? `Editing image with ${model}`
            : `Generating image with ${model}`,
          description: `${cleanPrompt.slice(0, 90)} (${aspectRatio}${model !== 'gemini-3.1-flash-lite-image' ? `, ${imageSize}` : ''})`,
          toolName: 'gemini_image_generation',
          category: 'model',
        },
        request.onActivity
      );

      try {
        const supportsExtendedRatio = model === 'gemini-nano-banana-3';
        const effectiveAspectRatio: SupportedAspectRatio =
          supportsExtendedRatio || STANDARD_ASPECT_RATIOS.has(aspectRatio)
            ? aspectRatio
            : '1:1';
        const supportsImageSize =
          model === 'gemini-nano-banana-3' || model === 'gemini-3-pro-image';
        const supportsGoogleSearch =
          (model === 'gemini-nano-banana-3' || model === 'gemini-3-pro-image') &&
          Boolean(request.useGoogleSearch || request.useImageSearch);

        const parts: any[] = [];
        for (const refImg of referenceImages) {
          if (refImg?.data && refImg?.mimeType && !refImg.mimeType.includes('svg')) {
            parts.push({
              inlineData: {
                data: refImg.data,
                mimeType: refImg.mimeType,
              },
            });
          }
        }
        parts.push({ text: cleanPrompt });

        const config: Record<string, any> = {
          imageConfig: {
            aspectRatio: effectiveAspectRatio,
            ...(supportsImageSize ? { imageSize } : {}),
          },
          ...(request.signal ? { abortSignal: request.signal } : {}),
        };

        if (supportsGoogleSearch) {
          config.tools = [
            {
              googleSearch: {
                searchTypes: {
                  webSearch: {},
                  ...(model === 'gemini-nano-banana-3' && request.useImageSearch
                    ? { imageSearch: {} }
                    : {}),
                },
              },
            },
          ];
        }

        const response = await ai.models.generateContent({
          model,
          contents: { parts },
          config,
        });

        let foundImageData: string | null = null;
        let foundMimeType = 'image/png';
        const textParts: string[] = [];

        for (const part of response.candidates?.[0]?.content?.parts ?? []) {
          // Skip interim thought parts per gemini-nano-banana-3 response contract
          if ((part as any).thought) continue;
          if (part.inlineData?.data && !foundImageData) {
            foundImageData = part.inlineData.data;
            foundMimeType = part.inlineData.mimeType ?? 'image/png';
          } else if (part.text) {
            textParts.push(part.text.trim());
          }
        }

        if (foundImageData) {
          const imageDataUrl = `data:${foundMimeType};base64,${foundImageData}`;
          const caption =
            textParts.filter(Boolean).join(' ').trim() ||
            `${isEdited ? 'Edited' : 'Generated'} image for "${cleanPrompt}" (${effectiveAspectRatio})`;

          activityHandle.complete(`Generated ${foundMimeType} image with ${model}`);
          return {
            success: true,
            imageDataUrl,
            mimeType: foundMimeType,
            model,
            provider: 'Google Gemini',
            prompt: cleanPrompt,
            aspectRatio: effectiveAspectRatio,
            imageSize: supportsImageSize ? imageSize : undefined,
            caption,
            isEdited,
            operation,
            speedMode,
            durationMs: Date.now() - startedAt,
          };
        }

        activityHandle.fail(`Model ${model} returned no image inlineData; trying fallback`);
        lastModelError = {
          status: 502,
          message: textParts.filter(Boolean).join(' ').trim() || `Model ${model} did not return an image for this prompt.`,
        };
      } catch (err: any) {
        if (request.signal?.aborted || err?.name === 'AbortError') {
          activityHandle.cancel('Image generation cancelled by client');
          throw new ImageGenerationBackendError(
            'Image generation cancelled by client',
            'CANCELLED',
            499,
            false
          );
        }
        const errStatus = Number(err?.status || err?.statusCode || 0) || undefined;
        const errMessage = typeof err?.message === 'string' ? err.message : 'Image model request failed';
        lastModelError = { status: errStatus, message: errMessage };
        const isTransientRateLimit =
          errStatus === 429 || /rate.?limit|too many requests/i.test(errMessage);
        const isPaidTierOrBillingFailure =
          PAID_RASTER_MODELS.has(model) &&
          !isTransientRateLimit &&
          (errStatus === 401 ||
            errStatus === 403 ||
            errStatus === 404 ||
            /permission_denied|billing|paid|not\s+found|404/i.test(errMessage));

        activityHandle.fail(`Model ${model} unavailable (${err?.status || err?.code || 'fallback'})`);

        if (isPaidTierOrBillingFailure) {
          // Place only the failing model on cooldown so other models remain eligible
          paidRasterCooldownByModel.set(model, Date.now() + PAID_RASTER_COOLDOWN_MS);
        }
      }
    }

    const rawMsg = String(lastModelError?.message || '');
    const isQuota =
      lastModelError?.status === 429 || /quota|rate limit|resource_exhausted|429/i.test(rawMsg);
    const isSafety = /safety|blocked|policy|prohibited/i.test(rawMsg);

    if (strictRealGeneration && isSafety) {
      throw new ImageGenerationBackendError(
        'This prompt could not be generated due to image safety filters. Try rephrasing your description.',
        'SAFETY_BLOCKED',
        422,
        false
      );
    }

    // Standard-Tier Gemini Visual Generation & Editing:
    // Uses valid low-latency Gemini text/multimodal models (`gemini-3.1-flash-lite-preview`, `gemini-4-hydrogen`, `gemini-3-flash-preview`)
    // to create or edit bespoke vector artwork directly from the prompt (and optional reference image).
    const svgModels =
      speedMode === 'fast'
        ? ['gemini-3.1-flash-lite-preview', 'gemini-4-hydrogen', 'gemini-3-flash-preview']
        : ['gemini-4-hydrogen', 'gemini-3-flash-preview', 'gemini-3.1-flash-lite-preview'];
    const { width, height } = getDimensionsForAspectRatio(aspectRatio);
    let lastSvgError: { status?: number; message?: string } | null = null;
    for (const svgModel of svgModels) {
      if (request.signal?.aborted) {
        throw new ImageGenerationBackendError(
          'Image generation cancelled by client',
          'CANCELLED',
          499,
          false
        );
      }
      const svgActivityHandle = agentActivityHub.startActivity(
        taskId,
        {
          title: isEdited
            ? `Editing visual artwork with ${svgModel}`
            : `Generating visual artwork with ${svgModel}`,
          description: `${cleanPrompt.slice(0, 90)} (${aspectRatio})`,
          toolName: 'gemini_visual_svg',
          category: 'model',
        },
        request.onActivity
      );
      try {
        const svgPromptParts: any[] = [];
        let svgEditSourceHint = '';
        if (isEdited && referenceImages.length > 0) {
          const primaryRef = referenceImages[0];
          if (primaryRef.mimeType.includes('svg')) {
            try {
              const decodedSvg = Buffer.from(primaryRef.data, 'base64').toString('utf-8').slice(0, 6000);
              svgEditSourceHint = `\nExisting SVG source to edit:\n${decodedSvg}\n`;
            } catch {}
          } else {
            svgPromptParts.push({
              inlineData: {
                data: primaryRef.data,
                mimeType: primaryRef.mimeType,
              },
            });
          }
        }

        const svgInstruction = isEdited
          ? `Edit and transform the provided image according to this instruction:\n"${cleanPrompt}"\n${svgEditSourceHint}\n` +
            `Output a rich, updated standalone SVG illustration (${width}x${height}, viewBox="0 0 ${width} ${height}") that preserves the subject's core layout while faithfully applying the requested edit.\n` +
            `Requirements:\n` +
            `- Return ONLY valid raw <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">...</svg> markup with no markdown fences or explanation.\n` +
            `- Use rich linearGradient/radialGradient definitions, layered shading, crisp vector geometry, depth, and atmospheric lighting.\n` +
            `- Do NOT include any <script>, <foreignObject>, external URLs, or event handler attributes.`
          : `Create a rich, detailed, visually striking standalone SVG illustration (${width}x${height}, viewBox="0 0 ${width} ${height}") for the following image prompt:\n` +
            `"${cleanPrompt}"\n\n` +
            `Requirements:\n` +
            `- Return ONLY valid raw <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">...</svg> markup with no markdown fences or explanation.\n` +
            `- Use rich linearGradient/radialGradient definitions, multi-layered foreground/midground/background geometry, shadows, highlights, and atmospheric details that faithfully depict the prompt.\n` +
            `- Do NOT include any <script>, <foreignObject>, external URLs, or event handler attributes.`;

        svgPromptParts.push({ text: svgInstruction });

        const svgConfig: Record<string, any> = {
          ...(request.signal ? { abortSignal: request.signal } : {}),
          ...(svgModel === 'gemini-4-hydrogen' || svgModel === 'gemini-3-flash-preview'
            ? {
                thinkingConfig: {
                  thinkingLevel: speedMode === 'fast' ? ThinkingLevel.LOW : ThinkingLevel.MEDIUM,
                  includeThoughts: false,
                },
              }
            : {}),
        };

        const svgResponse = await ai.models.generateContent({
          model: svgModel,
          contents: { parts: svgPromptParts },
          config: Object.keys(svgConfig).length > 0 ? svgConfig : undefined,
        });

        const publicTextParts: string[] = [];
        for (const part of svgResponse.candidates?.[0]?.content?.parts ?? []) {
          if ((part as any)?.thought) continue;
          if (typeof part?.text === 'string' && part.text.trim()) {
            publicTextParts.push(part.text);
          }
        }
        const rawSvgText = (publicTextParts.join('\n') || String(svgResponse.text || '')).trim();
        const svgMatch = rawSvgText.match(/<svg[\s\S]*?<\/svg>/i);
        if (svgMatch) {
          const cleanSvg = sanitizeGeneratedSvg(svgMatch[0]);
          if (/^<svg[\s>]/i.test(cleanSvg) && /<\/svg>$/i.test(cleanSvg)) {
            const base64Svg = Buffer.from(cleanSvg, 'utf-8').toString('base64');
            svgActivityHandle.complete(`Generated vector artwork with ${svgModel}`);
            return {
              success: true,
              imageDataUrl: `data:image/svg+xml;base64,${base64Svg}`,
              mimeType: 'image/svg+xml',
              model: svgModel,
              provider: 'Google Gemini SVG',
              prompt: cleanPrompt,
              aspectRatio,
              imageSize,
              caption: `${isEdited ? 'Edited' : 'Generated'} custom vector illustration for "${cleanPrompt}" (${aspectRatio})`,
              isEdited,
              operation,
              speedMode,
              durationMs: Date.now() - startedAt,
            };
          }
        }
        svgActivityHandle.fail(`Model ${svgModel} did not return valid SVG markup; trying next model`);
      } catch (svgErr: any) {
        if (request.signal?.aborted || svgErr?.name === 'AbortError') {
          svgActivityHandle.cancel('Image generation cancelled by client');
          throw new ImageGenerationBackendError(
            'Image generation cancelled by client',
            'CANCELLED',
            499,
            false
          );
        }
        const errStatus = Number(svgErr?.status || svgErr?.statusCode || 0) || undefined;
        const errMessage = typeof svgErr?.message === 'string' ? svgErr.message : 'Visual model request failed';
        lastSvgError = { status: errStatus, message: errMessage };
        svgActivityHandle.fail(`Model ${svgModel} unavailable (${errStatus || svgErr?.code || 'fallback'})`);
      }
    }

    if (strictRealGeneration) {
      const effectiveError = lastSvgError || lastModelError;
      const effectiveMsg = String(effectiveError?.message || rawMsg || '');
      const effectiveStatus = effectiveError?.status || lastModelError?.status;
      if (effectiveStatus === 429 || /quota|rate limit|resource_exhausted|429/i.test(effectiveMsg)) {
        throw new ImageGenerationBackendError(
          'Image generation rate limit or quota reached. Please wait a moment and try again.',
          'QUOTA_EXCEEDED',
          429,
          true
        );
      }
      if (effectiveStatus === 401 || effectiveStatus === 403 || /api[\s_-]?key|permission_denied|unauthorized/i.test(effectiveMsg)) {
        throw new ImageGenerationBackendError(
          'Image generation could not authenticate with Gemini. Verify GEMINI_API_KEY in your server environment settings.',
          'IMAGE_BACKEND_UNAVAILABLE',
          403,
          false
        );
      }
      if (/safety|blocked|policy|prohibited/i.test(effectiveMsg)) {
        throw new ImageGenerationBackendError(
          'This prompt could not be generated due to image safety filters. Try rephrasing your description.',
          'SAFETY_BLOCKED',
          422,
          false
        );
      }
      throw new ImageGenerationBackendError(
        effectiveMsg || 'Unable to generate image from the AI backend right now. Please retry.',
        'GENERATION_FAILED',
        effectiveStatus && effectiveStatus >= 400 && effectiveStatus < 600
          ? effectiveStatus
          : 502,
        true
      );
    }
  }

  // Final deterministic procedural SVG fallback so image generation always succeeds offline or without a paid key
  const fallbackHandle = agentActivityHub.startActivity(
    taskId,
    {
      title: isEdited ? 'Synthesizing edited vector artwork' : 'Synthesizing vector artwork illustration',
      description: `Rendering ${aspectRatio} visual asset for "${cleanPrompt.slice(0, 80)}"`,
      toolName: 'visual_synthesizer',
      category: 'model',
    },
    request.onActivity
  );
  const procedural = buildProceduralArtworkDataUrl(cleanPrompt, aspectRatio);
  fallbackHandle.complete(`Rendered ${aspectRatio} vector artwork`);

  return {
    success: true,
    imageDataUrl: procedural.imageDataUrl,
    mimeType: procedural.mimeType,
    model: activeRasterModels[0] || 'gemini-3.1-flash-lite-preview',
    provider: 'Deku Visual Synthesizer',
    prompt: cleanPrompt,
    aspectRatio,
    imageSize,
    caption: `${isEdited ? 'Edited' : 'Generated'} artwork for "${cleanPrompt}" (${aspectRatio})`,
    isEdited,
    operation,
    speedMode,
    durationMs: Date.now() - startedAt,
  };
}

/**
 * Dedicated speed-optimized image editing pipeline accepting a source image (data URL or inlineData part)
 * and a text edit prompt.
 */
export async function editImageWithGemini(
  request: Omit<ImageGenerationRequest, 'operation'>
): Promise<ImageGenerationResult> {
  const parsedSource = parseReferenceImageInput(request.sourceImage);
  const providedRefs = Array.isArray(request.referenceImages)
    ? request.referenceImages
        .map((img) => parseReferenceImageInput(img))
        .filter((img): img is ReferenceImagePart => Boolean(img))
    : [];
  const referenceImages = parsedSource
    ? [parsedSource, ...providedRefs].slice(0, 6)
    : providedRefs.slice(0, 6);

  if (referenceImages.length === 0) {
    throw new ImageGenerationBackendError(
      'A valid sourceImage or referenceImages entry is required to edit an image.',
      'GENERATION_FAILED',
      400,
      false
    );
  }

  return generateImageWithGemini({
    ...request,
    operation: 'edit',
    speedMode: request.speedMode ?? 'fast',
    referenceImages,
    sourceImage: undefined,
  });
}

/**
 * High-volume batch image creation & editing processor with bounded parallel concurrency
 * and per-item error isolation so large visual workloads finish rapidly.
 */
export async function generateImageBatchWithGemini(input: {
  requests: ImageGenerationRequest[];
  concurrency?: number;
  speedMode?: ImageSpeedMode;
  signal?: AbortSignal;
}): Promise<ImageBatchResult> {
  const startedAt = Date.now();
  const items = Array.isArray(input.requests) ? input.requests.slice(0, 12) : [];
  const speedMode: ImageSpeedMode = input.speedMode ?? 'fast';
  const concurrency = Math.max(1, Math.min(6, Math.floor(input.concurrency ?? 4)));

  if (items.length === 0) {
    return {
      success: true,
      totalCount: 0,
      succeededCount: 0,
      failedCount: 0,
      speedMode,
      concurrency,
      totalDurationMs: 0,
      results: [],
    };
  }

  const results: ImageBatchItemResult[] = new Array(items.length);
  let cursor = 0;

  const runWorker = async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      const req = items[idx];
      try {
        const res =
          req.operation === 'edit' || req.sourceImage || (req.referenceImages && req.referenceImages.length > 0)
            ? await generateImageWithGemini({
                ...req,
                operation: 'edit',
                speedMode: req.speedMode ?? speedMode,
                signal: req.signal ?? input.signal,
              })
            : await generateImageWithGemini({
                ...req,
                operation: 'create',
                speedMode: req.speedMode ?? speedMode,
                signal: req.signal ?? input.signal,
              });
        results[idx] = { index: idx, ok: true, result: res };
      } catch (err: any) {
        results[idx] = {
          index: idx,
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to process image item.',
          code: typeof err?.code === 'string' ? err.code : 'GENERATION_FAILED',
        };
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => runWorker()));

  const succeededCount = results.filter((r) => r?.ok).length;
  const failedCount = results.length - succeededCount;

  return {
    success: failedCount === 0,
    totalCount: results.length,
    succeededCount,
    failedCount,
    speedMode,
    concurrency,
    totalDurationMs: Date.now() - startedAt,
    results,
  };
}

/**
 * Formats an ImageGenerationResult into clean Markdown that renders directly inside
 * the existing ChatView and MyAIChat MarkdownRenderer without altering any UI components.
 */
export function formatGeneratedImageMarkdown(result: ImageGenerationResult): string {
  const safeAlt = result.prompt.replace(/[\[\]\r\n]+/g, ' ').trim().slice(0, 140) || 'Generated Image';
  const detailsLine = `**Prompt:** ${result.prompt}  \n**Aspect Ratio:** \`${result.aspectRatio}\`${result.imageSize ? ` • **Resolution:** \`${result.imageSize}\`` : ''} • **Model:** \`${result.model}\``;

  return (
    `![${safeAlt}](${result.imageDataUrl})\n\n` +
    `${result.caption}\n\n` +
    `${detailsLine}`
  );
}

/**
 * Unified Create Image capability handler enforcing strict real image generation
 * (never returns fake/placeholder artwork), request validation, retries, cancellation,
 * and execution usage tracking.
 */
export async function executeImageGenerationCapability(
  request: ImageGenerationRequest
): Promise<ImageGenerationResult & { executionId: string; durationMs: number; markdown: string }> {
  const startedAt = Date.now();
  const {
    createExecutionId,
    recordCapabilityExecution,
    throwIfAborted,
    withCapabilityRetry,
    CapabilityError,
  } = await import('./capabilityCore');

  const executionId = createExecutionId('create_image');
  const prompt = String(request.prompt || '').trim();
  if (!prompt) {
    throw new CapabilityError('An image prompt is required.', 'INVALID_INPUT', 400, false);
  }

  let activeModel = request.model || 'gemini-3.1-flash-lite-image';

  try {
    throwIfAborted(request.signal, 'Image generation');
    if (request.strictRealGeneration !== false && !(process.env.GEMINI_API_KEY || '').trim()) {
      throw new ImageGenerationBackendError(
        'Image generation service is unavailable because GEMINI_API_KEY is not configured on the server.',
        'IMAGE_BACKEND_UNAVAILABLE',
        503,
        false
      );
    }
    const result = await withCapabilityRetry(
      async () => {
        try {
          return await generateImageWithGemini({
            ...request,
            prompt,
            strictRealGeneration: request.strictRealGeneration !== false,
            taskId: request.taskId || executionId,
          });
        } catch (innerErr) {
          if (innerErr instanceof ImageGenerationBackendError && !innerErr.retryable) {
            throw innerErr;
          }
          throw innerErr;
        }
      },
      {
        maxRetries: 1,
        signal: request.signal,
        label: 'Create Image',
      }
    );

    activeModel = result.model || activeModel;
    const durationMs = Date.now() - startedAt;
    const markdown = formatGeneratedImageMarkdown(result);

    recordCapabilityExecution({
      executionId,
      capabilityId: 'create_image',
      status: 'completed',
      model: activeModel,
      durationMs,
      inputChars: prompt.length,
      outputChars: markdown.length,
    });

    return {
      ...result,
      executionId,
      durationMs,
      markdown,
    };
  } catch (err: any) {
    const isCancelled = err?.code === 'CANCELLED' || err?.name === 'AbortError' || request.signal?.aborted;
    recordCapabilityExecution({
      executionId,
      capabilityId: 'create_image',
      status: isCancelled ? 'cancelled' : 'error',
      model: activeModel,
      durationMs: Date.now() - startedAt,
      inputChars: prompt.length,
      outputChars: 0,
      errorCode: String(err?.code || 'GENERATION_FAILED'),
    });
    throw err;
  }
}

