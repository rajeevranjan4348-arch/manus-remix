import {
  AudioTranscriptionError,
  MAX_TRANSCRIPTION_BODY_BYTES,
  transcribeAudioChunk,
  validateTranscriptionPayload,
} from '../../server/audioTranscriptionService';
import { checkSharedRateLimit } from '../../server/distributedRateLimiter';
import { parseJsonBodyLimited } from '../../server/limitedJsonBody';
import { verifyBearerToken } from '../../src/middleware/auth';

const jsonResponse = (data: unknown, status = 200, extraHeaders: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });

export default async (req: Request) => {
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed. Use POST.', code: 'METHOD_NOT_ALLOWED' }, 405);
  }

  const decodedToken = await verifyBearerToken(req.headers.get('authorization') || undefined);
  if (!decodedToken?.uid) {
    return jsonResponse({ error: 'Authentication required.', code: 'UNAUTHENTICATED' }, 401);
  }

  const rateLimit = await checkSharedRateLimit(`transcribe:${decodedToken.uid}`, 60, 60);
  if (rateLimit.unavailable) {
    return jsonResponse(
      {
        error: 'Live transcription is temporarily unavailable because the shared rate limiter is not configured.',
        code: 'RATE_LIMIT_UNAVAILABLE',
      },
      503,
    );
  }
  if (!rateLimit.allowed) {
    return jsonResponse(
      { error: 'Too many transcription requests. Please wait a moment and resume.', code: 'RATE_LIMITED' },
      429,
      { 'Retry-After': String(rateLimit.retryAfterSeconds) },
    );
  }

  const parsed = await parseJsonBodyLimited(req, MAX_TRANSCRIPTION_BODY_BYTES);
  if (!parsed.ok) {
    return jsonResponse({ error: parsed.error, code: parsed.code }, parsed.status);
  }

  const validated = validateTranscriptionPayload(parsed.value);
  if (!validated.ok) {
    return jsonResponse({ error: validated.error, code: validated.code }, validated.status);
  }

  try {
    const result = await transcribeAudioChunk(validated.data);
    return jsonResponse(result, 200);
  } catch (err) {
    if (err instanceof AudioTranscriptionError) {
      return jsonResponse({ error: err.message, code: err.code }, err.status);
    }
    return jsonResponse(
      { error: 'Failed to transcribe audio chunk.', code: 'TRANSCRIPTION_FAILED' },
      502,
    );
  }
};
