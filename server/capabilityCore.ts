import { GoogleGenAI, ThinkingLevel } from '@google/genai';

export type CapabilityId =
  | 'create_image'
  | 'sketch'
  | 'thinking'
  | 'deep_research'
  | 'study'
  | 'game_studio';

export type CapabilityExecutionStatus = 'completed' | 'error' | 'cancelled';

export interface CapabilityProgressEvent {
  capabilityId: CapabilityId;
  stage: string;
  label: string;
  detail?: string;
  progress?: number;
  timestamp: string;
}

export interface CapabilityExecutionRecord {
  executionId: string;
  capabilityId: CapabilityId;
  status: CapabilityExecutionStatus;
  model: string;
  durationMs: number;
  inputChars: number;
  outputChars: number;
  estimatedTokens: number;
  timestamp: string;
  errorCode?: string;
}

export interface CapabilityUsageAggregate {
  capabilityId: CapabilityId;
  totalExecutions: number;
  successCount: number;
  errorCount: number;
  cancelledCount: number;
  averageDurationMs: number;
  totalEstimatedTokens: number;
  lastExecutedAt: string | null;
  lastModel: string | null;
}

export type CapabilityErrorCode =
  | 'AI_BACKEND_NOT_CONFIGURED'
  | 'INVALID_INPUT'
  | 'RATE_LIMITED'
  | 'SAFETY_BLOCKED'
  | 'CANCELLED'
  | 'UPSTREAM_ERROR'
  | 'NO_SOURCE_CONTENT';

export class CapabilityError extends Error {
  public readonly code: CapabilityErrorCode;
  public readonly httpStatus: number;
  public readonly retryable: boolean;

  constructor(
    message: string,
    code: CapabilityErrorCode = 'UPSTREAM_ERROR',
    httpStatus = 502,
    retryable = true
  ) {
    super(message);
    this.name = 'CapabilityError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.retryable = retryable;
  }
}

export const CAPABILITY_PRIMARY_MODEL = 'gemini-4-hydrogen';
export const CAPABILITY_FALLBACK_MODELS = [
  'gemini-3-flash-preview',
  'gemini-3.1-flash-lite-preview',
] as const;

export const ALL_CAPABILITY_IDS: readonly CapabilityId[] = [
  'create_image',
  'sketch',
  'thinking',
  'deep_research',
  'study',
  'game_studio',
] as const;

const executionHistory: CapabilityExecutionRecord[] = [];
const MAX_EXECUTION_HISTORY = 200;

export function isGeminiBackendConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
}

/**
 * Returns an authenticated server-side @google/genai client.
 * Never falls back to hardcoded keys or simulated outputs.
 */
export function getCapabilityGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new CapabilityError(
      'Deku AI backend is not configured (GEMINI_API_KEY is missing on the server). Configure GEMINI_API_KEY in your environment variables.',
      'AI_BACKEND_NOT_CONFIGURED',
      503,
      false
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export function createExecutionId(capabilityId: CapabilityId): string {
  return `cap_${capabilityId}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function throwIfAborted(signal?: AbortSignal, capabilityLabel = 'Operation'): void {
  if (signal?.aborted) {
    throw new CapabilityError(`${capabilityLabel} was cancelled.`, 'CANCELLED', 499, false);
  }
}

export function classifyCapabilityError(
  err: unknown,
  fallbackMessage = 'AI capability request failed.',
  signal?: AbortSignal
): CapabilityError {
  if (err instanceof CapabilityError) {
    return err;
  }
  const anyErr = err as any;
  const name = String(anyErr?.name || '');
  const message = String(anyErr?.message || fallbackMessage).trim() || fallbackMessage;
  const status = Number(anyErr?.status || anyErr?.statusCode || 0);

  if (name === 'AbortError' || signal?.aborted) {
    return new CapabilityError('Request was cancelled.', 'CANCELLED', 499, false);
  }
  if (status === 429 || /quota|rate.?limit|resource_exhausted|429/i.test(message)) {
    return new CapabilityError(
      'AI service rate limit or quota reached. Please wait a moment and retry.',
      'RATE_LIMITED',
      429,
      true
    );
  }
  if (/safety|blocked|prohibited|policy/i.test(message)) {
    return new CapabilityError(
      'This request could not be completed due to safety filters. Try rephrasing your prompt.',
      'SAFETY_BLOCKED',
      422,
      false
    );
  }
  if (status === 400 || /invalid_argument|bad request/i.test(message)) {
    return new CapabilityError(message, 'INVALID_INPUT', 400, false);
  }
  return new CapabilityError(
    message,
    'UPSTREAM_ERROR',
    status >= 400 && status < 600 ? status : 502,
    true
  );
}

/**
 * Executes an async operation with exponential backoff retries for retryable upstream errors
 * while honoring AbortSignal cancellation immediately.
 */
export async function withCapabilityRetry<T>(
  operation: (attempt: number) => Promise<T>,
  options: {
    maxRetries?: number;
    baseDelayMs?: number;
    signal?: AbortSignal;
    label?: string;
  } = {}
): Promise<T> {
  const maxRetries = Math.max(0, Math.min(3, options.maxRetries ?? 2));
  const baseDelayMs = options.baseDelayMs ?? 650;
  let lastError: CapabilityError | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    throwIfAborted(options.signal, options.label || 'AI capability');
    try {
      return await operation(attempt);
    } catch (err: any) {
      if (err && typeof err === 'object' && err.retryable === false && typeof err.httpStatus === 'number' && typeof err.code === 'string') {
        throw err;
      }
      const classified = classifyCapabilityError(err, `${options.label || 'AI capability'} failed.`, options.signal);
      lastError = classified;
      if (!classified.retryable || attempt >= maxRetries || options.signal?.aborted) {
        throw classified;
      }
      const delayMs = baseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 200);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          options.signal?.removeEventListener('abort', onAbort);
          resolve();
        }, delayMs);
        const onAbort = () => {
          clearTimeout(timer);
          reject(new CapabilityError(`${options.label || 'AI capability'} was cancelled.`, 'CANCELLED', 499, false));
        };
        options.signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
  }

  throw lastError || new CapabilityError('AI capability failed after retries.', 'UPSTREAM_ERROR', 502, true);
}

/**
 * Safely builds model config without passing deprecated sampling parameters
 * (`temperature`, `topP`, `topK`, `thinkingBudget`) to Gemini 4 models.
 */
export function buildGeminiCapabilityConfig(options: {
  model: string;
  systemInstruction?: string;
  thinkingLevel?: 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH';
  useGoogleSearch?: boolean;
  responseMimeType?: string;
  maxOutputTokens?: number;
}): Record<string, any> {
  const config: Record<string, any> = {};
  const isGemini4 = options.model.startsWith('gemini-4');

  if (options.systemInstruction) {
    config.systemInstruction = options.systemInstruction;
  }
  if (options.responseMimeType) {
    config.responseMimeType = options.responseMimeType;
  }
  if (typeof options.maxOutputTokens === 'number' && options.maxOutputTokens > 0) {
    config.maxOutputTokens = options.maxOutputTokens;
  }
  if (options.useGoogleSearch) {
    config.tools = [{ googleSearch: {} }];
  }
  if (options.thinkingLevel) {
    const levelMap: Record<string, ThinkingLevel> = {
      MINIMAL: ThinkingLevel.MINIMAL,
      LOW: ThinkingLevel.LOW,
      MEDIUM: ThinkingLevel.MEDIUM,
      HIGH: ThinkingLevel.HIGH,
    };
    if (isGemini4 || options.model.startsWith('gemini-3')) {
      config.thinkingConfig = {
        thinkingLevel: levelMap[options.thinkingLevel] ?? ThinkingLevel.HIGH,
        includeThoughts: false,
      };
    }
  }

  return config;
}

/**
 * Generates text/multimodal content trying primary model first, then safe fallbacks
 * if the primary model alias is unavailable for the current API key.
 */
export async function generateContentWithModelFallback(
  ai: GoogleGenAI,
  params: {
    models?: readonly string[];
    contents: any;
    systemInstruction?: string;
    thinkingLevel?: 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH';
    useGoogleSearch?: boolean;
    responseMimeType?: string;
    maxOutputTokens?: number;
    signal?: AbortSignal;
    timeoutMs?: number;
    label?: string;
  }
): Promise<{ response: any; model: string }> {
  const models = params.models && params.models.length > 0
    ? params.models
    : [CAPABILITY_PRIMARY_MODEL, ...CAPABILITY_FALLBACK_MODELS];
  const perAttemptTimeoutMs = Math.max(1000, params.timeoutMs ?? 45_000);

  let lastError: CapabilityError | null = null;

  for (const model of models) {
    throwIfAborted(params.signal, params.label || 'AI capability');
    try {
      const config = buildGeminiCapabilityConfig({
        model,
        systemInstruction: params.systemInstruction,
        thinkingLevel: params.thinkingLevel,
        useGoogleSearch: params.useGoogleSearch,
        responseMimeType: params.responseMimeType,
        maxOutputTokens: params.maxOutputTokens,
      });

      const response = await withCapabilityRetry(
        async () => {
          const controller = new AbortController();
          const onParentAbort = () => {
            if (!controller.signal.aborted) {
              controller.abort(params.signal?.reason || new DOMException('Cancelled by caller', 'AbortError'));
            }
          };
          if (params.signal) {
            if (params.signal.aborted) {
              onParentAbort();
            } else {
              params.signal.addEventListener('abort', onParentAbort, { once: true });
            }
          }
          const timer = setTimeout(() => {
            if (!controller.signal.aborted) {
              controller.abort(new DOMException(`${params.label || 'AI capability'} timed out`, 'TimeoutError'));
            }
          }, perAttemptTimeoutMs);
          try {
            return await ai.models.generateContent({
              model,
              contents: params.contents,
              config: {
                ...config,
                abortSignal: controller.signal,
              },
            });
          } finally {
            clearTimeout(timer);
            if (params.signal) {
              params.signal.removeEventListener('abort', onParentAbort);
            }
          }
        },
        {
          maxRetries: 1,
          signal: params.signal,
          label: params.label,
        }
      );

      return { response, model };
    } catch (err) {
      const classified = classifyCapabilityError(err, undefined, params.signal);
      lastError = classified;
      if (classified.code === 'CANCELLED' || classified.code === 'SAFETY_BLOCKED' || classified.code === 'RATE_LIMITED') {
        throw classified;
      }
      // Try next model candidate if this model is unavailable/404
    }
  }

  throw lastError || new CapabilityError('No configured Gemini model could complete this request.', 'UPSTREAM_ERROR', 502, true);
}

/**
 * Extracts ONLY public non-thought response text from a Gemini response,
 * strictly stripping any private chain-of-thought parts (`part.thought === true`)
 * or raw `<thought>...</thought>` tags.
 */
export function extractPublicResponseText(response: any): string {
  const parts = response?.candidates?.[0]?.content?.parts;
  let text = '';
  if (Array.isArray(parts) && parts.length > 0) {
    const publicChunks: string[] = [];
    for (const part of parts) {
      if (part && part.thought === true) {
        continue;
      }
      if (typeof part?.text === 'string' && part.text.trim().length > 0) {
        publicChunks.push(part.text);
      }
    }
    text = publicChunks.join('\n').trim();
  }

  if (!text && typeof response?.text === 'string') {
    text = response.text.trim();
  }

  // Strip any accidental reasoning/thought tags so private chain-of-thought is never exposed
  return text
    .replace(/<thought>[\s\S]*?<\/thought>/gi, '')
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
    .replace(/```thought[\s\S]*?```/gi, '')
    .trim();
}

/**
 * Parses and validates an image data URL (`data:image/png|jpeg|webp|gif;base64,...`).
 */
export function parseSafeImageDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  const raw = String(dataUrl || '').trim();
  const match = raw.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return null;
  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const data = match[2].replace(/\s+/g, '');
  if (!data || data.length > 16 * 1024 * 1024) return null;
  return { mimeType, data };
}

/**
 * Validates that an external URL is safe for server-side fetching (http/https only,
 * blocking loopback, link-local metadata, and private RFC1918/IPv6 ranges).
 */
export function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === 'metadata.google.internal' ||
      host === '169.254.169.254'
    ) {
      return false;
    }
    // Block private IPv4 ranges (127.0.0.0/8, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16)
    const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4Match) {
      const a = Number(ipv4Match[1]);
      const b = Number(ipv4Match[2]);
      if (
        a === 127 ||
        a === 10 ||
        a === 0 ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 169 && b === 254)
      ) {
        return false;
      }
    }
    if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80') || host.includes(':')) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function recordCapabilityExecution(record: Omit<CapabilityExecutionRecord, 'estimatedTokens' | 'timestamp'>): CapabilityExecutionRecord {
  const estimatedTokens = Math.max(1, Math.ceil((record.inputChars + record.outputChars) / 4));
  const fullRecord: CapabilityExecutionRecord = {
    ...record,
    estimatedTokens,
    timestamp: new Date().toISOString(),
  };
  executionHistory.unshift(fullRecord);
  if (executionHistory.length > MAX_EXECUTION_HISTORY) {
    executionHistory.length = MAX_EXECUTION_HISTORY;
  }
  return fullRecord;
}

export function getCapabilityUsageSummary(): Record<CapabilityId, CapabilityUsageAggregate> {
  const summary = {} as Record<CapabilityId, CapabilityUsageAggregate>;
  for (const id of ALL_CAPABILITY_IDS) {
    const records = executionHistory.filter((r) => r.capabilityId === id);
    const totalExecutions = records.length;
    const successCount = records.filter((r) => r.status === 'completed').length;
    const errorCount = records.filter((r) => r.status === 'error').length;
    const cancelledCount = records.filter((r) => r.status === 'cancelled').length;
    const totalDuration = records.reduce((acc, r) => acc + r.durationMs, 0);
    const totalEstimatedTokens = records.reduce((acc, r) => acc + r.estimatedTokens, 0);
    summary[id] = {
      capabilityId: id,
      totalExecutions,
      successCount,
      errorCount,
      cancelledCount,
      averageDurationMs: totalExecutions > 0 ? Math.round(totalDuration / totalExecutions) : 0,
      totalEstimatedTokens,
      lastExecutedAt: records[0]?.timestamp ?? null,
      lastModel: records[0]?.model ?? null,
    };
  }
  return summary;
}

export function getRecentCapabilityExecutions(limit = 20): CapabilityExecutionRecord[] {
  return executionHistory.slice(0, Math.max(1, Math.min(100, limit)));
}

export function clearCapabilityExecutionHistory(): void {
  executionHistory.length = 0;
}

export function getCapabilityStatusSnapshot() {
  const configured = isGeminiBackendConfigured();
  const usage = getCapabilityUsageSummary();
  return {
    ok: true,
    configured,
    provider: 'Google Gemini',
    capabilities: {
      create_image: {
        id: 'create_image',
        label: 'Create Image',
        available: configured,
        endpoint: '/api/capabilities/create-image',
        models: ['gemini-nano-banana-3', 'gemini-3.1-flash-lite-image'],
        usage: usage.create_image,
      },
      sketch: {
        id: 'sketch',
        label: 'Sketch',
        available: configured,
        endpoint: '/api/capabilities/sketch',
        models: [CAPABILITY_PRIMARY_MODEL, 'gemini-3.1-flash-lite-image'],
        usage: usage.sketch,
      },
      thinking: {
        id: 'thinking',
        label: 'Thinking',
        available: configured,
        endpoint: '/api/capabilities/thinking',
        models: [CAPABILITY_PRIMARY_MODEL, ...CAPABILITY_FALLBACK_MODELS],
        usage: usage.thinking,
      },
      deep_research: {
        id: 'deep_research',
        label: 'Deep Research',
        available: configured,
        endpoint: '/api/capabilities/deep-research',
        models: [CAPABILITY_PRIMARY_MODEL, ...CAPABILITY_FALLBACK_MODELS],
        usage: usage.deep_research,
      },
      study: {
        id: 'study',
        label: 'Study',
        available: configured,
        endpoint: '/api/capabilities/study',
        models: [CAPABILITY_PRIMARY_MODEL, ...CAPABILITY_FALLBACK_MODELS],
        usage: usage.study,
      },
      game_studio: {
        id: 'game_studio',
        label: 'Game Studio',
        available: configured,
        endpoint: '/api/capabilities/game-studio',
        models: [CAPABILITY_PRIMARY_MODEL, ...CAPABILITY_FALLBACK_MODELS],
        usage: usage.game_studio,
      },
    },
  };
}
