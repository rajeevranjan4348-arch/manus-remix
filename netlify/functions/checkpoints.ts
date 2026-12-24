import crypto from 'crypto';
import { verifyBearerToken } from '../../src/middleware/auth';
import { parseJsonBodyLimited } from '../../server/limitedJsonBody';
import {
  enforceEndpointRateLimit,
  extractClientFingerprint,
  resolveCorrelationId,
  secureJsonResponse,
} from '../../server/security/apiSecurityGateway';
import { securityMonitor } from '../../server/security/securityMonitor';

export interface ServerCheckpointData {
  id: string;
  taskId: string;
  conversationId: string;
  userId: string;
  stepIndex: number;
  totalSteps: number;
  stepLabel: string;
  status: 'in_progress' | 'completed' | 'interrupted' | 'failed';
  completedToolCalls: Array<{ toolName: string; args: Record<string, unknown>; outputSummary: string; executedAt?: string }>;
  accumulatedResult: string;
  stateSnapshot?: Record<string, unknown>;
  checksum: string;
  timestamp: string;
  resumedAt?: string;
}

// Serverless memory is only a best-effort cache; Firestore remains the durable client store.
// The key is always derived from verified identity, never from a caller-supplied user ID.
const checkpointStore = new Map<string, ServerCheckpointData>();
const MAX_CHECKPOINT_CACHE_ENTRIES = 1000;
const MAX_CHECKPOINTS_PER_USER = 50;
const statuses = ['in_progress', 'completed', 'interrupted', 'failed'] as const;
const validId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(value);

function calculateChecksum(cp: Partial<ServerCheckpointData>): string {
  const content = `${cp.taskId}:${cp.stepIndex}:${(cp.completedToolCalls || []).length}:${(cp.accumulatedResult || '').length}:${cp.status}`;
  return crypto.createHash('sha256').update(content).digest('hex').substring(0, 32);
}

function storeKey(userId: string, taskId: string): string {
  return `${userId}:${taskId}`;
}

function saveToBoundedCache(key: string, value: ServerCheckpointData): void {
  if (checkpointStore.has(key)) {
    checkpointStore.delete(key);
  } else {
    const userPrefix = `${value.userId}:`;
    let userCount = 0;
    let oldestUserKey: string | undefined;
    for (const existingKey of checkpointStore.keys()) {
      if (existingKey.startsWith(userPrefix)) {
        if (!oldestUserKey) oldestUserKey = existingKey;
        userCount += 1;
      }
    }
    if (userCount >= MAX_CHECKPOINTS_PER_USER && oldestUserKey) {
      checkpointStore.delete(oldestUserKey);
    } else if (checkpointStore.size >= MAX_CHECKPOINT_CACHE_ENTRIES) {
      const oldestKey = checkpointStore.keys().next().value;
      if (oldestKey) checkpointStore.delete(oldestKey);
    }
  }
  checkpointStore.set(key, value);
}

async function parseBody(
  req: Request,
  correlationId: string,
  actor: string,
): Promise<{ body?: any; response?: Response }> {
  const parsed = await parseJsonBodyLimited(req, 1024 * 1024);
  if (!parsed.ok) {
    securityMonitor.record({
      type: 'payload_rejected',
      severity: parsed.status === 413 ? 'medium' : 'low',
      service: 'checkpoints',
      detectionSource: 'limited_json_parser',
      correlationId,
      actor,
      endpoint: '/api/checkpoints',
      remediationStatus: 'blocked',
      summary: `Rejected checkpoint payload (${parsed.code}).`,
    });
    return {
      response: secureJsonResponse(
        { error: parsed.error, code: parsed.code, requestId: correlationId },
        parsed.status,
        correlationId,
      ),
    };
  }
  const body = parsed.value;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return {
      response: secureJsonResponse(
        { error: 'Expected a JSON object.', code: 'INVALID_PAYLOAD', requestId: correlationId },
        400,
        correlationId,
      ),
    };
  }
  return { body };
}

function hasValidToolCalls(value: unknown): value is ServerCheckpointData['completedToolCalls'] {
  return Array.isArray(value) && value.length <= 50 && value.every((call) =>
    Boolean(call) && typeof call === 'object' && !Array.isArray(call) &&
    typeof call.toolName === 'string' && call.toolName.trim().length > 0 && call.toolName.length <= 100 &&
    call.args !== null && typeof call.args === 'object' && !Array.isArray(call.args) &&
    typeof call.outputSummary === 'string' && call.outputSummary.length <= 5000 &&
    (call.executedAt === undefined || (typeof call.executedAt === 'string' && call.executedAt.length <= 64)),
  );
}

export default async (req: Request) => {
  const correlationId = resolveCorrelationId((name) => req.headers.get(name));
  const fingerprint = extractClientFingerprint((name) => req.headers.get(name));

  const decodedToken = await verifyBearerToken(req.headers.get('authorization') || undefined);
  if (!decodedToken?.uid) {
    securityMonitor.record({
      type: 'auth_failure',
      severity: 'medium',
      service: 'checkpoints',
      detectionSource: 'netlify_function',
      correlationId,
      actor: fingerprint,
      endpoint: '/api/checkpoints',
      remediationStatus: 'blocked',
      summary: 'Blocked unauthenticated request to checkpoints API.',
    });
    return secureJsonResponse(
      { error: 'Authentication required.', code: 'UNAUTHENTICATED', requestId: correlationId },
      401,
      correlationId,
    );
  }

  const userId = decodedToken.uid;
  const rateCheck = await enforceEndpointRateLimit({
    bucketKey: `checkpoints:${userId}`,
    limit: 90,
    windowSeconds: 60,
    service: 'checkpoints',
    endpoint: '/api/checkpoints',
    correlationId,
    actor: userId,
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
  const path = url.pathname.replace(/^\/\.netlify\/functions\/checkpoints/, '').replace(/^\/api\/checkpoints/, '');

  // POST /save: Save or update the authenticated user's checkpoint.
  if (req.method === 'POST' && (path === '/save' || path === '' || path === '/')) {
    const parsed = await parseBody(req, correlationId, userId);
    if (parsed.response) return parsed.response;
    const body = parsed.body;
    if (body.userId !== undefined && body.userId !== userId) {
      securityMonitor.record({
        type: 'authz_denied',
        severity: 'high',
        service: 'checkpoints',
        detectionSource: 'ownership_check',
        correlationId,
        actor: userId,
        endpoint: '/api/checkpoints/save',
        remediationStatus: 'blocked',
        summary: 'Blocked cross-user checkpoint ownership spoofing attempt.',
      });
      return secureJsonResponse(
        { error: 'Checkpoint owner does not match the authenticated user.', code: 'FORBIDDEN', requestId: correlationId },
        403,
        correlationId,
      );
    }
    if (!validId(body.taskId) || typeof body.stepIndex !== 'number' || !Number.isInteger(body.stepIndex) || body.stepIndex < 0 || body.stepIndex > 10000) {
      return secureJsonResponse(
        { error: 'A valid taskId and non-negative integer stepIndex are required.', code: 'INVALID_CHECKPOINT', requestId: correlationId },
        400,
        correlationId,
      );
    }
    const taskId = body.taskId;
    const conversationId = body.conversationId === undefined ? 'default' : body.conversationId;
    if (!validId(conversationId)) {
      return secureJsonResponse({ error: 'conversationId must be a valid ID.', code: 'INVALID_CHECKPOINT', requestId: correlationId }, 400, correlationId);
    }
    const totalSteps = body.totalSteps === undefined ? 5 : body.totalSteps;
    if (!Number.isInteger(totalSteps) || totalSteps < 1 || totalSteps > 10000 || body.stepIndex > totalSteps) {
      return secureJsonResponse({ error: 'totalSteps must be between 1 and 10000 and not less than stepIndex.', code: 'INVALID_CHECKPOINT', requestId: correlationId }, 400, correlationId);
    }
    const status = body.status === undefined ? 'in_progress' : body.status;
    if (!statuses.includes(status)) {
      return secureJsonResponse({ error: 'Invalid checkpoint status.', code: 'INVALID_CHECKPOINT', requestId: correlationId }, 400, correlationId);
    }
    if (body.completedToolCalls !== undefined && !hasValidToolCalls(body.completedToolCalls)) {
      return secureJsonResponse({ error: 'completedToolCalls contains invalid or oversized entries.', code: 'INVALID_CHECKPOINT', requestId: correlationId }, 400, correlationId);
    }
    if (body.accumulatedResult !== undefined && (typeof body.accumulatedResult !== 'string' || body.accumulatedResult.length > 500000)) {
      return secureJsonResponse({ error: 'accumulatedResult must be a string under 500,000 characters.', code: 'INVALID_CHECKPOINT', requestId: correlationId }, 400, correlationId);
    }
    if (body.stepLabel !== undefined && (typeof body.stepLabel !== 'string' || body.stepLabel.length > 300)) {
      return secureJsonResponse({ error: 'stepLabel must be a string under 300 characters.', code: 'INVALID_CHECKPOINT', requestId: correlationId }, 400, correlationId);
    }
    const stateSnapshot = body.stateSnapshot === undefined ? {} : body.stateSnapshot;
    if (!stateSnapshot || typeof stateSnapshot !== 'object' || Array.isArray(stateSnapshot) || JSON.stringify(stateSnapshot).length > 100000) {
      return secureJsonResponse({ error: 'stateSnapshot must be an object under 100KB.', code: 'INVALID_CHECKPOINT', requestId: correlationId }, 400, correlationId);
    }

    const key = storeKey(userId, taskId);
    const existing = checkpointStore.get(key);
    if (existing?.status === 'completed' && status !== 'completed') {
      return secureJsonResponse({ error: 'A completed checkpoint cannot be reopened.', code: 'TERMINAL_STATE', requestId: correlationId }, 409, correlationId);
    }
    if (existing && body.stepIndex < existing.stepIndex) {
      return secureJsonResponse({ error: 'A checkpoint cannot move to an earlier step.', code: 'STALE_CHECKPOINT', requestId: correlationId }, 409, correlationId);
    }

    const completedToolCalls = body.completedToolCalls || [];
    const accumulatedResult = body.accumulatedResult || '';
    const checkpoint: ServerCheckpointData = {
      id: `chk_${taskId}`,
      taskId,
      conversationId,
      userId,
      stepIndex: body.stepIndex,
      totalSteps,
      stepLabel: body.stepLabel || `Step ${body.stepIndex}`,
      status,
      completedToolCalls,
      accumulatedResult,
      stateSnapshot,
      checksum: calculateChecksum({ taskId, stepIndex: body.stepIndex, completedToolCalls, accumulatedResult, status }),
      timestamp: new Date().toISOString(),
    };
    saveToBoundedCache(key, checkpoint);
    return secureJsonResponse({ success: true, checkpoint, requestId: correlationId }, 200, correlationId);
  }

  // GET /:taskId or GET /?taskId=...: only look up records scoped to the verified user.
  if (req.method === 'GET') {
    const taskId = url.searchParams.get('taskId') || path.replace(/^\//, '').split('/')[0];
    if (!validId(taskId)) {
      return secureJsonResponse({ error: 'A valid taskId is required.', code: 'MISSING_TASK_ID', requestId: correlationId }, 400, correlationId);
    }
    const cp = checkpointStore.get(storeKey(userId, taskId));
    if (!cp) return secureJsonResponse({ exists: false, checkpoint: null, requestId: correlationId }, 200, correlationId);
    const isValid = cp.checksum === calculateChecksum(cp);
    return secureJsonResponse({ exists: true, isValid, checkpoint: cp, requestId: correlationId }, 200, correlationId);
  }

  // POST /revalidate: Revalidate only a checkpoint owned by the authenticated user.
  if (req.method === 'POST' && path === '/revalidate') {
    const parsed = await parseBody(req, correlationId, userId);
    if (parsed.response) return parsed.response;
    const body = parsed.body;
    if (body.userId !== undefined && body.userId !== userId) {
      securityMonitor.record({
        type: 'authz_denied',
        severity: 'high',
        service: 'checkpoints',
        detectionSource: 'ownership_check',
        correlationId,
        actor: userId,
        endpoint: '/api/checkpoints/revalidate',
        remediationStatus: 'blocked',
        summary: 'Blocked cross-user checkpoint revalidation attempt.',
      });
      return secureJsonResponse({ error: 'Checkpoint owner does not match the authenticated user.', code: 'FORBIDDEN', requestId: correlationId }, 403, correlationId);
    }
    const taskId = body.taskId;
    if (!validId(taskId)) return secureJsonResponse({ error: 'A valid taskId is required.', code: 'MISSING_TASK_ID', requestId: correlationId }, 400, correlationId);
    const key = storeKey(userId, taskId);
    const cp = checkpointStore.get(key);
    if (!cp) return secureJsonResponse({ canResume: false, reason: 'No saved checkpoint found for this task ID.', checkpoint: null, requestId: correlationId }, 200, correlationId);
    if (cp.checksum !== calculateChecksum(cp)) {
      return secureJsonResponse({ canResume: false, reason: 'Checkpoint integrity verification failed.', checkpoint: null, requestId: correlationId }, 200, correlationId);
    }
    if (cp.status === 'completed') {
      return secureJsonResponse({ canResume: false, reason: 'Task is already fully completed.', checkpoint: cp, requestId: correlationId }, 200, correlationId);
    }
    const nextStepIndex = cp.stepIndex + 1;
    cp.resumedAt = new Date().toISOString();
    saveToBoundedCache(key, cp);
    return secureJsonResponse({ canResume: true, reason: `Checkpoint revalidated successfully. Ready to resume at step ${nextStepIndex} of ${cp.totalSteps}.`, nextStepIndex, checkpoint: cp, requestId: correlationId }, 200, correlationId);
  }

  // DELETE /:taskId: deletion is limited to the authenticated user's own checkpoint.
  if (req.method === 'DELETE') {
    const taskId = url.searchParams.get('taskId') || path.replace(/^\//, '').split('/')[0];
    if (!validId(taskId)) return secureJsonResponse({ error: 'A valid taskId is required.', code: 'MISSING_TASK_ID', requestId: correlationId }, 400, correlationId);
    checkpointStore.delete(storeKey(userId, taskId));
    return secureJsonResponse({ success: true, requestId: correlationId }, 200, correlationId);
  }

  return secureJsonResponse({ error: 'Route not found.', code: 'NOT_FOUND', requestId: correlationId }, 404, correlationId);
};
