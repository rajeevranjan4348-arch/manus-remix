import { validateAndProcessUploadedAttachment } from '../../server/attachmentUploadService';
import { verifyBearerToken } from '../../src/middleware/auth';
import { checkSharedRateLimit } from '../../server/distributedRateLimiter';

function getHeader(headers: Record<string, string | undefined>, name: string): string {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers || {})) {
    if (k.toLowerCase() === lower && typeof v === 'string') return v;
  }
  return '';
}

export const handler = async (event: any) => {
  const responseHeaders = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  };

  try {
    const method = String(event?.httpMethod || 'POST').toUpperCase();
    if (method !== 'POST') {
      return {
        statusCode: 405,
        headers: responseHeaders,
        body: JSON.stringify({ ok: false, error: 'Method not allowed' }),
      };
    }

    const authHeader = getHeader(event?.headers || {}, 'authorization');
    const decoded = await verifyBearerToken(authHeader);
    if (!decoded?.uid) {
      return {
        statusCode: 401,
        headers: responseHeaders,
        body: JSON.stringify({
          ok: false,
          code: 'UNAUTHENTICATED',
          error: 'Authentication is required to upload attachments.',
        }),
      };
    }

    // SECURITY: upload endpoint quota (uploads are memory- and CPU-intensive).
    const rateLimit = await checkSharedRateLimit(`attachments:${decoded.uid}`, 20, 60);
    if (rateLimit.unavailable) {
      return {
        statusCode: 503,
        headers: { ...responseHeaders, 'Retry-After': String(rateLimit.retryAfterSeconds) },
        body: JSON.stringify({ ok: false, code: 'RATE_LIMIT_UNAVAILABLE', error: 'Attachment service temporarily unavailable.' }),
      };
    }
    if (!rateLimit.allowed) {
      return {
        statusCode: 429,
        headers: { ...responseHeaders, 'Retry-After': String(rateLimit.retryAfterSeconds) },
        body: JSON.stringify({ ok: false, code: 'RATE_LIMITED', error: 'Too many uploads. Please wait a moment.' }),
      };
    }

    const rawBody = String(event?.body || '');
    if (rawBody.length > 18 * 1024 * 1024) {
      return {
        statusCode: 413,
        headers: responseHeaders,
        body: JSON.stringify({
          ok: false,
          code: 'FILE_TOO_LARGE',
          error: 'Uploaded payload exceeds the serverless body limit.',
        }),
      };
    }

    const body = rawBody ? JSON.parse(rawBody) : {};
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
    // SECURITY: log server-side, return generic error (upload validation internals stay private).
    console.error('[attachments] upload failed:', err instanceof Error ? err.message : 'unknown error');
    return {
      statusCode: 500,
      headers: responseHeaders,
      body: JSON.stringify({
        ok: false,
        code: 'UNREADABLE',
        error: 'Failed to validate uploaded attachment.',
      }),
    };
  }
};
