import {
  disconnectServerConnector,
  resolveBackendActiveConnectors,
  setServerConnectorEnabledState,
} from '../../server/activeConnectorsService';
import { verifyBearerToken } from '../../src/middleware/auth';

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
    return {
      statusCode: 500,
      headers: responseHeaders,
      body: JSON.stringify({
        checkedAt: new Date().toISOString(),
        source: 'backend',
        connectors: [],
        activeConnectors: [],
        error: err?.message || 'Failed to evaluate active connectors',
      }),
    };
  }
};
