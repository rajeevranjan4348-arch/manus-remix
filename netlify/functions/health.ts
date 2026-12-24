import {
  enforceEndpointRateLimit,
  extractClientFingerprint,
  resolveCorrelationId,
  secureJsonResponse,
} from '../../server/security/apiSecurityGateway';
import { selfHealingEngine } from '../../server/security/selfHealingEngine';

/** Minimal liveness probe by default; `?deep=true` exposes non-secret circuit-breaker & self-healing summary. */
export default async (req: Request) => {
  const requestId = resolveCorrelationId((name) => req.headers.get(name));
  const healthHeaders = { 'Cache-Control': 'no-store' };
  if (req.method !== 'GET') {
    return secureJsonResponse({ ok: false, code: 'METHOD_NOT_ALLOWED', requestId }, 405, requestId, healthHeaders);
  }

  let deep = false;
  try {
    const url = new URL(req.url);
    deep = url.searchParams.get('deep') === 'true';
  } catch {
    deep = false;
  }

  if (deep) {
    const fingerprint = extractClientFingerprint((name) => req.headers.get(name));
    const rateCheck = await enforceEndpointRateLimit({
      bucketKey: `health-deep:${fingerprint}`,
      limit: 30,
      windowSeconds: 60,
      service: 'health',
      endpoint: '/api/health?deep=true',
      correlationId: requestId,
      actor: fingerprint,
    });
    if (!rateCheck.allowed) {
      return secureJsonResponse(
        { ok: false, code: rateCheck.code, error: rateCheck.error, requestId },
        rateCheck.status,
        requestId,
        {
          ...healthHeaders,
          ...(rateCheck.retryAfterSeconds ? { 'Retry-After': String(rateCheck.retryAfterSeconds) } : {}),
        },
      );
    }

    const summary = selfHealingEngine.getHealthSummary();
    return secureJsonResponse(
      {
        ok: summary.status !== 'unhealthy',
        status: summary.status,
        service: 'ai-app-function',
        generatedAt: summary.checkedAt,
        requestId,
        circuitBreakers: summary.circuitBreakers.map((cb) => ({
          serviceName: cb.serviceName,
          state: cb.state,
          failureCount: cb.failureCount,
          timeUntilResetMs: cb.timeUntilResetMs,
        })),
        securitySummary: summary.securitySummary,
      },
      summary.status === 'unhealthy' ? 503 : 200,
      requestId,
      healthHeaders,
    );
  }

  return secureJsonResponse(
    {
      ok: true,
      service: 'ai-app-function',
      generatedAt: new Date().toISOString(),
      requestId,
    },
    200,
    requestId,
    healthHeaders,
  );
};
