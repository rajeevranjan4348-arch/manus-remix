import { resolveBackendGoogleIntegrations } from '../../server/workspaceIntegrationsHandler';
import {
  buildApiSecurityHeaders,
  enforceEndpointRateLimit,
  extractClientFingerprint,
  getCaseInsensitiveHeader,
  resolveCorrelationId,
} from '../../server/security/apiSecurityGateway';
import { redactSecurityText, securityMonitor } from '../../server/security/securityMonitor';

export const handler = async (event: any) => {
  const reqHeaders = event?.headers || {};
  const correlationId = resolveCorrelationId((name) => getCaseInsensitiveHeader(reqHeaders, name));
  const headers = buildApiSecurityHeaders(correlationId);

  try {
    const method = String(event?.httpMethod || 'GET').toUpperCase();
    if (method !== 'GET') {
      return {
        statusCode: 405,
        headers,
        body: JSON.stringify({ error: 'METHOD_NOT_ALLOWED', requestId: correlationId }),
      };
    }

    const fingerprint = extractClientFingerprint((name) => getCaseInsensitiveHeader(reqHeaders, name));
    const rateCheck = await enforceEndpointRateLimit({
      bucketKey: `workspace-integrations:${fingerprint}`,
      limit: 60,
      windowSeconds: 60,
      service: 'workspace-integrations',
      endpoint: '/api/workspace-integrations',
      correlationId,
      actor: fingerprint,
    });
    if (!rateCheck.allowed) {
      return {
        statusCode: rateCheck.status,
        headers: {
          ...headers,
          ...(rateCheck.retryAfterSeconds ? { 'Retry-After': String(rateCheck.retryAfterSeconds) } : {}),
        },
        body: JSON.stringify({
          authenticated: false,
          accountEmail: null,
          checkedAt: new Date().toISOString(),
          source: 'backend',
          integrations: [],
          error: rateCheck.error,
          code: rateCheck.code,
          requestId: correlationId,
        }),
      };
    }

    const authHeader = getCaseInsensitiveHeader(reqHeaders, 'authorization');
    const userEmailHeader = getCaseInsensitiveHeader(reqHeaders, 'x-user-email');
    const disabledHeader = getCaseInsensitiveHeader(reqHeaders, 'x-disabled-apps');
    const disabledAppIds = disabledHeader
      ? String(disabledHeader)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 50)
      : [];

    const payload = await resolveBackendGoogleIntegrations({
      authorizationHeader: authHeader,
      userEmailHeader,
      disabledAppIds,
    });

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify(payload),
    };
  } catch (err: any) {
    securityMonitor.record({
      type: 'provider_failure',
      severity: 'medium',
      service: 'workspace-integrations',
      detectionSource: 'netlify_function',
      correlationId,
      endpoint: '/api/workspace-integrations',
      remediationStatus: 'observed',
      summary: `Workspace integrations check failed: ${redactSecurityText(err, 180)}`,
    });
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({
        authenticated: false,
        accountEmail: null,
        checkedAt: new Date().toISOString(),
        source: 'backend',
        integrations: [],
        error: 'Failed to inspect Google integrations.',
        requestId: correlationId,
      }),
    };
  }
};
