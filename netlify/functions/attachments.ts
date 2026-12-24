import { validateAndProcessUploadedAttachment } from '../../server/attachmentUploadService';
import { verifyBearerToken } from '../../src/middleware/auth';
import {
  buildApiSecurityHeaders,
  enforceEndpointRateLimit,
  extractClientFingerprint,
  getCaseInsensitiveHeader,
  parseEventJsonBodyLimited,
  resolveCorrelationId,
} from '../../server/security/apiSecurityGateway';
import { redactSecurityText, securityMonitor } from '../../server/security/securityMonitor';

export const handler = async (event: any) => {
  const reqHeaders = event?.headers || {};
  const correlationId = resolveCorrelationId((name) => getCaseInsensitiveHeader(reqHeaders, name));
  const responseHeaders = buildApiSecurityHeaders(correlationId);

  try {
    const method = String(event?.httpMethod || 'POST').toUpperCase();
    if (method !== 'POST') {
      return {
        statusCode: 405,
        headers: responseHeaders,
        body: JSON.stringify({ ok: false, error: 'Method not allowed', requestId: correlationId }),
      };
    }

    const authHeader = getCaseInsensitiveHeader(reqHeaders, 'authorization');
    const decoded = await verifyBearerToken(authHeader);
    if (!decoded?.uid) {
      securityMonitor.record({
        type: 'auth_failure',
        severity: 'medium',
        service: 'attachments',
        detectionSource: 'netlify_function',
        correlationId,
        actor: extractClientFingerprint((name) => getCaseInsensitiveHeader(reqHeaders, name)),
        endpoint: '/api/attachments',
        remediationStatus: 'blocked',
        summary: 'Blocked unauthenticated attachment upload request.',
      });
      return {
        statusCode: 401,
        headers: responseHeaders,
        body: JSON.stringify({
          ok: false,
          code: 'UNAUTHENTICATED',
          error: 'Authentication is required to upload attachments.',
          requestId: correlationId,
        }),
      };
    }

    const rateCheck = await enforceEndpointRateLimit({
      bucketKey: `attachments:${decoded.uid}`,
      limit: 40,
      windowSeconds: 60,
      service: 'attachments',
      endpoint: '/api/attachments',
      correlationId,
      actor: decoded.uid,
    });
    if (!rateCheck.allowed) {
      return {
        statusCode: rateCheck.status,
        headers: {
          ...responseHeaders,
          ...(rateCheck.retryAfterSeconds ? { 'Retry-After': String(rateCheck.retryAfterSeconds) } : {}),
        },
        body: JSON.stringify({
          ok: false,
          code: rateCheck.code,
          error: rateCheck.error,
          requestId: correlationId,
        }),
      };
    }

    const parsed = parseEventJsonBodyLimited(event?.body, Math.floor(5.5 * 1024 * 1024));
    if (!parsed.ok) {
      return {
        statusCode: parsed.status,
        headers: responseHeaders,
        body: JSON.stringify({
          ok: false,
          code: parsed.status === 413 ? 'FILE_TOO_LARGE' : parsed.code,
          error:
            parsed.status === 413
              ? 'Uploaded payload exceeds the 5.5 MB serverless body limit.'
              : parsed.error,
          requestId: correlationId,
        }),
      };
    }

    const body = parsed.value;
    const result = validateAndProcessUploadedAttachment({
      userId: decoded.uid,
      fileName: String(body?.fileName || ''),
      mimeType: typeof body?.mimeType === 'string' ? body.mimeType : undefined,
      sizeBytes: typeof body?.sizeBytes === 'number' ? body.sizeBytes : undefined,
      base64Content: typeof body?.base64Content === 'string' ? body.base64Content : undefined,
      textContent: typeof body?.textContent === 'string' ? body.textContent : undefined,
    });

    return {
      statusCode: result.ok ? 200 : result.code === 'FILE_TOO_LARGE' ? 413 : 400,
      headers: responseHeaders,
      body: JSON.stringify(result),
    };
  } catch (err: any) {
    securityMonitor.record({
      type: 'provider_failure',
      severity: 'medium',
      service: 'attachments',
      detectionSource: 'netlify_function',
      correlationId,
      endpoint: '/api/attachments',
      remediationStatus: 'observed',
      summary: `Attachment validation error: ${redactSecurityText(err, 180)}`,
    });
    return {
      statusCode: 500,
      headers: responseHeaders,
      body: JSON.stringify({
        ok: false,
        code: 'UNREADABLE',
        error: 'Failed to validate uploaded attachment.',
        requestId: correlationId,
      }),
    };
  }
};
