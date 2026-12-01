import { getFirebaseAuthorizationHeader } from './firebaseAuthorization';
import type { ChatToolId } from './toolRegistry';
import {
  saveUserGeneratedImage,
  resolveStudioOwnerId,
  type StudioGeneratedImage,
} from './imageStudioStore';
import { auth } from './firebase';

export type CapabilityRouteSlug =
  | 'create-image'
  | 'sketch'
  | 'thinking'
  | 'deep-research'
  | 'study'
  | 'game-studio';

export interface CapabilityProgressUpdate {
  capabilityId: ChatToolId;
  stage: string;
  label: string;
  detail?: string;
  progress?: number;
  timestamp: string;
}

export interface NativeCapabilityDescriptor {
  id: ChatToolId;
  slug: CapabilityRouteSlug;
  label: string;
  kind: 'native_ai_capability';
  endpoint: string;
  description: string;
  supportsStreaming: boolean;
  supportsCancellation: boolean;
}

/**
 * Native AI capabilities registered separately from external user connectors
 * (GitHub, Google Drive, Gmail, Notion, etc.).
 */
export const NATIVE_AI_CAPABILITIES: Record<ChatToolId, NativeCapabilityDescriptor> = {
  create_image: {
    id: 'create_image',
    slug: 'create-image',
    label: 'Create Image',
    kind: 'native_ai_capability',
    endpoint: '/api/capabilities/create-image',
    description: 'Real Gemini AI image generation with reference images and history.',
    supportsStreaming: true,
    supportsCancellation: true,
  },
  sketch: {
    id: 'sketch',
    slug: 'sketch',
    label: 'Sketch',
    kind: 'native_ai_capability',
    endpoint: '/api/capabilities/sketch',
    description: 'Interactive drawing workspace connected to AI vision and sketch-to-image generation.',
    supportsStreaming: true,
    supportsCancellation: true,
  },
  thinking: {
    id: 'thinking',
    slug: 'thinking',
    label: 'Thinking',
    kind: 'native_ai_capability',
    endpoint: '/api/capabilities/thinking',
    description: 'Extended reasoning workflow for complex multi-step problem solving.',
    supportsStreaming: true,
    supportsCancellation: true,
  },
  deep_research: {
    id: 'deep_research',
    slug: 'deep-research',
    label: 'Deep Research',
    kind: 'native_ai_capability',
    endpoint: '/api/capabilities/deep-research',
    description: 'Multi-step web search, cross-checking, and cited structured research reports.',
    supportsStreaming: true,
    supportsCancellation: true,
  },
  study: {
    id: 'study',
    slug: 'study',
    label: 'Study',
    kind: 'native_ai_capability',
    endpoint: '/api/capabilities/study',
    description: 'Source-grounded AI learning for PDFs, documents, images, summaries, and quizzes.',
    supportsStreaming: true,
    supportsCancellation: true,
  },
  game_studio: {
    id: 'game_studio',
    slug: 'game-studio',
    label: 'Game Studio',
    kind: 'native_ai_capability',
    endpoint: '/api/capabilities/game-studio',
    description: 'AI game concept, code generation, live sandbox preview, and iteration.',
    supportsStreaming: true,
    supportsCancellation: true,
  },
};

export class CapabilityClientError extends Error {
  public readonly code: string;
  public readonly httpStatus: number;
  public readonly retryable: boolean;

  constructor(message: string, code = 'CAPABILITY_ERROR', httpStatus = 500, retryable = true) {
    super(message);
    this.name = 'CapabilityClientError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.retryable = retryable;
  }
}

export interface ExecuteCapabilityOptions<TPayload = Record<string, any>> {
  capabilityId: ChatToolId;
  payload: TPayload;
  signal?: AbortSignal;
  stream?: boolean;
  onProgress?: (event: CapabilityProgressUpdate) => void;
}

const activeControllers = new Map<ChatToolId, AbortController>();

export function cancelActiveCapability(capabilityId: ChatToolId): void {
  const existing = activeControllers.get(capabilityId);
  if (existing) {
    existing.abort();
    activeControllers.delete(capabilityId);
  }
}

export function getNativeCapabilityDescriptor(capabilityId: ChatToolId): NativeCapabilityDescriptor {
  return NATIVE_AI_CAPABILITIES[capabilityId];
}

async function buildCapabilityHeaders(stream: boolean): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: stream ? 'text/event-stream' : 'application/json',
  };
  const authHeader = await getFirebaseAuthorizationHeader();
  if (authHeader) {
    headers['Authorization'] = authHeader;
  }
  return headers;
}

/**
 * Executes a real backend Deku AI capability endpoint (`/api/capabilities/*`)
 * with optional SSE progress streaming, real AbortController cancellation,
 * and structured honest error propagation.
 */
export async function executeCapability<TResult = any, TPayload = Record<string, any>>(
  options: ExecuteCapabilityOptions<TPayload>
): Promise<TResult> {
  const descriptor = NATIVE_AI_CAPABILITIES[options.capabilityId];
  const wantsStream = Boolean(options.stream || options.onProgress);

  // Cancel any stale in-flight request for the same capability
  cancelActiveCapability(options.capabilityId);
  const internalController = new AbortController();
  activeControllers.set(options.capabilityId, internalController);

  const forwardAbort = () => internalController.abort();
  if (options.signal) {
    if (options.signal.aborted) {
      internalController.abort();
    } else {
      options.signal.addEventListener('abort', forwardAbort, { once: true });
    }
  }

  try {
    const headers = await buildCapabilityHeaders(wantsStream);
    const response = await fetch(descriptor.endpoint, {
      method: 'POST',
      headers,
      signal: internalController.signal,
      body: JSON.stringify({
        ...(options.payload as Record<string, any>),
        stream: wantsStream,
      }),
    });

    const contentType = (response.headers.get('content-type') || '').toLowerCase();

    if (contentType.includes('text/event-stream') && response.body) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finalResult: TResult | null = null;
      let streamError: CapabilityClientError | null = null;

      const processBlock = (block: string) => {
        const lines = block.split('\n');
        let eventName = 'message';
        const dataLines: string[] = [];
        for (const rawLine of lines) {
          const line = rawLine.trimEnd();
          if (line.startsWith('event:')) {
            eventName = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).trim());
          }
        }
        if (dataLines.length === 0) return;
        const rawJson = dataLines.join('\n');
        try {
          const parsed = JSON.parse(rawJson);
          if (eventName === 'progress') {
            options.onProgress?.(parsed as CapabilityProgressUpdate);
          } else if (eventName === 'result') {
            finalResult = parsed as TResult;
          } else if (eventName === 'error') {
            streamError = new CapabilityClientError(
              parsed?.error || `${descriptor.label} failed.`,
              parsed?.code || 'CAPABILITY_ERROR',
              response.status || 500,
              parsed?.retryable !== false
            );
          }
        } catch {
          // Ignore partial non-JSON lines
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let sepIndex = buffer.indexOf('\n\n');
        while (sepIndex !== -1) {
          const block = buffer.slice(0, sepIndex);
          buffer = buffer.slice(sepIndex + 2);
          if (block.trim()) {
            processBlock(block);
          }
          sepIndex = buffer.indexOf('\n\n');
        }
      }
      if (buffer.trim()) {
        processBlock(buffer);
      }

      if (streamError) {
        throw streamError;
      }
      if (!finalResult) {
        throw new CapabilityClientError(
          `${descriptor.label} ended without returning a result. Please retry.`,
          'EMPTY_STREAM_RESULT',
          502,
          true
        );
      }
      return finalResult;
    }

    const data = await response.json().catch(() => null);
    if (!response.ok || data?.ok === false || data?.success === false) {
      throw new CapabilityClientError(
        data?.error || `${descriptor.label} failed (HTTP ${response.status}).`,
        data?.code || 'CAPABILITY_ERROR',
        response.status,
        data?.retryable !== false
      );
    }

    return data as TResult;
  } catch (err: any) {
    if (err instanceof CapabilityClientError) {
      throw err;
    }
    if (err?.name === 'AbortError' || internalController.signal.aborted) {
      throw new CapabilityClientError(`${descriptor.label} was cancelled.`, 'CANCELLED', 499, false);
    }
    throw new CapabilityClientError(
      err?.message || `Network error while executing ${descriptor.label}.`,
      'NETWORK_ERROR',
      0,
      true
    );
  } finally {
    if (options.signal) {
      options.signal.removeEventListener('abort', forwardAbort);
    }
    if (activeControllers.get(options.capabilityId) === internalController) {
      activeControllers.delete(options.capabilityId);
    }
  }
}

export async function fetchCapabilityStatus(): Promise<any> {
  const headers = await buildCapabilityHeaders(false);
  const res = await fetch('/api/capabilities/status', {
    method: 'GET',
    headers,
  });
  return res.json();
}

/**
 * Persists a generated image (from Create Image or Sketch-to-Image) into the user's
 * Image Studio history store cleanly.
 */
export async function recordGeneratedImageToHistory(params: {
  prompt: string;
  imageDataUrl: string;
  mimeType: string;
  model: string;
  provider?: string;
  aspectRatio?: string;
  caption?: string;
  referenceCount?: number;
  templateTitle?: string;
}): Promise<StudioGeneratedImage | null> {
  try {
    const ownerId = resolveStudioOwnerId(auth?.currentUser?.uid || null);
    const allowedAspect = (['1:1', '3:4', '4:3', '9:16', '16:9'].includes(params.aspectRatio || '')
      ? params.aspectRatio
      : '1:1') as StudioGeneratedImage['aspectRatio'];

    return await saveUserGeneratedImage({
      id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      ownerId,
      prompt: params.prompt,
      displayPrompt: params.prompt,
      templateTitle: params.templateTitle,
      aspectRatio: allowedAspect,
      model: params.model,
      provider: params.provider || 'Google Gemini',
      mimeType: params.mimeType || 'image/png',
      imageDataUrl: params.imageDataUrl,
      caption: params.caption,
      isEdited: Boolean(params.referenceCount && params.referenceCount > 0),
      referenceCount: params.referenceCount || 0,
      createdAt: new Date().toISOString(),
    });
  } catch {
    return null;
  }
}
