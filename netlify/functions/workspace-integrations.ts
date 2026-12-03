import { resolveBackendGoogleIntegrations } from '../../server/workspaceIntegrationsHandler';
import { checkSharedRateLimit } from '../../server/distributedRateLimiter';
import { verifyBearerToken } from '../../src/middleware/auth';

export const handler = async (event: any) => {
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  };

  try {
    const reqHeaders = event?.headers || {};
    const authHeader =
      reqHeaders.authorization || reqHeaders.Authorization || '';
    const userEmailHeader =
      reqHeaders['x-user-email'] || reqHeaders['X-User-Email'] || '';
    const disabledHeader =
      reqHeaders['x-disabled-apps'] || reqHeaders['X-Disabled-Apps'] || '';
    const disabledAppIds = disabledHeader
      ? String(disabledHeader)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

    // SECURITY: this handler performs outbound calls to Google tokeninfo on
    // behalf of the caller, so both authenticated and anonymous traffic are
    // throttled (per verified uid when present, per client IP otherwise).
    const decoded = await verifyBearerToken(authHeader || undefined);
    const clientIp = String(
      reqHeaders['x-nf-client-connection-ip'] ||
        reqHeaders['x-nf-client-connection-Ip'] ||
        reqHeaders['x-forwarded-for'] ||
        'unknown'
    )
      .split(',')[0]
      .trim()
      .slice(0, 64) || 'unknown';
    const rateLimit = await checkSharedRateLimit(
      decoded?.uid ? `workspace-integrations:${decoded.uid}` : `workspace-integrations-ip:${clientIp}`,
      20,
      60
    );
    if (rateLimit.unavailable) {
      return {
        statusCode: 503,
        headers: { ...headers, 'Retry-After': String(rateLimit.retryAfterSeconds) },
        body: JSON.stringify({ authenticated: false, integrations: [], error: 'Service temporarily unavailable.', code: 'RATE_LIMIT_UNAVAILABLE' }),
      };
    }
    if (!rateLimit.allowed) {
      return {
        statusCode: 429,
        headers: { ...headers, 'Retry-After': String(rateLimit.retryAfterSeconds) },
        body: JSON.stringify({ authenticated: false, integrations: [], error: 'Too many requests. Please wait a moment.', code: 'RATE_LIMITED' }),
      };
    }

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
    // SECURITY: log details server-side; never reflect internal error strings to clients.
    console.error('[workspace-integrations] failed:', err instanceof Error ? err.message : 'unknown error');
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({
        authenticated: false,
        accountEmail: null,
        checkedAt: new Date().toISOString(),
        source: 'backend',
        integrations: [],
        error: 'Failed to inspect Google integrations',
      }),
    };
  }
};
