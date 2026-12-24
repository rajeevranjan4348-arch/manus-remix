import {
  PermissionsGatewayConfigError,
  permissionsGateway,
  type PermissionsGatewayService,
  type UserPolicyMode,
} from '../../server/permissionsGateway';
import {
  defaultDurableStore,
  type DurableExecutionStore,
  type DurableRequestContext,
} from '../../server/sandbox/durableStore';
import { parseJsonBodyLimited } from '../../server/limitedJsonBody';
import { verifyBearerToken } from '../../src/middleware/auth';
import {
  enforceEndpointRateLimit,
  extractClientFingerprint,
  resolveCorrelationId,
  secureJsonResponse,
} from '../../server/security/apiSecurityGateway';
import { redactSecurityText, securityMonitor } from '../../server/security/securityMonitor';

const VALID_USER_POLICY_MODES = new Set<UserPolicyMode>([
  'default',
  'always_require_approval',
  'auto_allow_non_destructive',
  'deny',
]);

const MAX_PERMISSIONS_BODY_BYTES = 256 * 1024; // 256 KiB hard streamed limit

function mapGatewayError(err: unknown, correlationId: string): Response {
  if (err instanceof PermissionsGatewayConfigError) {
    return secureJsonResponse(
      {
        success: false,
        error: err.message,
        code: err.code,
        requestId: correlationId,
      },
      err.statusCode,
      correlationId,
    );
  }
  securityMonitor.record({
    type: 'provider_failure',
    severity: 'medium',
    service: 'permissions-gateway',
    detectionSource: 'netlify_function',
    correlationId,
    endpoint: '/api/permissions',
    remediationStatus: 'observed',
    summary: `Permissions gateway error: ${redactSecurityText(err, 180)}`,
  });
  return secureJsonResponse(
    {
      success: false,
      error: 'Unexpected permissions gateway error.',
      code: 'PERMISSIONS_ERROR',
      requestId: correlationId,
    },
    500,
    correlationId,
  );
}

async function parsePermissionsBody(
  req: Request,
  correlationId: string,
  userId: string,
  endpoint: string,
): Promise<{ ok: true; body: Record<string, any> } | { ok: false; response: Response }> {
  const parsed = await parseJsonBodyLimited(req, MAX_PERMISSIONS_BODY_BYTES);
  if (!parsed.ok) {
    securityMonitor.record({
      type: 'payload_rejected',
      severity: parsed.status === 413 ? 'medium' : 'low',
      service: 'permissions-gateway',
      detectionSource: 'limited_json_parser',
      correlationId,
      actor: userId,
      endpoint,
      remediationStatus: 'blocked',
      summary: `Rejected permissions request payload (${parsed.code}).`,
    });
    return {
      ok: false,
      response: secureJsonResponse(
        { error: parsed.error, code: parsed.code, requestId: correlationId },
        parsed.status,
        correlationId,
      ),
    };
  }
  if (!parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) {
    return {
      ok: false,
      response: secureJsonResponse(
        { error: 'Expected a JSON object payload.', code: 'BAD_REQUEST', requestId: correlationId },
        400,
        correlationId,
      ),
    };
  }
  return { ok: true, body: parsed.value as Record<string, any> };
}

export async function handlePermissionsRequest(
  req: Request,
  gateway: PermissionsGatewayService = permissionsGateway,
  store: DurableExecutionStore = defaultDurableStore,
): Promise<Response> {
  const correlationId = resolveCorrelationId((name) => req.headers.get(name));
  const fingerprint = extractClientFingerprint((name) => req.headers.get(name));

  const decodedToken = await verifyBearerToken(req.headers.get('authorization') || undefined);
  if (!decodedToken?.uid) {
    securityMonitor.record({
      type: 'auth_failure',
      severity: 'medium',
      service: 'permissions-gateway',
      detectionSource: 'netlify_function',
      correlationId,
      actor: fingerprint,
      endpoint: '/api/permissions',
      remediationStatus: 'blocked',
      summary: 'Blocked unauthenticated request to permissions gateway.',
    });
    return secureJsonResponse(
      { error: 'Authentication required.', code: 'UNAUTHENTICATED', requestId: correlationId },
      401,
      correlationId,
    );
  }

  const authenticatedUserId = decodedToken.uid;
  const rateCheck = await enforceEndpointRateLimit({
    bucketKey: `permissions:${authenticatedUserId}`,
    limit: 90,
    windowSeconds: 60,
    service: 'permissions-gateway',
    endpoint: '/api/permissions',
    correlationId,
    actor: authenticatedUserId,
  });
  if (!rateCheck.allowed) {
    return secureJsonResponse(
      { error: rateCheck.error, code: rateCheck.code, requestId: correlationId },
      rateCheck.status,
      correlationId,
      rateCheck.retryAfterSeconds ? { 'Retry-After': String(rateCheck.retryAfterSeconds) } : undefined,
    );
  }

  const url = new URL(req.url);
  const path = url.pathname
    .replace(/^\/\.netlify\/functions\/permissions/, '')
    .replace(/^\/api\/permissions/, '');

  const rawAuth = req.headers.get('authorization') || '';
  const bearerToken = rawAuth.toLowerCase().startsWith('bearer ') ? rawAuth.slice(7).trim() : '';
  const durableCtx: DurableRequestContext = {
    userId: authenticatedUserId,
    authToken: bearerToken && !bearerToken.startsWith('guest_') ? bearerToken : undefined,
  };

  try {
    // GET /health: inspect cryptographic secret readiness without revealing secret material.
    if (req.method === 'GET' && path === '/health') {
      const readiness = gateway.validateSecretReadiness();
      return secureJsonResponse(
        {
          success: true,
          ...readiness,
          persistenceMode: store.getMode(durableCtx),
          requestId: correlationId,
        },
        200,
        correlationId,
      );
    }

    // GET /policies: authenticated callers may inspect the static policy catalog.
    if (req.method === 'GET' && (path === '/policies' || path === '' || path === '/')) {
      return secureJsonResponse({ success: true, policies: gateway.getAllPolicies(), requestId: correlationId }, 200, correlationId);
    }

    // GET /user-policies: list authenticated user's custom per-tool permission policies.
    if (req.method === 'GET' && path === '/user-policies') {
      const userPolicies = await gateway.listUserPoliciesDurable(durableCtx);
      return secureJsonResponse({ success: true, policies: userPolicies, requestId: correlationId }, 200, correlationId);
    }

    // POST /user-policies: create or update a user-specific permission policy.
    if (req.method === 'POST' && path === '/user-policies') {
      const parsed = await parsePermissionsBody(req, correlationId, authenticatedUserId, '/api/permissions/user-policies');
      if (!parsed.ok) return parsed.response;
      const body = parsed.body;
      if (
        typeof body.toolName !== 'string' ||
        !body.toolName.trim() ||
        !VALID_USER_POLICY_MODES.has(body.mode)
      ) {
        return secureJsonResponse(
          {
            error: 'Valid toolName and mode (default | always_require_approval | auto_allow_non_destructive | deny) are required.',
            code: 'INVALID_USER_POLICY',
            requestId: correlationId,
          },
          400,
          correlationId,
        );
      }
      if (body.userId !== undefined && body.userId !== authenticatedUserId) {
        securityMonitor.record({
          type: 'authz_denied',
          severity: 'high',
          service: 'permissions-gateway',
          detectionSource: 'ownership_check',
          correlationId,
          actor: authenticatedUserId,
          endpoint: '/api/permissions/user-policies',
          remediationStatus: 'blocked',
          summary: 'Blocked cross-user policy mutation attempt.',
        });
        return secureJsonResponse(
          { error: 'Policy owner does not match the authenticated user.', code: 'FORBIDDEN', requestId: correlationId },
          403,
          correlationId,
        );
      }
      const isGuestSession =
        authenticatedUserId.startsWith('guest_') ||
        decodedToken.firebase?.sign_in_provider === 'anonymous';
      if (isGuestSession && body.mode !== 'deny' && body.mode !== 'always_require_approval') {
        return secureJsonResponse(
          {
            error: 'Guest sessions cannot weaken tool permission policies. Sign in to relax policies.',
            code: 'GUEST_POLICY_MUTATION_FORBIDDEN',
            requestId: correlationId,
          },
          403,
          correlationId,
        );
      }
      const saved = await gateway.setUserPolicyDurable(durableCtx, {
        toolName: body.toolName.slice(0, 100),
        mode: body.mode,
        note: typeof body.note === 'string' ? body.note.slice(0, 300) : undefined,
      });
      await gateway.recordSecurityAuditDurable(
        durableCtx,
        {
          action: 'set_user_policy',
          category: 'admin_action',
          resourceId: saved.policyId,
          status: 'succeeded',
          details: { toolName: saved.toolName, mode: saved.mode },
        },
        store,
      );
      return secureJsonResponse({ success: true, policy: saved, requestId: correlationId }, 200, correlationId);
    }

    // GET /history: return authenticated user's durable approval/rejection/revocation history.
    if (req.method === 'GET' && path === '/history') {
      const limitParam = parseInt(url.searchParams.get('limit') || '50', 10);
      const limit = Math.min(100, Math.max(1, isNaN(limitParam) ? 50 : limitParam));
      const history = await gateway.listApprovalHistoryDurable(durableCtx, limit);
      const sanitizedHistory = history.map(({ parametersHash: _ph, ...rest }) => rest);
      return secureJsonResponse({ success: true, history: sanitizedHistory, requestId: correlationId }, 200, correlationId);
    }

    // GET /audit: return only the authenticated user's own durable & in-memory audit records.
    if (req.method === 'GET' && path === '/audit') {
      const limitParam = parseInt(url.searchParams.get('limit') || '50', 10);
      const limit = Math.min(100, Math.max(1, isNaN(limitParam) ? 50 : limitParam));
      const durableAudit = await gateway.listAuditDurable(durableCtx, limit, store);
      const memoryAudit = gateway.getAuditLog(limit, authenticatedUserId);
      return secureJsonResponse(
        {
          success: true,
          auditLog: durableAudit.length > 0 ? durableAudit : memoryAudit,
          durableAuditLog: durableAudit,
          requestId: correlationId,
        },
        200,
        correlationId,
      );
    }

    if (req.method === 'POST' && path === '/evaluate') {
      const parsed = await parsePermissionsBody(req, correlationId, authenticatedUserId, '/api/permissions/evaluate');
      if (!parsed.ok) return parsed.response;
      const body = parsed.body;
      if (typeof body.toolName !== 'string' || !body.toolName.trim()) {
        return secureJsonResponse({ error: 'toolName string is required.', code: 'INVALID_TOOL_NAME', requestId: correlationId }, 400, correlationId);
      }
      if (body.userId !== undefined && body.userId !== authenticatedUserId) {
        securityMonitor.record({
          type: 'authz_denied',
          severity: 'high',
          service: 'permissions-gateway',
          detectionSource: 'ownership_check',
          correlationId,
          actor: authenticatedUserId,
          endpoint: '/api/permissions/evaluate',
          remediationStatus: 'blocked',
          summary: 'Blocked cross-user permission evaluation spoofing attempt.',
        });
        return secureJsonResponse({ error: 'Permission request owner does not match the authenticated user.', code: 'FORBIDDEN', requestId: correlationId }, 403, correlationId);
      }
      const toolName = body.toolName.slice(0, 100).trim();
      const args = body.args && typeof body.args === 'object' && !Array.isArray(body.args) ? body.args : {};
      const target = typeof body.target === 'string' ? body.target.slice(0, 256) : undefined;
      const approvalToken = typeof body.approvalToken === 'string' ? body.approvalToken.slice(0, 128) : undefined;
      const evaluation = await gateway.evaluateActionDurable(
        { toolName, args, userId: authenticatedUserId, target, approvalToken },
        durableCtx,
        store,
      );
      const clientChallenge = evaluation.challenge
        ? (({ parametersHash: _ph, ...rest }) => rest)(evaluation.challenge)
        : undefined;
      return secureJsonResponse(
        { success: true, ...evaluation, ...(clientChallenge ? { challenge: clientChallenge } : {}), requestId: correlationId },
        200,
        correlationId,
      );
    }

    if (req.method === 'POST' && path === '/approve') {
      const parsed = await parsePermissionsBody(req, correlationId, authenticatedUserId, '/api/permissions/approve');
      if (!parsed.ok) return parsed.response;
      const body = parsed.body;
      if (typeof body.challengeId !== 'string' || typeof body.confirmed !== 'boolean') {
        return secureJsonResponse({ error: 'challengeId string and confirmed boolean are required.', code: 'INVALID_APPROVAL_REQUEST', requestId: correlationId }, 400, correlationId);
      }
      if (body.userId !== undefined && body.userId !== authenticatedUserId) {
        securityMonitor.record({
          type: 'authz_denied',
          severity: 'high',
          service: 'permissions-gateway',
          detectionSource: 'ownership_check',
          correlationId,
          actor: authenticatedUserId,
          endpoint: '/api/permissions/approve',
          remediationStatus: 'blocked',
          summary: 'Blocked cross-user challenge approval attempt.',
        });
        return secureJsonResponse({ error: 'Approval owner does not match the authenticated user.', code: 'FORBIDDEN', requestId: correlationId }, 403, correlationId);
      }
      const resolution = await gateway.resolveChallengeDurable(
        {
          challengeId: body.challengeId.slice(0, 128),
          confirmed: body.confirmed,
          userId: authenticatedUserId,
          reason: typeof body.reason === 'string' ? body.reason.slice(0, 300) : undefined,
        },
        durableCtx,
        store,
      );
      return secureJsonResponse({ ...resolution, requestId: correlationId }, resolution.success ? 200 : 400, correlationId);
    }

    if (req.method === 'POST' && path === '/revoke') {
      const parsed = await parsePermissionsBody(req, correlationId, authenticatedUserId, '/api/permissions/revoke');
      if (!parsed.ok) return parsed.response;
      const body = parsed.body;
      if (typeof body.challengeId !== 'string' || !body.challengeId.trim()) {
        return secureJsonResponse({ error: 'challengeId string is required.', code: 'INVALID_REVOKE_REQUEST', requestId: correlationId }, 400, correlationId);
      }
      if (body.userId !== undefined && body.userId !== authenticatedUserId) {
        securityMonitor.record({
          type: 'authz_denied',
          severity: 'high',
          service: 'permissions-gateway',
          detectionSource: 'ownership_check',
          correlationId,
          actor: authenticatedUserId,
          endpoint: '/api/permissions/revoke',
          remediationStatus: 'blocked',
          summary: 'Blocked cross-user challenge revocation attempt.',
        });
        return secureJsonResponse({ error: 'Revocation owner does not match the authenticated user.', code: 'FORBIDDEN', requestId: correlationId }, 403, correlationId);
      }
      const revocation = await gateway.revokeChallengeDurable(
        {
          challengeId: body.challengeId.slice(0, 128),
          userId: authenticatedUserId,
          reason: typeof body.reason === 'string' ? body.reason.slice(0, 300) : undefined,
        },
        durableCtx,
        store,
      );
      return secureJsonResponse({ ...revocation, requestId: correlationId }, revocation.success ? 200 : 400, correlationId);
    }

    if (req.method === 'POST' && path === '/verify') {
      const parsed = await parsePermissionsBody(req, correlationId, authenticatedUserId, '/api/permissions/verify');
      if (!parsed.ok) return parsed.response;
      const body = parsed.body;
      if (typeof body.approvalToken !== 'string' || typeof body.toolName !== 'string') {
        return secureJsonResponse({ error: 'approvalToken and toolName are required.', code: 'INVALID_VERIFICATION_REQUEST', requestId: correlationId }, 400, correlationId);
      }
      if (body.userId !== undefined && body.userId !== authenticatedUserId) {
        securityMonitor.record({
          type: 'authz_denied',
          severity: 'high',
          service: 'permissions-gateway',
          detectionSource: 'ownership_check',
          correlationId,
          actor: authenticatedUserId,
          endpoint: '/api/permissions/verify',
          remediationStatus: 'blocked',
          summary: 'Blocked cross-user approval token verification attempt.',
        });
        return secureJsonResponse({ error: 'Verification owner does not match the authenticated user.', code: 'FORBIDDEN', requestId: correlationId }, 403, correlationId);
      }
      const verification = await gateway.verifyApprovalTokenDurable(
        {
          approvalToken: body.approvalToken.slice(0, 128),
          toolName: body.toolName.slice(0, 100),
          args: body.args && typeof body.args === 'object' && !Array.isArray(body.args) ? body.args : {},
          userId: authenticatedUserId,
        },
        durableCtx,
        store,
      );
      if (!verification.valid) {
        securityMonitor.record({
          type: 'authz_denied',
          severity: 'medium',
          service: 'permissions-gateway',
          detectionSource: 'token_verification',
          correlationId,
          actor: authenticatedUserId,
          endpoint: '/api/permissions/verify',
          remediationStatus: 'blocked',
          summary: `Rejected approval token for '${body.toolName.slice(0, 60)}': ${verification.reason}`,
        });
      }
      return secureJsonResponse({ ...verification, requestId: correlationId }, verification.valid ? 200 : 403, correlationId);
    }

    return secureJsonResponse({ error: 'Route not found in permissions gateway.', code: 'NOT_FOUND', requestId: correlationId }, 404, correlationId);
  } catch (err) {
    return mapGatewayError(err, correlationId);
  }
}

export default async (req: Request) => handlePermissionsRequest(req);
