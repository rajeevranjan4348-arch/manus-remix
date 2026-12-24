import {
  clearSupportSession,
  getSupportSession,
  sendSupportChatMessage,
  type SupportChatTurn,
} from '../../server/supportChatbotService';
import { parseJsonBodyLimited } from '../../server/limitedJsonBody';
import { verifyBearerToken } from '../../src/middleware/auth';
import {
  enforceEndpointRateLimit,
  extractClientFingerprint,
  resolveCorrelationId,
  secureJsonResponse,
} from '../../server/security/apiSecurityGateway';

export default async (req: Request) => {
  const correlationId = resolveCorrelationId((name) => req.headers.get(name));
  const fingerprint = extractClientFingerprint((name) => req.headers.get(name));

  const decodedToken = await verifyBearerToken(req.headers.get('authorization') || undefined);
  if (!decodedToken?.uid) {
    return secureJsonResponse(
      {
        ok: false,
        code: 'UNAUTHENTICATED',
        error: 'Authentication is required to use the support assistant.',
        requestId: correlationId,
      },
      401,
      correlationId
    );
  }

  const rateLimit = await enforceEndpointRateLimit({
    bucketKey: `support-chat:${decodedToken.uid || fingerprint}`,
    limit: 60,
    windowSeconds: 60,
    service: 'support-chat',
    endpoint: '/api/support-chat',
    correlationId,
    actor: decodedToken.uid,
  });
  if (!rateLimit.allowed) {
    return secureJsonResponse(
      { ok: false, code: rateLimit.code, error: rateLimit.error, requestId: correlationId },
      rateLimit.status,
      correlationId,
      rateLimit.retryAfterSeconds ? { 'Retry-After': String(rateLimit.retryAfterSeconds) } : undefined
    );
  }

  const reqUrl = new URL(req.url, 'https://deku.local');

  if (req.method === 'GET') {
    const sessionId = (reqUrl.searchParams.get('sessionId') || '').trim();
    if (!sessionId) {
      return secureJsonResponse(
        { ok: false, code: 'MISSING_SESSION', error: 'sessionId query parameter is required.', requestId: correlationId },
        400,
        correlationId
      );
    }
    const session = getSupportSession(sessionId, decodedToken.uid);
    if (session && session.userId !== decodedToken.uid) {
      return secureJsonResponse(
        { ok: false, code: 'FORBIDDEN', error: 'Cannot access another user session.', requestId: correlationId },
        403,
        correlationId
      );
    }
    return secureJsonResponse(
      {
        ok: true,
        session: session || null,
        requestId: correlationId,
      },
      200,
      correlationId
    );
  }

  if (req.method === 'DELETE') {
    const sessionId = (reqUrl.searchParams.get('sessionId') || '').trim();
    if (!sessionId) {
      return secureJsonResponse(
        { ok: false, code: 'MISSING_SESSION', error: 'sessionId query parameter is required.', requestId: correlationId },
        400,
        correlationId
      );
    }
    const existing = getSupportSession(sessionId, decodedToken.uid);
    if (existing && existing.userId !== decodedToken.uid) {
      return secureJsonResponse(
        { ok: false, code: 'FORBIDDEN', error: 'Cannot clear another user session.', requestId: correlationId },
        403,
        correlationId
      );
    }
    clearSupportSession(sessionId, decodedToken.uid);
    return secureJsonResponse({ ok: true, cleared: true, requestId: correlationId }, 200, correlationId);
  }

  if (req.method !== 'POST') {
    return secureJsonResponse(
      { ok: false, code: 'METHOD_NOT_ALLOWED', error: 'Use GET, POST, or DELETE.', requestId: correlationId },
      405,
      correlationId
    );
  }

  const parsedBody = await parseJsonBodyLimited(req, 512 * 1024);
  if (!parsedBody.ok) {
    return secureJsonResponse(
      { ok: false, code: parsedBody.code, error: parsedBody.error, requestId: correlationId },
      parsedBody.status,
      correlationId
    );
  }

  const body: any = parsedBody.value || {};
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const sessionId =
    typeof body.sessionId === 'string' && body.sessionId.trim()
      ? body.sessionId.trim().slice(0, 128)
      : `support_${decodedToken.uid}_${Date.now()}`;

  if (!message || message.length > 10_000) {
    return secureJsonResponse(
      {
        ok: false,
        code: 'INVALID_MESSAGE',
        error: 'Provide a message between 1 and 10,000 characters.',
        requestId: correlationId,
      },
      400,
      correlationId
    );
  }

  const existing = getSupportSession(sessionId, decodedToken.uid);
  if (existing && existing.userId !== decodedToken.uid) {
    return secureJsonResponse(
      { ok: false, code: 'FORBIDDEN', error: 'Session belongs to another user.', requestId: correlationId },
      403,
      correlationId
    );
  }

  const history: SupportChatTurn[] | undefined = Array.isArray(body.history)
    ? body.history
        .filter((h: any) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string')
        .map((h: any) => ({ role: h.role, content: h.content.slice(0, 8000) }))
    : undefined;

  try {
    const result = await sendSupportChatMessage({
      sessionId,
      userId: decodedToken.uid,
      message,
      history,
      enableGoogleSearch: Boolean(body.enableGoogleSearch),
    });

    return secureJsonResponse(
      {
        ok: true,
        ...result,
        requestId: correlationId,
      },
      200,
      correlationId
    );
  } catch {
    return secureJsonResponse(
      {
        ok: false,
        code: 'SUPPORT_CHAT_ERROR',
        error: 'Unable to complete support chat turn.',
        requestId: correlationId,
      },
      502,
      correlationId
    );
  }
};
