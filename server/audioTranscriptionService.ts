import { GoogleGenAI } from '@google/genai';

export const TRANSCRIPTION_MODEL = 'gemini-3.5-transcribe';
export const MAX_TRANSCRIPTION_BODY_BYTES = 6 * 1024 * 1024;
export const MAX_AUDIO_BASE64_LENGTH = 5_800_000;

export const ALLOWED_AUDIO_MIME_TYPES = new Set<string>([
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/webm',
  'audio/mp3',
  'audio/mpeg',
  'audio/ogg',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/flac',
  'audio/aac',
]);

export interface ValidatedTranscriptionInput {
  audioBase64: string;
  mimeType: string;
  language?: string;
  previousContext?: string;
  sourceLabel?: string;
}

export type TranscriptionValidationResult =
  | { ok: true; data: ValidatedTranscriptionInput }
  | { ok: false; error: string; code: string; status: number };

export interface TranscriptionResult {
  text: string;
  model: string;
  durationMs: number;
}

export class AudioTranscriptionError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = 'AudioTranscriptionError';
    this.code = code;
    this.status = status;
  }
}

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const SILENCE_SENTINEL_RE = /^(\s*\[?\s*(silence|no speech|inaudible|background noise|music|blank_audio|empty)\s*\]?\s*|\(\s*(silence|no speech|inaudible|music)\s*\)|\.+)$/i;

export function normalizeAudioMimeType(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const base = raw.split(';')[0]?.trim().toLowerCase() || '';
  if (!ALLOWED_AUDIO_MIME_TYPES.has(base)) {
    return null;
  }
  if (base === 'audio/x-wav' || base === 'audio/wave') {
    return 'audio/wav';
  }
  if (base === 'audio/m4a' || base === 'audio/x-m4a') {
    return 'audio/mp4';
  }
  if (base === 'audio/mp3') {
    return 'audio/mpeg';
  }
  return base;
}

function sanitizeOptionalText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return undefined;
  return cleaned.slice(0, maxLength);
}

export function validateTranscriptionPayload(body: unknown): TranscriptionValidationResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Expected a JSON object payload.', code: 'INVALID_PAYLOAD', status: 400 };
  }

  const record = body as Record<string, unknown>;
  const rawBase64 = typeof record.audioBase64 === 'string' ? record.audioBase64.replace(/\s+/g, '') : '';
  if (!rawBase64 || rawBase64.length < 16) {
    return { ok: false, error: 'Audio data is required for transcription.', code: 'MISSING_AUDIO', status: 400 };
  }
  if (rawBase64.length > MAX_AUDIO_BASE64_LENGTH) {
    return {
      ok: false,
      error: 'Audio clip exceeds the maximum allowed size for live transcription.',
      code: 'PAYLOAD_TOO_LARGE',
      status: 413,
    };
  }
  if (rawBase64.length % 4 !== 0 || !BASE64_PATTERN.test(rawBase64)) {
    return { ok: false, error: 'Audio payload must be valid base64.', code: 'INVALID_BASE64', status: 400 };
  }

  const mimeType = normalizeAudioMimeType(record.mimeType);
  if (!mimeType) {
    return {
      ok: false,
      error: 'Unsupported audio MIME type. Use WAV, WebM, MP3, OGG, MP4/M4A, FLAC, or AAC.',
      code: 'UNSUPPORTED_MIME_TYPE',
      status: 415,
    };
  }

  const rawLanguage = sanitizeOptionalText(record.language, 40);
  const language = rawLanguage && rawLanguage.toLowerCase() !== 'auto'
    ? rawLanguage.replace(/[^a-zA-Z0-9\s\-()]/g, '').trim().slice(0, 40) || undefined
    : undefined;

  const previousContext = sanitizeOptionalText(record.previousContext, 280);
  const sourceLabel = sanitizeOptionalText(record.sourceLabel, 40);

  return {
    ok: true,
    data: {
      audioBase64: rawBase64,
      mimeType,
      language,
      previousContext,
      sourceLabel,
    },
  };
}

export function cleanTranscriptOutput(rawText: string | undefined | null): string {
  if (!rawText) return '';
  let cleaned = rawText.replace(/\r\n/g, '\n').trim();
  if (!cleaned) return '';

  // Remove accidental wrapping code fences or quotes (only if no internal matching quotes exist)
  cleaned = cleaned.replace(/^```(?:\w+)?\n?/i, '').replace(/\n?```$/i, '').trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"') && cleaned.length >= 2 && !cleaned.slice(1, -1).includes('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'") && cleaned.length >= 2 && !cleaned.slice(1, -1).includes("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }

  if (!cleaned || SILENCE_SENTINEL_RE.test(cleaned)) {
    return '';
  }

  return cleaned.replace(/[ \t]{2,}/g, ' ').trim();
}

function buildTranscriptionPrompt(input: ValidatedTranscriptionInput): string {
  const instructions: string[] = [
    'Transcribe the spoken speech in this audio clip accurately and verbatim with proper punctuation and capitalization.',
    'Return ONLY the transcribed speech text with no preamble, no labels, no timestamps, and no commentary.',
    'If the clip contains only silence, static, or non-speech background noise, return an empty response.',
  ];

  if (input.language) {
    instructions.push(`Primary spoken language hint: ${input.language}.`);
  }

  if (input.previousContext) {
    instructions.push(
      `Previous live transcript tail for spelling and sentence continuity only (do NOT repeat it unless spoken again in this clip): "${input.previousContext}"`,
    );
  }

  return instructions.join(' ');
}

function getServerGeminiApiKey(): string | undefined {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === 'your_gemini_api_key_here') return undefined;
  return key;
}

const TRANSCRIPTION_TIMEOUT_MS = 20_000;

export async function transcribeAudioChunk(
  input: ValidatedTranscriptionInput,
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<TranscriptionResult> {
  const apiKey = getServerGeminiApiKey();
  if (!apiKey) {
    throw new AudioTranscriptionError(
      'Live transcription is unavailable because GEMINI_API_KEY is not configured on the server.',
      'API_KEY_MISSING',
      503,
    );
  }

  const startedAt = Date.now();
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const controller = new AbortController();
  const onParentAbort = () => {
    if (!controller.signal.aborted) {
      controller.abort(options.signal?.reason || new DOMException('Cancelled by caller', 'AbortError'));
    }
  };
  if (options.signal) {
    if (options.signal.aborted) {
      onParentAbort();
    } else {
      options.signal.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  const timer = setTimeout(() => {
    if (!controller.signal.aborted) {
      controller.abort(new DOMException('Audio transcription timed out', 'TimeoutError'));
    }
  }, Math.max(1000, options.timeoutMs ?? TRANSCRIPTION_TIMEOUT_MS));

  try {
    const response = await ai.models.generateContent({
      model: TRANSCRIPTION_MODEL,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: input.mimeType,
              data: input.audioBase64,
            },
          },
          {
            text: buildTranscriptionPrompt(input),
          },
        ],
      },
      config: {
        abortSignal: controller.signal,
      },
    });

    const text = cleanTranscriptOutput(response.text);
    return {
      text,
      model: TRANSCRIPTION_MODEL,
      durationMs: Date.now() - startedAt,
    };
  } catch (error: any) {
    if (options.signal?.aborted) {
      throw new AudioTranscriptionError(
        'Audio transcription was cancelled.',
        'TRANSCRIPTION_FAILED',
        499,
      );
    }
    if (error?.name === 'TimeoutError' || controller.signal.aborted) {
      throw new AudioTranscriptionError(
        'Audio transcription timed out. Please try a shorter clip.',
        'TRANSCRIPTION_FAILED',
        504,
      );
    }
    const status = Number(error?.status || error?.statusCode || 0);
    const rawMessage = typeof error?.message === 'string' ? error.message : '';
    const lower = rawMessage.toLowerCase();

    if (status === 429 || lower.includes('quota') || lower.includes('rate limit') || lower.includes('resource_exhausted')) {
      throw new AudioTranscriptionError(
        'Transcription rate limit reached. Please pause briefly and try again.',
        'RATE_LIMITED',
        429,
      );
    }

    if (status === 401 || status === 403 || lower.includes('api key') || lower.includes('permission denied')) {
      throw new AudioTranscriptionError(
        'Server transcription credentials were rejected. Check the configured Gemini API key.',
        'API_KEY_INVALID',
        403,
      );
    }

    throw new AudioTranscriptionError(
      'Audio transcription failed upstream. Please try again.',
      'TRANSCRIPTION_FAILED',
      status >= 400 && status < 600 ? status : 502,
    );
  } finally {
    clearTimeout(timer);
    if (options.signal) {
      options.signal.removeEventListener('abort', onParentAbort);
    }
  }
}
