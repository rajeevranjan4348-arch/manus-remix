import {
  disconnectServerConnector,
  resolveBackendActiveConnectors,
  setServerConnectorEnabledState,
} from '../../server/activeConnectorsService';
import { verifyBearerToken } from '../../src/middleware/auth';
import { checkSharedRateLimit } from '../../server/distributedRateLimiter';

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
    const reqHeaders = event?.headers || {};
    const method = String(event?.httpMethod || 'GET').toUpperCase();
    const rawPath = String(event?.path || '/api/connectors');
    const path = rawPath.replace(/^\/\.netlify\/functions\/connectors/, '/api/connectors');

    const authHeader = getHeader(reqHeaders, 'authorization');
    const decoded = await verifyBearerToken(authHeader);

    // SECURITY: every connectors route is rate limited — authenticated callers
    // per verified uid, anonymous catalog readers per client IP — so this
    // endpoint cannot be used as an unthrottled outbound token-validation
    // oracle against Google.
    const clientIp = (
      getHeader(reqHeaders, 'x-nf-client-connection-ip') ||
      getHeader(reqHeaders, 'x-forwarded-for') ||
      'unknown'
    ).split(',')[0].trim().slice(0, 64) || 'unknown';
    const rateLimit = await checkSharedRateLimit(
      decoded?.uid ? `connectors:${decoded.uid}` : `connectors-ip:${clientIp}`,
      40,
      60
    );
    if (rateLimit.unavailable) {
      return {
        statusCode: 503,
        headers: { ...responseHeaders, 'Retry-After': String(rateLimit.retryAfterSeconds) },
        body: JSON.stringify({ error: 'RATE_LIMIT_UNAVAILABLE', message: 'Connector service temporarily unavailable.' }),
      };
    }
    if (!rateLimit.allowed) {
      return {
        statusCode: 429,
        headers: { ...responseHeaders, 'Retry-After': String(rateLimit.retryAfterSeconds) },
        body: JSON.stringify({ error: 'RATE_LIMITED', message: 'Too many connector requests. Please wait a moment.' }),
      };
    }

    // For mutations (toggle/disconnect), strictly require a verified session token
    if (method !== 'GET' && !decoded?.uid) {
      return {
        statusCode: 401,
        headers: responseHeaders,
        body: JSON.stringify({
          error: 'UNAUTHORIZED',
          message: 'Valid authentication is required to modify connector state.',
        }),
      };
    }

    const userId = decoded?.uid || '';
    const googleAuthHeader =
      getHeader(reqHeaders, 'x-google-authorization') ||
      getHeader(reqHeaders, 'x-workspace-authorization') ||
      '';
    const userEmailHeader = getHeader(reqHeaders, 'x-user-email');
    const disabledHeader = getHeader(reqHeaders, 'x-disabled-apps');
    const disabledConnectorIds = disabledHeader
      ? disabledHeader.split(',').map((s) => s.trim()).filter(Boolean)
      : [];

    // POST /api/connectors/toggle
    if (method === 'POST' && path.endsWith('/toggle')) {
      const body = event?.body ? JSON.parse(event.body) : {};
      const connectorId = String(body?.connectorId || '').trim().toLowerCase();
      const enabled = Boolean(body?.enabled);
      if (!connectorId) {
        return {
          statusCode: 400,
          headers: responseHeaders,
          body: JSON.stringify({ error: 'INVALID_REQUEST', message: 'connectorId is required.' }),
        };
      }
      setServerConnectorEnabledState(userId, connectorId, enabled);
      const nextDisabled = new Set(disabledConnectorIds);
      if (enabled) nextDisabled.delete(connectorId);
      else nextDisabled.add(connectorId);

      const snapshot = await resolveBackendActiveConnectors({
        userId,
        googleAuthorizationHeader: googleAuthHeader,
        userEmailHeader,
        disabledConnectorIds: Array.from(nextDisabled),
      });
      return {
        statusCode: 200,
        headers: responseHeaders,
        body: JSON.stringify(snapshot),
      };
    }

    // POST /api/connectors/:id/disconnect
    const disconnectMatch = path.match(/\/api\/connectors\/([^/]+)\/disconnect$/i);
    if (method === 'POST' && disconnectMatch) {
      const connectorId = decodeURIComponent(disconnectMatch[1] || '').trim().toLowerCase();
      if (!connectorId) {
        return {
          statusCode: 400,
          headers: responseHeaders,
          body: JSON.stringify({ error: 'INVALID_REQUEST', message: 'connectorId is required.' }),
        };
      }
      disconnectServerConnector(userId, connectorId);
      const nextDisabled = new Set(disabledConnectorIds);
      nextDisabled.add(connectorId);

      const snapshot = await resolveBackendActiveConnectors({
        userId,
        googleAuthorizationHeader: googleAuthHeader,
        userEmailHeader,
        disabledConnectorIds: Array.from(nextDisabled),
      });
      return {
        statusCode: 200,
        headers: responseHeaders,
        body: JSON.stringify(snapshot),
      };
    }

    // GET /api/connectors or GET /api/connectors/active
    if (method === 'GET') {
      const snapshot = await resolveBackendActiveConnectors({
        userId,
        googleAuthorizationHeader: googleAuthHeader,
        userEmailHeader,
        disabledConnectorIds,
      });
      return {
        statusCode: 200,
        headers: responseHeaders,
        body: JSON.stringify(snapshot),
      };
    }

    return {
      statusCode: 405,
      headers: responseHeaders,
      body: JSON.stringify({ error: 'METHOD_NOT_ALLOWED' }),
    };
  } catch (err: any) {
    console.error('[connectors] request failed:', err instanceof Error ? err.message : 'unknown error');
    return {
      statusCode: 500,
      headers: responseHeaders,
      body: JSON.stringify({
        checkedAt: new Date().toISOString(),
        source: 'backend',
        connectors: [],
        activeConnectors: [],
        // SECURITY: generic error only — internal error strings are never returned to clients.
        error: 'Failed to evaluate active connectors',
      }),
    };
  }
};
