import {
  CapabilityError,
  CapabilityProgressEvent,
  classifyCapabilityError,
  getCapabilityStatusSnapshot,
  getRecentCapabilityExecutions,
} from '../../server/capabilityCore';
import {
  executeImageGenerationCapability,
  extractReferenceImagesFromContent,
  ImageGenerationBackendError,
  parseImageSizeFromPrompt,
  parseReferenceImageInput,
  sanitizeAspectRatio,
  sanitizeImageSize,
  type ImageOperationMode,
  type ImageSpeedMode,
  type SupportedAspectRatio,
  type SupportedImageSize,
} from '../../server/imageGenerationService';
import { executeSketchCapability } from '../../server/sketchService';
import { executeThinkingCapability } from '../../server/thinkingService';
import { executeDeepResearchCapability } from '../../server/deepResearchService';
import { executeStudyCapability } from '../../server/studyService';
import { executeGameStudioCapability } from '../../server/gameStudioService';
import { parseJsonBodyLimited } from '../../server/limitedJsonBody';
import { checkSharedRateLimit } from '../../server/distributedRateLimiter';
import { verifyBearerToken } from '../../src/middleware/auth';

const SECURITY_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

function jsonResponse(data: any, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...SECURITY_HEADERS,
    },
  });
}

function errorToHttpPayload(err: unknown): { status: number; payload: Record<string, any> } {
  if (err instanceof ImageGenerationBackendError) {
    return {
      status: err.httpStatus,
      payload: {
        ok: false,
        success: false,
        code: err.code,
        error: err.message,
        retryable: err.retryable,
      },
    };
  }
  const classified = err instanceof CapabilityError ? err : classifyCapabilityError(err);
  return {
    status: classified.httpStatus,
    payload: {
      ok: false,
      success: false,
      code: classified.code,
      error: classified.message,
      retryable: classified.retryable,
    },
  };
}

function resolveCapabilityRoute(pathname: string): string {
  const cleaned = pathname
    .replace(/^\/\.netlify\/functions\/capabilities\/?/i, '')
    .replace(/^\/api\/capabilities\/?/i, '')
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase();
  return cleaned;
}

async function dispatchCapability(
  route: string,
  body: any,
  signal: AbortSignal,
  onProgress?: (event: CapabilityProgressEvent) => void
): Promise<any> {
  switch (route) {
    case 'create-image':
    case 'create_image':
    case 'image': {
      const rawPrompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      if (!rawPrompt || rawPrompt.length > 20_000) {
        throw new CapabilityError(
          !rawPrompt ? 'An image prompt is required.' : 'Image prompt exceeds maximum allowed length.',
          'INVALID_INPUT',
          400,
          false
        );
      }
      const { images: inlineRefs, strippedText } = extractReferenceImagesFromContent(rawPrompt);
      const sourceRef = parseReferenceImageInput(body.sourceImage);
      const explicitRefs = Array.isArray(body.referenceImages)
        ? body.referenceImages
            .map((img: unknown) => parseReferenceImageInput(img))
            .filter((img: any): img is { mimeType: string; data: string } => Boolean(img))
        : [];
      const referenceImages = [
        ...(sourceRef ? [sourceRef] : []),
        ...explicitRefs,
        ...inlineRefs,
      ].slice(0, 6);

      const aspectRatio: SupportedAspectRatio = sanitizeAspectRatio(
        body.aspectRatio,
        strippedText || rawPrompt
      );

      const parsedSize = parseImageSizeFromPrompt(strippedText || rawPrompt);
      const imageSize: SupportedImageSize = sanitizeImageSize(
        body.imageSize,
        strippedText || rawPrompt
      );
      const speedMode: ImageSpeedMode =
        body.speedMode === 'fast' || body.speedMode === 'balanced' || body.speedMode === 'quality'
          ? body.speedMode
          : Boolean(body.highQuality || parsedSize.explicitResolution)
            ? 'quality'
            : 'fast';
      const operation: ImageOperationMode =
        body.operation === 'edit' || referenceImages.length > 0 ? 'edit' : 'create';

      onProgress?.({
        capabilityId: 'create_image',
        stage: 'generating',
        label: operation === 'edit' ? 'Editing image with Gemini' : 'Generating image with Gemini',
        detail: `Aspect ratio ${aspectRatio}${referenceImages.length ? ` • ${referenceImages.length} reference(s)` : ''}`,
        progress: 40,
        timestamp: new Date().toISOString(),
      });

      const result = await executeImageGenerationCapability({
        prompt: strippedText || rawPrompt,
        aspectRatio,
        imageSize,
        model: typeof body.model === 'string' ? body.model : undefined,
        highQuality: Boolean(body.highQuality || parsedSize.explicitResolution),
        speedMode,
        operation,
        useGoogleSearch: Boolean(body.useGoogleSearch),
        useImageSearch: Boolean(body.useImageSearch),
        referenceImages,
        strictRealGeneration: true,
        taskId: typeof body.taskId === 'string' ? body.taskId : undefined,
        signal,
      });

      return {
        ok: true,
        ...result,
      };
    }

    case 'sketch': {
      return executeSketchCapability({
        sketchDataUrl: String(body.sketchDataUrl || ''),
        prompt: typeof body.prompt === 'string' ? body.prompt : '',
        mode: body.mode,
        aspectRatio: body.aspectRatio,
        referenceImages: Array.isArray(body.referenceImages) ? body.referenceImages : undefined,
        taskId: typeof body.taskId === 'string' ? body.taskId : undefined,
        signal,
        onProgress,
      });
    }

    case 'thinking': {
      return executeThinkingCapability({
        prompt: String(body.prompt || ''),
        conversationHistory: Array.isArray(body.conversationHistory) ? body.conversationHistory : undefined,
        depth: body.depth,
        systemContext: typeof body.systemContext === 'string' ? body.systemContext : undefined,
        taskId: typeof body.taskId === 'string' ? body.taskId : undefined,
        signal,
        onProgress,
      });
    }

    case 'deep-research':
    case 'deep_research': {
      return executeDeepResearchCapability({
        query: String(body.query || body.prompt || ''),
        maxSources: typeof body.maxSources === 'number' ? body.maxSources : undefined,
        conversationContext: typeof body.conversationContext === 'string' ? body.conversationContext : undefined,
        taskId: typeof body.taskId === 'string' ? body.taskId : undefined,
        signal,
        onProgress,
      });
    }

    case 'study': {
      return executeStudyCapability({
        action: body.action,
        prompt: typeof body.prompt === 'string' ? body.prompt : '',
        source: body.source,
        conversationHistory: Array.isArray(body.conversationHistory) ? body.conversationHistory : undefined,
        taskId: typeof body.taskId === 'string' ? body.taskId : undefined,
        signal,
        onProgress,
      });
    }

    case 'game-studio':
    case 'game_studio': {
      return executeGameStudioCapability({
        action: body.action,
        prompt: typeof body.prompt === 'string' ? body.prompt : '',
        currentHtml: typeof body.currentHtml === 'string' ? body.currentHtml : undefined,
        files: Array.isArray(body.files) ? body.files : undefined,
        engine: body.engine,
        taskId: typeof body.taskId === 'string' ? body.taskId : undefined,
        signal,
        onProgress,
      });
    }

    default:
      throw new CapabilityError(`Unknown AI capability endpoint: "${route || '/'}"`, 'INVALID_INPUT', 404, false);
  }
}

export default async (req: Request): Promise<Response> => {
  const url = new URL(req.url, 'https://deku.local');
  const route = resolveCapabilityRoute(url.pathname);

  if (req.method === 'GET') {
    if (!route || route === 'status') {
      return jsonResponse({
        ...getCapabilityStatusSnapshot(),
        recentExecutions: getRecentCapabilityExecutions(12),
      });
    }
    return jsonResponse({ ok: false, error: 'Use POST to execute this capability.', code: 'METHOD_NOT_ALLOWED' }, 405);
  }

  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method not allowed. Use GET or POST.', code: 'METHOD_NOT_ALLOWED' }, 405);
  }

  // Verify user or server-signed guest session token
  const authHeader = req.headers.get('authorization') || undefined;
  const decodedToken = await verifyBearerToken(authHeader);
  if (!decodedToken?.uid) {
    return jsonResponse(
      { ok: false, code: 'UNAUTHENTICATED', error: 'Authentication is required to execute Deku AI capabilities.' },
      401
    );
  }

  // Distributed rate limit per user
  const rateCheck = await checkSharedRateLimit(`capabilities:${decodedToken.uid}`, 40, 60);
  if (rateCheck.unavailable) {
    return jsonResponse(
      { ok: false, code: 'RATE_LIMIT_UNAVAILABLE', error: 'Rate limiter temporarily unavailable.' },
      503
    );
  }
  if (!rateCheck.allowed) {
    return new Response(
      JSON.stringify({
        ok: false,
        code: 'RATE_LIMITED',
        error: 'Too many capability requests. Please wait a moment and retry.',
        retryable: true,
      }),
      {
        status: 429,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Retry-After': String(rateCheck.retryAfterSeconds),
          ...SECURITY_HEADERS,
        },
      }
    );
  }

  // Binary-bearing routes (create-image, sketch, study) allow up to 14 MB; text routes allow 2 MB
  const maxBodyBytes =
    route === 'create-image' || route === 'create_image' || route === 'sketch' || route === 'study'
      ? 14 * 1024 * 1024
      : 2 * 1024 * 1024;

  const parsedBody = await parseJsonBodyLimited(req, maxBodyBytes);
  if (!parsedBody.ok) {
    return jsonResponse({ ok: false, error: parsedBody.error, code: parsedBody.code }, parsedBody.status);
  }

  const body: any = parsedBody.value;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse({ ok: false, error: 'Expected a JSON object body.', code: 'INVALID_INPUT' }, 400);
  }

  const wantsStream =
    Boolean(body.stream) ||
    (req.headers.get('accept') || '').toLowerCase().includes('text/event-stream');

  if (wantsStream) {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const sendEvent = (eventName: string, payload: unknown) => {
          try {
            controller.enqueue(encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`));
          } catch {
            // Stream already closed
          }
        };

        try {
          const result = await dispatchCapability(route, body, req.signal, (progressEvent) => {
            sendEvent('progress', progressEvent);
          });
          sendEvent('result', result);
        } catch (err) {
          const { payload } = errorToHttpPayload(err);
          sendEvent('error', payload);
        } finally {
          try {
            controller.close();
          } catch {}
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        Connection: 'keep-alive',
        ...SECURITY_HEADERS,
      },
    });
  }

  try {
    const result = await dispatchCapability(route, body, req.signal);
    return jsonResponse(result, 200);
  } catch (err) {
    const { status, payload } = errorToHttpPayload(err);
    return jsonResponse(payload, status);
  }
};
