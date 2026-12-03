import {
  listStudySourcesForConnector,
  readIsolatedStudySource,
  type StudyConnectorId,
} from '../../server/studySourceService';
import { verifyBearerToken } from '../../src/middleware/auth';
import { checkSharedRateLimit } from '../../server/distributedRateLimiter';

const VALID_STUDY_CONNECTORS = new Set<StudyConnectorId>([
  'local',
  'drive',
  'docs',
  'onedrive',
  'dropbox',
  'notion',
]);

function getHeader(headers: Record<string, string | undefined>, name: string): string {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers || {})) {
    if (k.toLowerCase() === lower && typeof v === 'string') {
      return v;
    }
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

    const reqHeaders = event?.headers || {};
    const authHeader = getHeader(reqHeaders, 'authorization');
    const decoded = await verifyBearerToken(authHeader);
    if (!decoded?.uid) {
      return {
        statusCode: 401,
        headers: responseHeaders,
        body: JSON.stringify({
          ok: false,
          code: 'UNAUTHENTICATED',
          error: 'Authentication is required to access Study Mode sources.',
        }),
      };
    }

    // SECURITY: per-user quota for an endpoint that fans out to third-party providers.
    const rateLimit = await checkSharedRateLimit(`study:${decoded.uid}`, 30, 60);
    if (rateLimit.unavailable) {
      return {
        statusCode: 503,
        headers: { ...responseHeaders, 'Retry-After': String(rateLimit.retryAfterSeconds) },
        body: JSON.stringify({ ok: false, code: 'RATE_LIMIT_UNAVAILABLE', error: 'Study Mode is temporarily unavailable.' }),
      };
    }
    if (!rateLimit.allowed) {
      return {
        statusCode: 429,
        headers: { ...responseHeaders, 'Retry-After': String(rateLimit.retryAfterSeconds) },
        body: JSON.stringify({ ok: false, code: 'RATE_LIMITED', error: 'Too many Study Mode requests. Please wait a moment.' }),
      };
    }

    const googleAuthHeader =
      getHeader(reqHeaders, 'x-google-authorization') ||
      getHeader(reqHeaders, 'x-workspace-authorization') ||
      '';
    const userEmailHeader = getHeader(reqHeaders, 'x-user-email') || decoded.email || '';

    const rawBody = String(event?.body || '');
    if (rawBody.length > 18 * 1024 * 1024) {
      return {
        statusCode: 413,
        headers: responseHeaders,
        body: JSON.stringify({
          ok: false,
          code: 'INVALID_REQUEST',
          error: 'Selected document exceeds the 12 MB Study Mode size limit.',
        }),
      };
    }

    const body = rawBody ? JSON.parse(rawBody) : {};
    const rawPath = String(event?.path || '');
    const connectorId = String(body?.connectorId || '').trim().toLowerCase() as StudyConnectorId;

    if (!VALID_STUDY_CONNECTORS.has(connectorId)) {
      return {
        statusCode: 400,
        headers: responseHeaders,
        body: JSON.stringify({
          ok: false,
          code: 'UNSUPPORTED_CONNECTOR',
          error: `Connector "${connectorId || 'unknown'}" is not supported in Study Mode.`,
        }),
      };
    }

    if (rawPath.endsWith('/sources')) {
      const result = await listStudySourcesForConnector({
        userId: decoded.uid,
        connectorId,
        query: typeof body?.query === 'string' ? body.query : undefined,
        googleAuthorizationHeader: googleAuthHeader,
        userEmailHeader,
      });
      return {
        statusCode: result.ok ? 200 : result.code === 'AUTH_EXPIRED' ? 401 : 400,
        headers: responseHeaders,
        body: JSON.stringify(result),
      };
    }

    if (rawPath.endsWith('/read-source')) {
      const result = await readIsolatedStudySource({
        userId: decoded.uid,
        connectorId,
        sourceId: typeof body?.sourceId === 'string' ? body.sourceId : undefined,
        sourceName: typeof body?.sourceName === 'string' ? body.sourceName : undefined,
        mimeType: typeof body?.mimeType === 'string' ? body.mimeType : undefined,
        localFileBase64: typeof body?.localFileBase64 === 'string' ? body.localFileBase64 : undefined,
        googleAuthorizationHeader: googleAuthHeader,
        userEmailHeader,
      });
      return {
        statusCode: result.ok ? 200 : result.code === 'AUTH_EXPIRED' ? 401 : 400,
        headers: responseHeaders,
        body: JSON.stringify(result),
      };
    }

    return {
      statusCode: 404,
      headers: responseHeaders,
      body: JSON.stringify({ ok: false, error: 'Unknown Study Mode endpoint.' }),
    };
  } catch (err: any) {
    // SECURITY: log details server-side, return a generic message to clients.
    console.error('[study] request failed:', err instanceof Error ? err.message : 'unknown error');
    return {
      statusCode: 500,
      headers: responseHeaders,
      body: JSON.stringify({
        ok: false,
        code: 'SOURCE_UNREADABLE',
        error: 'Study Mode encountered a server error while reading the selected source.',
      }),
    };
  }
};
