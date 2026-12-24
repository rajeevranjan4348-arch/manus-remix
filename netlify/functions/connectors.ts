import {
  disconnectServerConnector,
  resolveBackendActiveConnectors,
  setServerConnectorEnabledState,
} from '../../server/activeConnectorsService';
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
    const method = String(event?.httpMethod || 'GET').toUpperCase();
    const rawPath = String(event?.path || '/api/connectors');
    const path = rawPath.replace(/^\/\.netlify\/functions\/connectors/, '/api/connectors');
    const fingerprint = extractClientFingerprint((name) => getCaseInsensitiveHeader(reqHeaders, name));

    const authHeader = getCaseInsensitiveHeader(reqHeaders, 'authorization');
    const decoded = await verifyBearerToken(authHeader);

    // For mutations (toggle/disconnect), strictly require a verified session token
    if (method !== 'GET' && !decoded?.uid) {
      securityMonitor.record({
        type: 'auth_failure',
        severity: 'medium',
        service: 'connectors',
        detectionSource: 'netlify_function',
        correlationId,
        actor: fingerprint,
        endpoint: path,
        remediationStatus: 'blocked',
        summary: `Blocked unauthenticated ${method} mutation on connectors API.`,
      });
      return {
        statusCode: 401,
        headers: responseHeaders,
        body: JSON.stringify({
          error: 'UNAUTHORIZED',
          message: 'Valid authentication is required to modify connector state.',
          requestId: correlationId,
        }),
      };
    }

    const userId = decoded?.uid || '';
    const rateCheck = await enforceEndpointRateLimit({
      bucketKey: `connectors:${userId || fingerprint}`,
      limit: 90,
      windowSeconds: 60,
      service: 'connectors',
      endpoint: path,
      correlationId,
      actor: userId || fingerprint,
    });
    if (!rateCheck.allowed) {
      return {
        statusCode: rateCheck.status,
        headers: {
          ...responseHeaders,
          ...(rateCheck.retryAfterSeconds ? { 'Retry-After': String(rateCheck.retryAfterSeconds) } : {}),
        },
        body: JSON.stringify({
          error: rateCheck.code,
          message: rateCheck.error,
          requestId: correlationId,
        }),
      };
    }

    const googleAuthHeader =
      getCaseInsensitiveHeader(reqHeaders, 'x-google-authorization') ||
      getCaseInsensitiveHeader(reqHeaders, 'x-workspace-authorization') ||
      '';
    const userEmailHeader = getCaseInsensitiveHeader(reqHeaders, 'x-user-email');
    const disabledHeader = getCaseInsensitiveHeader(reqHeaders, 'x-disabled-apps');
    const disabledConnectorIds = disabledHeader
      ? disabledHeader.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 50)
      : [];

    // POST /api/connectors/toggle
    if (method === 'POST' && path === '/api/connectors/toggle') {
      const parsed = parseEventJsonBodyLimited(event?.body, 64 * 1024);
      if (!parsed.ok) {
        return {
          statusCode: parsed.status,
          headers: responseHeaders,
          body: JSON.stringify({ error: parsed.code, message: parsed.error, requestId: correlationId }),
        };
      }
      const body = parsed.value;
      const connectorId = String(body?.connectorId || '').trim().toLowerCase().slice(0, 64);
      const enabled = Boolean(body?.enabled);
      if (!connectorId || !/^[a-z0-9_-]+$/.test(connectorId)) {
        return {
          statusCode: 400,
          headers: responseHeaders,
          body: JSON.stringify({ error: 'INVALID_REQUEST', message: 'Valid connectorId is required.', requestId: correlationId }),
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
      let decodedConnector = '';
      try {
        decodedConnector = decodeURIComponent(disconnectMatch[1] || '');
      } catch {
        return {
          statusCode: 400,
          headers: responseHeaders,
          body: JSON.stringify({ error: 'INVALID_REQUEST', message: 'Malformed connectorId encoding.', requestId: correlationId }),
        };
      }
      const connectorId = decodedConnector.trim().toLowerCase().slice(0, 64);
      if (!connectorId || !/^[a-z0-9_-]+$/.test(connectorId)) {
        return {
          statusCode: 400,
          headers: responseHeaders,
          body: JSON.stringify({ error: 'INVALID_REQUEST', message: 'Valid connectorId is required.', requestId: correlationId }),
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
      body: JSON.stringify({ error: 'METHOD_NOT_ALLOWED', requestId: correlationId }),
    };
  } catch (err: any) {
    securityMonitor.record({
      type: 'provider_failure',
      severity: 'medium',
      service: 'connectors',
      detectionSource: 'netlify_function',
      correlationId,
      endpoint: '/api/connectors',
      remediationStatus: 'observed',
      summary: `Connectors evaluation failed: ${redactSecurityText(err, 180)}`,
    });
    return {
      statusCode: 500,
      headers: responseHeaders,
      body: JSON.stringify({
        checkedAt: new Date().toISOString(),
        source: 'backend',
        connectors: [],
        activeConnectors: [],
        error: 'Failed to evaluate active connectors.',
        requestId: correlationId,
      }),
    };
  }
};
