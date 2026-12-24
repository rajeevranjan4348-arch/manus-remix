import {
  listStudySourcesForConnector,
  readIsolatedStudySource,
  type StudyConnectorId,
} from '../../server/studySourceService';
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

const VALID_STUDY_CONNECTORS = new Set<StudyConnectorId>([
  'local',
  'drive',
  'docs',
  'onedrive',
  'dropbox',
  'notion',
]);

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
        service: 'study-mode',
        detectionSource: 'netlify_function',
        correlationId,
        actor: extractClientFingerprint((name) => getCaseInsensitiveHeader(reqHeaders, name)),
        endpoint: '/api/study',
        remediationStatus: 'blocked',
        summary: 'Blocked unauthenticated Study Mode API request.',
      });
      return {
        statusCode: 401,
        headers: responseHeaders,
        body: JSON.stringify({
          ok: false,
          code: 'UNAUTHENTICATED',
          error: 'Authentication is required to access Study Mode sources.',
          requestId: correlationId,
        }),
      };
    }

    const rateCheck = await enforceEndpointRateLimit({
      bucketKey: `study:${decoded.uid}`,
      limit: 40,
      windowSeconds: 60,
      service: 'study-mode',
      endpoint: '/api/study',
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

    const googleAuthHeader =
      getCaseInsensitiveHeader(reqHeaders, 'x-google-authorization') ||
      getCaseInsensitiveHeader(reqHeaders, 'x-workspace-authorization') ||
      '';
    const userEmailHeader = getCaseInsensitiveHeader(reqHeaders, 'x-user-email') || decoded.email || '';

    const parsed = parseEventJsonBodyLimited(event?.body, Math.floor(5.5 * 1024 * 1024));
    if (!parsed.ok) {
      return {
        statusCode: parsed.status,
        headers: responseHeaders,
        body: JSON.stringify({
          ok: false,
          code: 'INVALID_REQUEST',
          error:
            parsed.status === 413
              ? 'Selected document exceeds the 5.5 MB serverless transport limit.'
              : parsed.error,
          requestId: correlationId,
        }),
      };
    }

    const body = parsed.value;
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
          requestId: correlationId,
        }),
      };
    }

    if (rawPath.endsWith('/sources')) {
      const result = await listStudySourcesForConnector({
        userId: decoded.uid,
        connectorId,
        query: typeof body?.query === 'string' ? body.query.slice(0, 200) : undefined,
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
        sourceId: typeof body?.sourceId === 'string' ? body.sourceId.slice(0, 256) : undefined,
        sourceName: typeof body?.sourceName === 'string' ? body.sourceName.slice(0, 256) : undefined,
        mimeType: typeof body?.mimeType === 'string' ? body.mimeType.slice(0, 128) : undefined,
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
      body: JSON.stringify({ ok: false, error: 'Unknown Study Mode endpoint.', requestId: correlationId }),
    };
  } catch (err: any) {
    securityMonitor.record({
      type: 'provider_failure',
      severity: 'medium',
      service: 'study-mode',
      detectionSource: 'netlify_function',
      correlationId,
      endpoint: '/api/study',
      remediationStatus: 'observed',
      summary: `Study Mode server error: ${redactSecurityText(err, 180)}`,
    });
    return {
      statusCode: 500,
      headers: responseHeaders,
      body: JSON.stringify({
        ok: false,
        code: 'SOURCE_UNREADABLE',
        error: 'Study Mode encountered a server error while reading the selected source.',
        requestId: correlationId,
      }),
    };
  }
};
