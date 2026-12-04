import type { IncomingMessage, ServerResponse } from 'http';
import { verifyBearerToken } from '../src/middleware/auth';
import { getOrCreateUser } from '../src/db/users';
import {
  deleteConversationInSql,
  deleteMessagesInSql,
  deleteProjectInSql,
  getUserProfileWithCountsFromSql,
  listConversationMessagesFromSql,
  listUserConversationsFromSql,
  listUserProjectsFromSql,
  upsertConversationInSql,
  upsertMessageInSql,
  upsertProjectInSql,
} from '../src/db/queries';
import {
  applyNodeSecurityHeaders,
  enforceEndpointRateLimit,
  extractClientFingerprint,
  getCaseInsensitiveHeader,
  readNodeJsonBodyLimited,
  resolveCorrelationId,
} from './security/apiSecurityGateway';
import { redactSecurityText, securityMonitor } from './security/securityMonitor';

const MAX_SQL_BODY_BYTES = 1024 * 1024; // 1 MiB

function sendJson(res: ServerResponse, statusCode: number, payload: unknown, correlationId: string) {
  res.statusCode = statusCode;
  applyNodeSecurityHeaders(res, correlationId);
  res.end(JSON.stringify(payload));
}

export async function handleCloudSqlApiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  urlPath: string,
): Promise<boolean> {
  if (!urlPath.startsWith('/api/sql/')) {
    return false;
  }

  const headerGetter = (name: string) => getCaseInsensitiveHeader(req.headers, name);
  const correlationId = resolveCorrelationId(headerGetter);
  const fingerprint = extractClientFingerprint(headerGetter);

  const decodedUser = await verifyBearerToken(req.headers.authorization);
  if (!decodedUser || !decodedUser.uid) {
    securityMonitor.record({
      type: 'auth_failure',
      severity: 'medium',
      service: 'cloud-sql-api',
      detectionSource: 'node_route',
      correlationId,
      actor: fingerprint,
      endpoint: urlPath,
      remediationStatus: 'blocked',
      summary: 'Blocked unauthenticated request to Cloud SQL API.',
    });
    sendJson(res, 401, { error: 'Unauthorized: Missing or invalid token', requestId: correlationId }, correlationId);
    return true;
  }

  const uid = decodedUser.uid;
  const rateCheck = await enforceEndpointRateLimit({
    bucketKey: `sql:${uid}`,
    limit: 120,
    windowSeconds: 60,
    service: 'cloud-sql-api',
    endpoint: urlPath,
    correlationId,
    actor: uid,
  });
  if (!rateCheck.allowed) {
    if (rateCheck.retryAfterSeconds) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
    }
    sendJson(res, rateCheck.status, { error: rateCheck.error, code: rateCheck.code, requestId: correlationId }, correlationId);
    return true;
  }

  const email = decodedUser.email || `${uid}@deku.user`;
  const displayName = decodedUser.name || null;

  const parseBodyOrReply = async (): Promise<Record<string, any> | null> => {
    const parsed = await readNodeJsonBodyLimited(req, MAX_SQL_BODY_BYTES);
    if (!parsed.ok) {
      securityMonitor.record({
        type: 'payload_rejected',
        severity: parsed.status === 413 ? 'medium' : 'low',
        service: 'cloud-sql-api',
        detectionSource: 'node_route',
        correlationId,
        actor: uid,
        endpoint: urlPath,
        remediationStatus: 'blocked',
        summary: `Rejected Cloud SQL request body (${parsed.code}).`,
      });
      sendJson(res, parsed.status, { error: parsed.error, code: parsed.code, requestId: correlationId }, correlationId);
      return null;
    }
    return parsed.value;
  };

  try {
    // POST /api/sql/users/sync — Link & upsert Firebase Auth user into PostgreSQL
    if (urlPath === '/api/sql/users/sync' && req.method === 'POST') {
      const body = await parseBodyOrReply();
      if (!body) return true;
      const userRecord = await getOrCreateUser(
        uid,
        typeof body.email === 'string' && body.email ? body.email.slice(0, 254) : email,
        typeof body.displayName === 'string' ? body.displayName.slice(0, 140) : displayName,
      );
      sendJson(res, 200, { ok: true, user: userRecord, requestId: correlationId }, correlationId);
      return true;
    }

    // GET /api/sql/users/me — Get relational user profile & counts
    if (urlPath === '/api/sql/users/me' && req.method === 'GET') {
      await getOrCreateUser(uid, email, displayName);
      const profile = await getUserProfileWithCountsFromSql(uid);
      sendJson(res, 200, { ok: true, ...profile, requestId: correlationId }, correlationId);
      return true;
    }

    // GET /api/sql/conversations — List user's conversations from Cloud SQL
    if (urlPath === '/api/sql/conversations' && req.method === 'GET') {
      const queryParams = new URLSearchParams(req.url?.split('?')[1] || '');
      const rawLimit = Number(queryParams.get('limit') || '50');
      const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(1, Math.floor(rawLimit))) : 50;
      const rows = await listUserConversationsFromSql(uid, limit);
      sendJson(res, 200, { ok: true, conversations: rows, requestId: correlationId }, correlationId);
      return true;
    }

    // POST /api/sql/conversations — Upsert a conversation in Cloud SQL
    if (urlPath === '/api/sql/conversations' && req.method === 'POST') {
      const body = await parseBodyOrReply();
      if (!body) return true;
      if (!body.id || typeof body.id !== 'string' || body.id.length > 128) {
        sendJson(res, 400, { error: 'Valid conversation id is required', requestId: correlationId }, correlationId);
        return true;
      }
      const saved = await upsertConversationInSql({
        uid,
        email,
        displayName,
        id: body.id,
        title: typeof body.title === 'string' ? body.title.slice(0, 300) : 'New Conversation',
        mode: typeof body.mode === 'string' ? body.mode.slice(0, 40) : 'chat',
        status: typeof body.status === 'string' ? body.status.slice(0, 40) : 'idle',
        projectId: typeof body.projectId === 'string' ? body.projectId.slice(0, 128) : null,
        summary: typeof body.summary === 'string' ? body.summary.slice(0, 2000) : undefined,
      });
      if (!saved) {
        sendJson(res, 409, { ok: false, error: 'Conversation id or project is not available to this account.', requestId: correlationId }, correlationId);
        return true;
      }
      sendJson(res, 200, { ok: true, conversation: saved, requestId: correlationId }, correlationId);
      return true;
    }

    // DELETE /api/sql/conversations — Delete a conversation and its messages
    if (urlPath === '/api/sql/conversations' && req.method === 'DELETE') {
      const queryParams = new URLSearchParams(req.url?.split('?')[1] || '');
      const body = await parseBodyOrReply();
      if (!body) return true;
      const conversationId = String(body.id || queryParams.get('id') || '').trim().slice(0, 128);
      if (!conversationId) {
        sendJson(res, 400, { error: 'Conversation id is required', requestId: correlationId }, correlationId);
        return true;
      }
      const deleted = await deleteConversationInSql(uid, conversationId);
      sendJson(res, 200, { ok: true, deleted, requestId: correlationId }, correlationId);
      return true;
    }

    // DELETE /api/sql/messages — Remove selected messages from an owned conversation
    if (urlPath === '/api/sql/messages' && req.method === 'DELETE') {
      const body = await parseBodyOrReply();
      if (!body) return true;
      const conversationId = String(body.conversationId || '').trim().slice(0, 128);
      const messageIds = Array.isArray(body.messageIds)
        ? body.messageIds
            .filter((id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 128)
            .slice(0, 500)
        : [];
      if (!conversationId || messageIds.length === 0) {
        sendJson(res, 400, { error: 'conversationId and messageIds are required', requestId: correlationId }, correlationId);
        return true;
      }
      const deleted = await deleteMessagesInSql(uid, conversationId, messageIds);
      sendJson(res, 200, { ok: true, deleted, requestId: correlationId }, correlationId);
      return true;
    }

    // GET /api/sql/messages — List messages for a conversation owned by user
    if (urlPath === '/api/sql/messages' && req.method === 'GET') {
      const queryParams = new URLSearchParams(req.url?.split('?')[1] || '');
      const conversationId = String(queryParams.get('conversationId') || '').trim().slice(0, 128);
      if (!conversationId) {
        sendJson(res, 400, { error: 'conversationId query parameter is required', requestId: correlationId }, correlationId);
        return true;
      }
      const rows = await listConversationMessagesFromSql(uid, conversationId);
      sendJson(res, 200, { ok: true, messages: rows, requestId: correlationId }, correlationId);
      return true;
    }

    // POST /api/sql/messages — Upsert a message in Cloud SQL
    if (urlPath === '/api/sql/messages' && req.method === 'POST') {
      const body = await parseBodyOrReply();
      if (!body) return true;
      if (!body.id || !body.conversationId || !body.role || typeof body.content !== 'string') {
        sendJson(res, 400, { error: 'id, conversationId, role, and content are required', requestId: correlationId }, correlationId);
        return true;
      }
      const saved = await upsertMessageInSql({
        uid,
        email,
        id: String(body.id).slice(0, 128),
        conversationId: String(body.conversationId).slice(0, 128),
        role: String(body.role).slice(0, 32),
        content: body.content.slice(0, 500_000),
        thought: typeof body.thought === 'string' ? body.thought.slice(0, 100_000) : null,
        status: typeof body.status === 'string' ? body.status.slice(0, 32) : 'success',
      });
      if (!saved) {
        sendJson(res, 409, { ok: false, error: 'Conversation or message is not available to this account.', requestId: correlationId }, correlationId);
        return true;
      }
      sendJson(res, 200, { ok: true, message: saved, requestId: correlationId }, correlationId);
      return true;
    }

    // GET /api/sql/projects — List user's projects from Cloud SQL
    if (urlPath === '/api/sql/projects' && req.method === 'GET') {
      const rows = await listUserProjectsFromSql(uid);
      sendJson(res, 200, { ok: true, projects: rows, requestId: correlationId }, correlationId);
      return true;
    }

    // POST /api/sql/projects — Upsert a project in Cloud SQL
    if (urlPath === '/api/sql/projects' && req.method === 'POST') {
      const body = await parseBodyOrReply();
      if (!body) return true;
      if (!body.id || !body.name) {
        sendJson(res, 400, { error: 'Project id and name are required', requestId: correlationId }, correlationId);
        return true;
      }
      const saved = await upsertProjectInSql({
        uid,
        email,
        id: String(body.id).slice(0, 128),
        name: String(body.name).slice(0, 200),
        description: typeof body.description === 'string' ? body.description.slice(0, 1000) : null,
        icon: typeof body.icon === 'string' ? body.icon.slice(0, 64) : null,
        color: typeof body.color === 'string' ? body.color.slice(0, 64) : null,
      });
      if (!saved) {
        sendJson(res, 409, { ok: false, error: 'Project id is not available to this account.', requestId: correlationId }, correlationId);
        return true;
      }
      sendJson(res, 200, { ok: true, project: saved, requestId: correlationId }, correlationId);
      return true;
    }

    // DELETE /api/sql/projects — Delete a project in Cloud SQL
    if (urlPath === '/api/sql/projects' && req.method === 'DELETE') {
      const queryParams = new URLSearchParams(req.url?.split('?')[1] || '');
      const body = await parseBodyOrReply();
      if (!body) return true;
      const projectId = String(body.id || queryParams.get('id') || '').trim().slice(0, 128);
      if (!projectId) {
        sendJson(res, 400, { error: 'Project id is required', requestId: correlationId }, correlationId);
        return true;
      }
      const deleted = await deleteProjectInSql(uid, projectId);
      sendJson(res, 200, { ok: true, deleted, requestId: correlationId }, correlationId);
      return true;
    }

    sendJson(res, 404, { error: 'SQL endpoint not found', requestId: correlationId }, correlationId);
    return true;
  } catch (error: any) {
    securityMonitor.record({
      type: 'provider_failure',
      severity: 'high',
      service: 'cloud-sql-api',
      detectionSource: 'node_route',
      correlationId,
      actor: uid,
      endpoint: urlPath,
      remediationStatus: 'observed',
      summary: `Cloud SQL query failed: ${redactSecurityText(error, 180)}`,
    });
    sendJson(res, 500, { error: 'Database query failed. Please try again later.', requestId: correlationId }, correlationId);
    return true;
  }
}
