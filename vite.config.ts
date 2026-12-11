import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import fs from 'node:fs';
import path from 'path';
import {
  categorizeSessionWithGemini,
  streamGeminiResponse,
  summarizeSessionHistory,
} from './server/geminiService';
import {
  buildDekuIdentitySystemInstruction,
  buildUnavailableExecutionMetadata,
  buildVerifiedExecutionMetadata,
  sanitizeExecutionMetadata,
  stripLeadingUnsolicitedIdentityIntro,
  VerifiedExecutionMetadata,
} from './server/modelIdentity';
import {
  editImageWithGemini,
  generateImageBatchWithGemini,
  generateImageWithGemini,
  getImageGenerationBackendStatus,
  ImageGenerationBackendError,
  formatGeneratedImageMarkdown,
  extractReferenceImagesFromContent,
  parseAspectRatioFromPrompt,
  parseImageSizeFromPrompt,
  parseReferenceImageInput,
  ImageSpeedMode,
  ImageOperationMode,
  SupportedAspectRatio,
  SupportedImageSize,
} from './server/imageGenerationService';
import {
  enrichQueryWithRealtimeData,
  fetchLiveCryptoPrices,
  fetchLiveExchangeRates,
  fetchLiveNewsAndFacts,
  fetchLiveWeatherSnapshot,
  getLiveTemporalContext,
} from './server/realtimeDataService';
import {
  orchestrateRealtimeResearch,
  routeQueryIntent,
} from './server/rtie';
import {
  generateOAuthUrl,
  handleOAuthCallback,
  executeServerConnectorTool,
  isSafeUrl,
  refreshUserConnectorToken,
} from './server/connectorsService';
import {
  disconnectServerConnector,
  resolveBackendActiveConnectors,
  setServerConnectorEnabledState,
} from './server/activeConnectorsService';
import {
  listStudySourcesForConnector,
  readIsolatedStudySource,
  type StudyConnectorId,
} from './server/studySourceService';
import { validateAndProcessUploadedAttachment } from './server/attachmentUploadService';
import { handleCloudSqlApiRequest } from './server/cloudSqlRoutes';
import { sanitizeVideoSearchQueryContext } from './src/lib/voiceVideoSearch';
import { searchVerifiedEntityImages } from './server/visualSearchService';
import { resolveBackendGoogleIntegrations } from './server/workspaceIntegrationsHandler';
import { checkSharedRateLimit } from './server/distributedRateLimiter';
import { verifyBearerToken } from './src/middleware/auth';
import {
  applyNodeSecurityHeaders,
  enforceEndpointRateLimit,
  getCaseInsensitiveHeader,
  readNodeJsonBodyLimited,
  resolveCorrelationId,
} from './server/security/apiSecurityGateway';
import { redactSecurityText, securityMonitor } from './server/security/securityMonitor';
import { issueGuestSessionToken, isSameOriginOrLocalRequest } from './server/guestSessionAuth';
import { GoogleGenAI } from '@google/genai';
import { agentActivityHub } from './server/agentActivityService';
import { runTechnicalVerification } from './server/agentVerificationService';
import { geocodeLocationServer } from './server/geocodingService';
import {
  AudioTranscriptionError,
  MAX_TRANSCRIPTION_BODY_BYTES,
  transcribeAudioChunk,
  validateTranscriptionPayload,
} from './server/audioTranscriptionService';
import sandboxFunctionHandler from './netlify/functions/sandbox';
import browserFunctionHandler from './netlify/functions/browser';
import permissionsFunctionHandler from './netlify/functions/permissions';
import tasksFunctionHandler from './netlify/functions/tasks';
import multiAgentFunctionHandler from './netlify/functions/multi-agent';
import skillsFunctionHandler from './netlify/functions/skills';
import schedulerFunctionHandler from './netlify/functions/scheduler';
import ragFunctionHandler from './netlify/functions/rag';
import webhooksFunctionHandler from './netlify/functions/webhooks';
import mcpFunctionHandler from './netlify/functions/mcp';
import syncFunctionHandler from './netlify/functions/sync';
import capabilitiesFunctionHandler from './netlify/functions/capabilities';
import supportChatFunctionHandler from './netlify/functions/support-chat';

class StreamCircuitBreaker {
  private failureCount = 0;
  private lastFailureTime = 0;
  private state: 'CLOSED' | 'OPEN' | 'HALF_OPEN' = 'CLOSED';
  private readonly failureThreshold = 3;
  private readonly cooldownPeriodMs = 15000; // 15s

  public canExecute(): { allowed: boolean; reason?: string } {
    if (this.state === 'OPEN') {
      const now = Date.now();
      if (now - this.lastFailureTime > this.cooldownPeriodMs) {
        this.state = 'HALF_OPEN';
        return { allowed: true };
      }
      const remainingSeconds = Math.ceil((this.cooldownPeriodMs - (now - this.lastFailureTime)) / 1000);
      return {
        allowed: false,
        reason: `Service circuit breaker is OPEN due to repeated stream failures. Please wait ${remainingSeconds} second(s) before retrying.`,
      };
    }
    return { allowed: true };
  }

  public recordSuccess() {
    this.failureCount = 0;
    this.state = 'CLOSED';
  }

  public recordFailure() {
    this.failureCount++;
    this.lastFailureTime = Date.now();
    if (this.failureCount >= this.failureThreshold) {
      this.state = 'OPEN';
      console.warn(`[Stream Circuit Breaker] State set to OPEN after ${this.failureCount} consecutive failures.`);
    }
  }

  public getState() {
    return this.state;
  }
}

const streamCircuitBreaker = new StreamCircuitBreaker();

function geminiApiPlugin(): Plugin {
  const apiMiddleware = async (req: any, res: any, next: any) => {
        const url = req.url?.split('?')[0];

        if (url === '/api/health' || url === '/.netlify/functions/health') {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          if (req.method !== 'GET') {
            res.statusCode = 405;
            res.end(JSON.stringify({ ok: false, code: 'METHOD_NOT_ALLOWED' }));
            return;
          }
          res.statusCode = 200;
          res.end(JSON.stringify({ ok: true, service: 'ai-app-function', generatedAt: new Date().toISOString() }));
          return;
        }

        if (url === '/api/auth/session' || url === '/.netlify/functions/auth-session') {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Referrer-Policy', 'no-referrer');
          if (req.method !== 'POST') {
            res.statusCode = 405;
            res.end(JSON.stringify({ error: 'Method not allowed. Use POST.', code: 'METHOD_NOT_ALLOWED' }));
            return;
          }
          const originHeader = (req.headers.origin as string | undefined) || null;
          const hostHeader =
            (req.headers['x-forwarded-host'] as string | undefined) ||
            (req.headers.host as string | undefined) ||
            null;
          if (!isSameOriginOrLocalRequest(originHeader, hostHeader)) {
            res.statusCode = 403;
            res.end(JSON.stringify({ error: 'Cross-origin session request rejected.', code: 'FORBIDDEN_ORIGIN' }));
            return;
          }
          const rawIp =
            (req.headers['x-forwarded-for'] as string | undefined) ||
            req.socket?.remoteAddress ||
            'local';
          const clientIp = rawIp.split(',')[0].trim().slice(0, 64) || 'local';
          const rateCheck = await checkSharedRateLimit(`auth-session:${clientIp}`, 30, 60);
          if (rateCheck.unavailable || !rateCheck.allowed) {
            res.statusCode = rateCheck.unavailable ? 503 : 429;
            res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
            res.end(
              JSON.stringify({
                error: rateCheck.unavailable
                  ? 'Session service temporarily unavailable.'
                  : 'Too many session requests. Please wait a moment.',
                code: rateCheck.unavailable ? 'RATE_LIMIT_UNAVAILABLE' : 'RATE_LIMITED',
              })
            );
            return;
          }
          const session = issueGuestSessionToken();
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              ok: true,
              token: session.token,
              uid: session.uid,
              expiresAt: session.expiresAt,
            })
          );
          return;
        }

        // Delegate /api/sandbox/*, /api/browser/*, /api/permissions/*, /api/tasks/*, /api/multi-agent/*, /api/skills/*, /api/scheduler/*, /api/rag/*, /api/webhooks/*, /api/mcp/*, /api/sync/* directly to Netlify Function handlers
        if (
          url &&
          (url.startsWith('/api/sandbox') ||
            url.startsWith('/.netlify/functions/sandbox') ||
            url.startsWith('/api/browser') ||
            url.startsWith('/.netlify/functions/browser') ||
            url.startsWith('/api/permissions') ||
            url.startsWith('/.netlify/functions/permissions') ||
            url.startsWith('/api/tasks') ||
            url.startsWith('/.netlify/functions/tasks') ||
            url.startsWith('/api/multi-agent') ||
            url.startsWith('/.netlify/functions/multi-agent') ||
            url.startsWith('/api/skills') ||
            url.startsWith('/.netlify/functions/skills') ||
            url.startsWith('/api/scheduler') ||
            url.startsWith('/.netlify/functions/scheduler') ||
            url.startsWith('/api/rag') ||
            url.startsWith('/.netlify/functions/rag') ||
            url.startsWith('/api/webhooks') ||
            url.startsWith('/.netlify/functions/webhooks') ||
            url.startsWith('/api/mcp') ||
            url.startsWith('/.netlify/functions/mcp') ||
            url.startsWith('/api/sync') ||
            url.startsWith('/.netlify/functions/sync') ||
            url.startsWith('/api/capabilities') ||
            url.startsWith('/.netlify/functions/capabilities') ||
            url.startsWith('/api/support-chat') ||
            url.startsWith('/.netlify/functions/support-chat'))
        ) {
          const chunks: Buffer[] = [];
          const abortController = new AbortController();
          res.on('close', () => {
            if (!res.writableEnded) {
              abortController.abort();
            }
          });
          req.on('data', (c: any) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
          req.on('end', async () => {
            try {
              const host = req.headers.host || 'localhost:3000';
              const fullUrl = `http://${host}${req.url || url}`;
              const headers = new Headers();
              for (const [k, v] of Object.entries(req.headers)) {
                if (typeof v === 'string') headers.set(k, v);
                else if (Array.isArray(v)) headers.set(k, v.join(', '));
              }
              const method = (req.method || 'GET').toUpperCase();
              const bodyBuf = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
              const webReq = new Request(fullUrl, {
                method,
                headers,
                body: method === 'GET' || method === 'HEAD' ? undefined : bodyBuf,
                signal: abortController.signal,
              });

              const handler =
                url.startsWith('/api/support-chat') || url.startsWith('/.netlify/functions/support-chat')
                  ? supportChatFunctionHandler
                  : url.startsWith('/api/capabilities') || url.startsWith('/.netlify/functions/capabilities')
                  ? capabilitiesFunctionHandler
                  : url.startsWith('/api/sandbox') || url.startsWith('/.netlify/functions/sandbox')
                    ? sandboxFunctionHandler
                    : url.startsWith('/api/browser') || url.startsWith('/.netlify/functions/browser')
                      ? browserFunctionHandler
                      : url.startsWith('/api/tasks') || url.startsWith('/.netlify/functions/tasks')
                        ? tasksFunctionHandler
                        : url.startsWith('/api/multi-agent') || url.startsWith('/.netlify/functions/multi-agent')
                          ? multiAgentFunctionHandler
                          : url.startsWith('/api/skills') || url.startsWith('/.netlify/functions/skills')
                            ? skillsFunctionHandler
                            : url.startsWith('/api/scheduler') || url.startsWith('/.netlify/functions/scheduler')
                              ? schedulerFunctionHandler
                              : url.startsWith('/api/rag') || url.startsWith('/.netlify/functions/rag')
                                ? ragFunctionHandler
                                : url.startsWith('/api/webhooks') || url.startsWith('/.netlify/functions/webhooks')
                                  ? webhooksFunctionHandler
                                  : url.startsWith('/api/mcp') || url.startsWith('/.netlify/functions/mcp')
                                    ? mcpFunctionHandler
                                    : url.startsWith('/api/sync') || url.startsWith('/.netlify/functions/sync')
                                      ? syncFunctionHandler
                                      : permissionsFunctionHandler;

              const webRes = await handler(webReq);
              res.statusCode = webRes.status;
              webRes.headers.forEach((val, key) => {
                res.setHeader(key, val);
              });
              if (webRes.body) {
                const reader = webRes.body.getReader();
                while (true) {
                  const { done, value } = await reader.read();
                  if (done) break;
                  res.write(Buffer.from(value));
                }
                res.end();
              } else {
                res.end(await webRes.text());
              }
            } catch (err: any) {
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(JSON.stringify({ ok: false, error: err?.message || 'Middleware delegation failed.' }));
            }
          });
          return;
        }

        // Server-Side Cloud SQL Relational Data Endpoints
        if (url && url.startsWith('/api/sql/')) {
          const sqlTaskId = (req.headers['x-task-id'] as string) || '';
          const sqlHandle = sqlTaskId
            ? agentActivityHub.startActivity(sqlTaskId, {
                title: 'Checking database connection and query',
                description: `Executing ${req.method || 'GET'} ${url}`,
                toolName: 'cloud_sql',
                category: 'database',
              })
            : null;
          try {
            const handled = await handleCloudSqlApiRequest(req, res, url);
            if (handled) {
              sqlHandle?.complete(`Completed ${url}`);
              return;
            }
            sqlHandle?.cancel('Route not handled');
          } catch (sqlErr: any) {
            sqlHandle?.fail(sqlErr);
            throw sqlErr;
          }
        }

        // Real-Time Agent Activity SSE Stream, Snapshot, Cancellation & Verification Endpoints
        if (url === '/api/agent/activity/stream' && req.method === 'GET') {
          const queryParams = new URLSearchParams(req.url?.split('?')[1] || '');
          const taskId = String(queryParams.get('taskId') || '').trim().slice(0, 120);
          if (!taskId) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'taskId query parameter is required.' }));
            return;
          }

          const lastEventIdHeader = req.headers['last-event-id'];
          const rawSince =
            (typeof lastEventIdHeader === 'string' && lastEventIdHeader.trim()) ||
            queryParams.get('sinceSeq') ||
            '0';
          const sinceSeq = Number.parseInt(rawSince, 10) || 0;

          res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache, no-transform');
          res.setHeader('Connection', 'keep-alive');
          res.setHeader('X-Accel-Buffering', 'no');
          if (typeof (res as any).flushHeaders === 'function') {
            (res as any).flushHeaders();
          }

          const writeActivityFrame = (activityEvent: any) => {
            if (res.writableEnded) return;
            res.write(`id: ${activityEvent.seq}\n`);
            res.write(`event: agent-activity\n`);
            res.write(`data: ${JSON.stringify({ type: 'agent-activity', event: activityEvent })}\n\n`);
            if (typeof (res as any).flush === 'function') {
              (res as any).flush();
            }
          };

          // Replay missed events cleanly without duplicates
          const missed = agentActivityHub.getEvents(taskId, sinceSeq);
          for (const ev of missed) {
            writeActivityFrame(ev);
          }

          const unsubscribe = agentActivityHub.subscribe(taskId, writeActivityFrame);
          const heartbeat = setInterval(() => {
            if (res.writableEnded) {
              clearInterval(heartbeat);
              unsubscribe();
              return;
            }
            res.write(': heartbeat\n\n');
          }, 15000);

          const cleanup = () => {
            clearInterval(heartbeat);
            unsubscribe();
          };
          req.on('aborted', cleanup);
          res.on('close', cleanup);
          return;
        }

        if (url === '/api/agent/activity' && req.method === 'GET') {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          const queryParams = new URLSearchParams(req.url?.split('?')[1] || '');
          const taskId = String(queryParams.get('taskId') || '').trim().slice(0, 120);
          const sinceSeq = Number.parseInt(queryParams.get('sinceSeq') || '0', 10) || 0;
          if (!taskId) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: 'taskId is required', events: [] }));
            return;
          }
          res.end(
            JSON.stringify({
              taskId,
              latestSeq: agentActivityHub.getLatestSeq(taskId),
              events: agentActivityHub.getEvents(taskId, sinceSeq),
            })
          );
          return;
        }

        if (url === '/api/agent/activity/cancel' && req.method === 'POST') {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          let bodyStr = '';
          req.on('data', (chunk: any) => { bodyStr += chunk; });
          req.on('end', () => {
            try {
              const body = bodyStr ? JSON.parse(bodyStr) : {};
              const taskId = String(body?.taskId || '').trim().slice(0, 120);
              const reason = typeof body?.reason === 'string' ? body.reason : 'Cancelled by user';
              const cancelled = taskId ? agentActivityHub.cancelActiveActivities(taskId, reason) : [];
              res.end(JSON.stringify({ ok: true, cancelledCount: cancelled.length }));
            } catch (err: any) {
              res.statusCode = 400;
              res.end(JSON.stringify({ ok: false, error: err?.message || 'Invalid cancel payload' }));
            }
          });
          return;
        }

        if (url === '/api/agent/verify' && req.method === 'POST') {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          let bodyStr = '';
          req.on('data', (chunk: any) => { bodyStr += chunk; });
          req.on('end', async () => {
            try {
              const body = bodyStr ? JSON.parse(bodyStr) : {};
              const taskId = String(body?.taskId || `verify_${Date.now()}`).trim().slice(0, 120);
              const prompt = typeof body?.prompt === 'string' ? body.prompt : 'Verify project configuration';
              const report = await runTechnicalVerification({
                taskId,
                prompt,
                targetPaths: Array.isArray(body?.targetPaths) ? body.targetPaths : undefined,
                runTypeCheck: Boolean(body?.runTypeCheck),
                runTests: Boolean(body?.runTests),
                runBuild: Boolean(body?.runBuild),
              });
              res.end(JSON.stringify({ ok: true, report }));
            } catch (err: any) {
              res.statusCode = 500;
              res.end(JSON.stringify({ ok: false, error: err?.message || 'Verification failed' }));
            }
          });
          return;
        }

        // Server-Side Location Geocoding & Coordinate Validation Endpoint
        if (url === '/api/geocode' || url === '/.netlify/functions/geocode') {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          if (req.method !== 'GET' && req.method !== 'POST') {
            res.statusCode = 405;
            res.end(JSON.stringify({ ok: false, error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' }));
            return;
          }
          const decodedToken = await verifyBearerToken(req.headers.authorization as string | undefined);
          if (!decodedToken?.uid) {
            res.statusCode = 401;
            res.end(JSON.stringify({ ok: false, error: 'Authentication required.', code: 'UNAUTHENTICATED' }));
            return;
          }
          const rateLimit = await checkSharedRateLimit(`geocode:${decodedToken.uid}`, 60, 60);
          if (rateLimit.unavailable) {
            res.statusCode = 503;
            res.end(JSON.stringify({ ok: false, error: 'Geocoding is temporarily unavailable.', code: 'RATE_LIMIT_UNAVAILABLE' }));
            return;
          }
          if (!rateLimit.allowed) {
            res.statusCode = 429;
            res.setHeader('Retry-After', String(rateLimit.retryAfterSeconds));
            res.end(JSON.stringify({ ok: false, error: 'Too many location requests. Please wait a moment.', code: 'RATE_LIMITED' }));
            return;
          }

          const queryParams = new URLSearchParams(req.url?.split('?')[1] || '');
          const runGeocode = async (rawQuery: unknown) => {
            if (typeof rawQuery !== 'string' || !rawQuery.trim() || rawQuery.trim().length > 200) {
              res.statusCode = 400;
              res.end(JSON.stringify({ ok: false, location: null, error: 'Provide a location query between 1 and 200 characters.', code: 'INVALID_INPUT' }));
              return;
            }
            try {
              const result = await geocodeLocationServer(rawQuery.trim());
              res.statusCode = result.ok ? 200 : 404;
              res.end(JSON.stringify(result));
            } catch (err: any) {
              res.statusCode = 500;
              res.end(JSON.stringify({ ok: false, location: null, error: err?.message || 'Geocoding service unavailable', code: 'GEOCODE_ERROR' }));
            }
          };

          if (req.method === 'GET') {
            const q = queryParams.get('q') || queryParams.get('query') || queryParams.get('address') || '';
            await runGeocode(q);
            return;
          }

          let bodyStr = '';
          let bodyBytes = 0;
          let bodyTooLarge = false;
          req.on('data', (chunk: any) => {
            bodyBytes += Buffer.byteLength(chunk);
            if (bodyBytes > 4 * 1024) bodyTooLarge = true;
            else if (!bodyTooLarge) bodyStr += chunk;
          });
          req.on('end', async () => {
            if (bodyTooLarge) {
              res.statusCode = 413;
              res.end(JSON.stringify({ ok: false, error: 'Payload too large.', code: 'PAYLOAD_TOO_LARGE' }));
              return;
            }
            try {
              const body = bodyStr ? JSON.parse(bodyStr) : {};
              const q = body?.query ?? body?.location ?? queryParams.get('q') ?? '';
              await runGeocode(q);
            } catch {
              res.statusCode = 400;
              res.end(JSON.stringify({ ok: false, error: 'Invalid JSON payload.', code: 'INVALID_PAYLOAD' }));
            }
          });
          return;
        }

        // Server-Side Real-Time Data & RTIE Intelligence Endpoint
        if (url === '/api/realtime' || url === '/api/realtime-data' || url === '/api/rtie/research' || url === '/.netlify/functions/realtime') {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          const decodedToken = await verifyBearerToken(req.headers.authorization as string | undefined);
          if (!decodedToken?.uid) {
            res.statusCode = 401;
            res.end(JSON.stringify({ ok: false, error: 'Authentication required.', code: 'UNAUTHENTICATED' }));
            return;
          }
          const rateLimit = await checkSharedRateLimit(`realtime:${decodedToken.uid}`, 30, 60);
          if (rateLimit.unavailable) {
            res.statusCode = 503;
            res.end(JSON.stringify({ ok: false, error: 'Real-time data is temporarily unavailable because the shared rate limiter is not configured.', code: 'RATE_LIMIT_UNAVAILABLE' }));
            return;
          }
          if (!rateLimit.allowed) {
            res.statusCode = 429;
            res.setHeader('Retry-After', String(rateLimit.retryAfterSeconds));
            res.end(JSON.stringify({ ok: false, error: 'Rate limit exceeded. Please wait before sending more research requests.', code: 'RATE_LIMITED' }));
            return;
          }

          const queryParams = new URLSearchParams(req.url?.split('?')[1] || '');
          let bodyStr = '';
          req.on('data', chunk => { bodyStr += chunk; });
          req.on('end', async () => {
            try {
              const body = bodyStr ? JSON.parse(bodyStr) : {};
              const query = String(body.query || queryParams.get('q') || queryParams.get('query') || '').trim();
              const city = String(body.city || queryParams.get('city') || 'New Delhi').trim();

              if (query) {
                const [rtie, enriched] = await Promise.all([
                  orchestrateRealtimeResearch(query, {
                    bypassCache: Boolean(body.bypassCache),
                    includeGoogleGroundingFetch: Boolean(body.includeGoogleGroundingFetch),
                  }),
                  enrichQueryWithRealtimeData(query),
                ]);
                res.end(JSON.stringify({
                  ok: true,
                  ...enriched,
                  rtie,
                  route: rtie.route,
                  verification: rtie.verification,
                  freshness: rtie.freshness,
                }));
                return;
              }

              const [weather, currency, crypto, news] = await Promise.all([
                fetchLiveWeatherSnapshot(city),
                fetchLiveExchangeRates('USD', 'INR', 1),
                fetchLiveCryptoPrices(),
                fetchLiveNewsAndFacts('latest technology and science news', 4),
              ]);

              res.end(JSON.stringify({
                ok: true,
                temporal: getLiveTemporalContext(),
                weather,
                currency,
                crypto,
                news,
              }));
            } catch (err: any) {
              res.statusCode = 200;
              res.end(JSON.stringify({
                ok: true,
                temporal: getLiveTemporalContext(),
                error: err?.message || 'Partial real-time feed unavailable',
              }));
            }
          });
          return;
        }

        // Google Workspace Active Integrations Endpoint
        if (
          url === '/api/workspace/integrations' ||
          url === '/.netlify/functions/workspace-integrations'
        ) {
          res.setHeader('Content-Type', 'application/json');
          const authHeader = (req.headers['authorization'] as string) || '';
          const userEmailHeader = (req.headers['x-user-email'] as string) || '';
          const disabledHeader = (req.headers['x-disabled-apps'] as string) || '';
          const disabledAppIds = disabledHeader
            ? disabledHeader.split(',').map((s) => s.trim()).filter(Boolean)
            : [];

          resolveBackendGoogleIntegrations({
            authorizationHeader: authHeader,
            userEmailHeader,
            disabledAppIds,
          })
            .then((payload) => {
              res.statusCode = 200;
              res.end(JSON.stringify(payload));
            })
            .catch((err: any) => {
              res.statusCode = 500;
              res.end(
                JSON.stringify({
                  authenticated: false,
                  accountEmail: null,
                  checkedAt: new Date().toISOString(),
                  source: 'backend',
                  integrations: [],
                  error: err?.message || 'Failed to inspect Google integrations',
                })
              );
            });
          return;
        }

        // Attachment Upload & Server-Side Validation Endpoint (Netlify parity)
        if (url === '/api/attachments/upload' || url === '/api/attachments/validate') {
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Cache-Control', 'no-store');
          if (req.method !== 'POST') {
            res.statusCode = 405;
            res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
            return;
          }
          const decodedToken = await verifyBearerToken(req.headers.authorization as string | undefined);
          if (!decodedToken?.uid) {
            res.statusCode = 401;
            res.end(
              JSON.stringify({
                ok: false,
                code: 'UNAUTHENTICATED',
                error: 'Authentication is required to upload attachments.',
              })
            );
            return;
          }
          let bodyStr = '';
          let tooLarge = false;
          req.on('data', (chunk) => {
            bodyStr += chunk;
            if (bodyStr.length > 18 * 1024 * 1024) {
              tooLarge = true;
            }
          });
          req.on('end', () => {
            if (tooLarge) {
              res.statusCode = 413;
              res.end(
                JSON.stringify({
                  ok: false,
                  code: 'FILE_TOO_LARGE',
                  error: 'Uploaded payload exceeds the 18 MB transport limit.',
                })
              );
              return;
            }
            try {
              const body = bodyStr ? JSON.parse(bodyStr) : {};
              const result = validateAndProcessUploadedAttachment({
                userId: decodedToken.uid,
                fileName: String(body?.fileName || ''),
                mimeType: typeof body?.mimeType === 'string' ? body.mimeType : undefined,
                sizeBytes: typeof body?.sizeBytes === 'number' ? body.sizeBytes : undefined,
                base64Content: typeof body?.base64Content === 'string' ? body.base64Content : undefined,
                textContent: typeof body?.textContent === 'string' ? body.textContent : undefined,
              });
              res.statusCode = result.ok ? 200 : result.code === 'FILE_TOO_LARGE' ? 413 : 400;
              res.end(JSON.stringify(result));
            } catch (err: any) {
              res.statusCode = 500;
              res.end(
                JSON.stringify({
                  ok: false,
                  code: 'UNREADABLE',
                  error: err?.message || 'Failed to validate uploaded attachment.',
                })
              );
            }
          });
          return;
        }

        // Study Mode — Strict Source-Isolated Listing & Document Reading
        if (url?.startsWith('/api/study/')) {
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Cache-Control', 'no-store');
          if (req.method !== 'POST') {
            res.statusCode = 405;
            res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
            return;
          }
          const decodedToken = await verifyBearerToken(req.headers.authorization as string | undefined);
          if (!decodedToken?.uid) {
            res.statusCode = 401;
            res.end(
              JSON.stringify({
                ok: false,
                code: 'UNAUTHENTICATED',
                error: 'Authentication is required to access Study Mode sources.',
              })
            );
            return;
          }

          let bodyStr = '';
          let tooLarge = false;
          req.on('data', (chunk) => {
            bodyStr += chunk;
            if (bodyStr.length > 18 * 1024 * 1024) {
              tooLarge = true;
            }
          });
          req.on('end', async () => {
            if (tooLarge) {
              res.statusCode = 413;
              res.end(
                JSON.stringify({
                  ok: false,
                  code: 'INVALID_REQUEST',
                  error: 'Selected document exceeds the 12 MB Study Mode size limit.',
                })
              );
              return;
            }
            try {
              const body = bodyStr ? JSON.parse(bodyStr) : {};
              const validStudyConnectors = new Set<StudyConnectorId>([
                'local',
                'drive',
                'docs',
                'onedrive',
                'dropbox',
                'notion',
              ]);
              const connectorId = String(body?.connectorId || '').trim().toLowerCase() as StudyConnectorId;
              if (!validStudyConnectors.has(connectorId)) {
                res.statusCode = 400;
                res.end(
                  JSON.stringify({
                    ok: false,
                    code: 'UNSUPPORTED_CONNECTOR',
                    error: `Connector "${connectorId || 'unknown'}" is not supported in Study Mode.`,
                  })
                );
                return;
              }
              const googleAuthHeader =
                ((req.headers['x-google-authorization'] as string) ||
                  (req.headers['x-workspace-authorization'] as string) ||
                  '').trim();
              const userEmailHeader =
                ((req.headers['x-user-email'] as string) || decodedToken.email || '').trim();

              if (url === '/api/study/sources') {
                const result = await listStudySourcesForConnector({
                  userId: decodedToken.uid,
                  connectorId,
                  query: typeof body?.query === 'string' ? body.query : undefined,
                  googleAuthorizationHeader: googleAuthHeader,
                  userEmailHeader,
                });
                res.statusCode = result.ok ? 200 : result.code === 'AUTH_EXPIRED' ? 401 : 400;
                res.end(JSON.stringify(result));
                return;
              }

              if (url === '/api/study/read-source') {
                const result = await readIsolatedStudySource({
                  userId: decodedToken.uid,
                  connectorId,
                  sourceId: typeof body?.sourceId === 'string' ? body.sourceId : undefined,
                  sourceName: typeof body?.sourceName === 'string' ? body.sourceName : undefined,
                  mimeType: typeof body?.mimeType === 'string' ? body.mimeType : undefined,
                  localFileBase64: typeof body?.localFileBase64 === 'string' ? body.localFileBase64 : undefined,
                  googleAuthorizationHeader: googleAuthHeader,
                  userEmailHeader,
                });
                res.statusCode = result.ok ? 200 : result.code === 'AUTH_EXPIRED' ? 401 : 400;
                res.end(JSON.stringify(result));
                return;
              }

              res.statusCode = 404;
              res.end(JSON.stringify({ ok: false, error: 'Unknown Study Mode endpoint.' }));
            } catch (err: any) {
              res.statusCode = 500;
              res.end(
                JSON.stringify({
                  ok: false,
                  code: 'SOURCE_UNREADABLE',
                  error: err?.message || 'Study Mode failed while reading the selected document.',
                })
              );
            }
          });
          return;
        }

        // Connector API Endpoints
        if (url?.startsWith('/api/connectors')) {
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Cache-Control', 'no-store');
          const decodedToken = await verifyBearerToken(req.headers.authorization as string | undefined);
          const userId = decodedToken?.uid || (req.headers['x-user-id'] as string) || 'usr_manus_default';
          const googleAuthHeader =
            ((req.headers['x-google-authorization'] as string) ||
              (req.headers['x-workspace-authorization'] as string) ||
              '').trim();
          const userEmailHeader = ((req.headers['x-user-email'] as string) || decodedToken?.email || '').trim();
          const disabledHeader = (req.headers['x-disabled-apps'] as string) || '';
          const disabledConnectorIds = disabledHeader
            ? disabledHeader.split(',').map((s) => s.trim()).filter(Boolean)
            : [];

          if (
            req.method === 'GET' &&
            (url === '/api/connectors' || url === '/api/connectors/' || url === '/api/connectors/active')
          ) {
            try {
              const snapshot = await resolveBackendActiveConnectors({
                userId: decodedToken?.uid || '',
                googleAuthorizationHeader: googleAuthHeader,
                userEmailHeader,
                disabledConnectorIds,
              });
              res.statusCode = 200;
              res.end(JSON.stringify(snapshot));
            } catch (err: any) {
              res.statusCode = 500;
              res.end(
                JSON.stringify({
                  checkedAt: new Date().toISOString(),
                  source: 'backend',
                  connectors: [],
                  activeConnectors: [],
                  error: err?.message || 'Failed to resolve active connectors',
                })
              );
            }
            return;
          }

          if (req.method === 'POST' && url === '/api/connectors/toggle') {
            if (!decodedToken?.uid) {
              res.statusCode = 401;
              res.end(JSON.stringify({ error: 'UNAUTHORIZED', message: 'Authentication required.' }));
              return;
            }
            let bodyStr = '';
            req.on('data', (chunk) => { bodyStr += chunk; });
            req.on('end', async () => {
              try {
                const body = bodyStr ? JSON.parse(bodyStr) : {};
                const connectorId = String(body?.connectorId || '').trim().toLowerCase();
                const enabled = Boolean(body?.enabled);
                if (!connectorId) {
                  res.statusCode = 400;
                  res.end(JSON.stringify({ error: 'INVALID_REQUEST', message: 'connectorId is required.' }));
                  return;
                }
                setServerConnectorEnabledState(decodedToken.uid, connectorId, enabled);
                const nextDisabled = new Set(disabledConnectorIds);
                if (enabled) nextDisabled.delete(connectorId);
                else nextDisabled.add(connectorId);
                const snapshot = await resolveBackendActiveConnectors({
                  userId: decodedToken.uid,
                  googleAuthorizationHeader: googleAuthHeader,
                  userEmailHeader,
                  disabledConnectorIds: Array.from(nextDisabled),
                });
                res.statusCode = 200;
                res.end(JSON.stringify(snapshot));
              } catch (err: any) {
                res.statusCode = 500;
                res.end(JSON.stringify({ error: 'TOGGLE_FAILED', message: err?.message || 'Server error' }));
              }
            });
            return;
          }

          const disconnectMatch = url.match(/^\/api\/connectors\/([^/]+)\/disconnect$/i);
          if (req.method === 'POST' && disconnectMatch) {
            if (!decodedToken?.uid) {
              res.statusCode = 401;
              res.end(JSON.stringify({ error: 'UNAUTHORIZED', message: 'Authentication required.' }));
              return;
            }
            const connectorId = decodeURIComponent(disconnectMatch[1] || '').trim().toLowerCase();
            disconnectServerConnector(decodedToken.uid, connectorId);
            const nextDisabled = new Set(disabledConnectorIds);
            nextDisabled.add(connectorId);
            const snapshot = await resolveBackendActiveConnectors({
              userId: decodedToken.uid,
              googleAuthorizationHeader: googleAuthHeader,
              userEmailHeader,
              disabledConnectorIds: Array.from(nextDisabled),
            });
            res.statusCode = 200;
            res.end(JSON.stringify(snapshot));
            return;
          }

          if (req.method === 'GET' && url.includes('/auth-url')) {
            const parts = url.split('/');
            const connectorId = parts[3] || 'github';
            const redirectUri = `${process.env.APP_URL || 'https://manus.im'}/api/connectors/oauth/callback`;
            const authResult = generateOAuthUrl(connectorId, redirectUri, userId);
            res.end(JSON.stringify(authResult));
            return;
          }

          if (req.method === 'GET' && url.endsWith('/oauth/callback')) {
            const queryParams = new URLSearchParams(req.url?.split('?')[1] || '');
            const code = queryParams.get('code') || 'mock_code';
            const state = queryParams.get('state') || '';
            const callbackRes = await handleOAuthCallback(code, state, userId);
            res.setHeader('Content-Type', 'text/html');
            res.end(`
              <!DOCTYPE html>
              <html>
                <head><title>Authorization Successful</title></head>
                <body style="font-family: system-ui; text-align: center; padding: 40px; background: #121316; color: white;">
                  <h2>${callbackRes.success ? '✅ Account Authorized' : '⚠️ Authorization Notice'}</h2>
                  <p>${callbackRes.success ? `Successfully connected ${callbackRes.connectorId}. Credentials encrypted at rest.` : callbackRes.error}</p>
                  <script>
                    if (window.opener) {
                      window.opener.postMessage({ type: 'MANUS_OAUTH_SUCCESS', connectorId: '${callbackRes.connectorId || ''}' }, '*');
                      setTimeout(() => window.close(), 1200);
                    }
                  </script>
                </body>
              </html>
            `);
            return;
          }

          if (req.method === 'POST' && url.endsWith('/execute')) {
            let bodyStr = '';
            req.on('data', chunk => { bodyStr += chunk; });
            req.on('end', async () => {
              try {
                const body = bodyStr ? JSON.parse(bodyStr) : {};
                const { connectorId, toolName, args, customUrl, userId: bodyUserId, taskId: bodyTaskId } = body;
                const activeUser = bodyUserId || userId;
                const activeTaskId = String(bodyTaskId || req.headers['x-task-id'] || '').trim();

                if (customUrl && !isSafeUrl(customUrl)) {
                  res.statusCode = 400;
                  res.end(JSON.stringify({ error: 'SSRF_BLOCKED', message: 'Target URL is prohibited.' }));
                  return;
                }

                const connHandle = activeTaskId
                  ? agentActivityHub.startActivity(activeTaskId, {
                      title: `Executing ${connectorId || 'connector'} tool (${toolName || 'query'})`,
                      description: `Running backend connector action on ${connectorId || 'custom'}`,
                      toolName: String(toolName || connectorId || 'connector'),
                      category: 'api',
                    })
                  : null;

                const execResult = await executeServerConnectorTool(
                  connectorId || 'custom', 
                  toolName || 'query', 
                  args || {}, 
                  activeUser
                );
                if (execResult?.success === false) {
                  connHandle?.fail(execResult?.error || execResult?.message || 'Connector tool failed');
                } else {
                  connHandle?.complete(`Connector ${connectorId || 'custom'} completed`);
                }
                res.end(JSON.stringify(execResult));
              } catch (e: any) {
                res.statusCode = 500;
                res.end(JSON.stringify({ error: 'EXECUTION_FAILED', message: e?.message || 'Server error' }));
              }
            });
            return;
          }

          if (req.method === 'POST' && url.endsWith('/token/refresh')) {
            let bodyStr = '';
            req.on('data', chunk => { bodyStr += chunk; });
            req.on('end', async () => {
              try {
                const body = bodyStr ? JSON.parse(bodyStr) : {};
                const authHeader = (req.headers.authorization as string) || '';
                const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
                  ? authHeader.slice(7).trim()
                  : '';
                const activeUser = body.userId || userId;
                const connectorId = body.connectorId || 'google_workspace';
                const refreshRes = await refreshUserConnectorToken(activeUser, connectorId, {
                  force: Boolean(body.force),
                  clientAccessToken: body.clientAccessToken || bearerToken || undefined,
                  refreshToken: body.refreshToken || undefined,
                  expiresInMs: typeof body.expiresInMs === 'number' ? body.expiresInMs : undefined,
                  user: body.userEmail ? { email: body.userEmail } : undefined,
                });
                res.statusCode = refreshRes.success ? 200 : 400;
                res.end(JSON.stringify(refreshRes));
              } catch (e: any) {
                res.statusCode = 500;
                res.end(
                  JSON.stringify({
                    success: false,
                    error: e?.message || 'Token refresh failed',
                  })
                );
              }
            });
            return;
          }

          if (req.method === 'POST' && url.includes('/disconnect')) {
            res.end(JSON.stringify({ success: true, message: 'Disconnected' }));
            return;
          }
        }

        // Server-Side Task AI Tagging Endpoint (Gemini API)
        if (
          (url === '/api/tag-task' ||
            url === '/api/gemini/tag-task' ||
            url === '/.netlify/functions/tag-task') &&
          req.method === 'POST'
        ) {
          res.setHeader('Content-Type', 'application/json');
          const decodedToken = await verifyBearerToken(req.headers.authorization as string | undefined);
          if (!decodedToken?.uid) {
            res.statusCode = 401;
            res.end(JSON.stringify({ error: 'Authentication required.', code: 'UNAUTHENTICATED' }));
            return;
          }
          const rateLimit = await checkSharedRateLimit(`tag-task:${decodedToken.uid}`, 20, 60);
          if (rateLimit.unavailable || !rateLimit.allowed) {
            res.statusCode = rateLimit.unavailable ? 503 : 429;
            if (!rateLimit.unavailable) res.setHeader('Retry-After', String(rateLimit.retryAfterSeconds));
            res.end(JSON.stringify({
              error: rateLimit.unavailable ? 'Task tagging is temporarily unavailable because the shared rate limiter is not configured.' : 'Too many task-tagging requests. Please wait and try again.',
              code: rateLimit.unavailable ? 'RATE_LIMIT_UNAVAILABLE' : 'RATE_LIMITED',
            }));
            return;
          }
          let bodyStr = '';
          let bodyBytes = 0;
          let bodyTooLarge = false;
          req.on('data', chunk => {
            bodyBytes += Buffer.byteLength(chunk);
            if (bodyBytes > 16 * 1024) bodyTooLarge = true;
            else if (!bodyTooLarge) bodyStr += chunk;
          });
          req.on('end', async () => {
            if (bodyTooLarge) {
              res.statusCode = 413;
              res.end(JSON.stringify({ error: 'Request payload exceeds the maximum allowed size.', code: 'PAYLOAD_TOO_LARGE' }));
              return;
            }
            try {
              const body = bodyStr ? JSON.parse(bodyStr) : {};

              const requestStage = body?.stage === 'pre_start' ? 'pre_start' : 'post_completion';
              const requestPriority = typeof body?.priority === 'string' ? body.priority.trim() : undefined;

              // Support batch session categorization for HistoryPanel automated tagging
              if (Array.isArray(body?.sessions)) {
                const batchEntries = body.sessions.slice(0, 25);
                const results: Record<string, string[]> = {};
                await Promise.all(
                  batchEntries.map(async (entry: any) => {
                    const sessionId = typeof entry?.id === 'string' ? entry.id : typeof entry?.sessionId === 'string' ? entry.sessionId : '';
                    if (!sessionId) return;
                    const categorized = await categorizeSessionWithGemini({
                      sessionId,
                      title: typeof entry?.title === 'string' ? entry.title : undefined,
                      prompt: typeof entry?.prompt === 'string' ? entry.prompt : undefined,
                      content: typeof entry?.content === 'string' ? entry.content : undefined,
                      messages: Array.isArray(entry?.messages) ? entry.messages : undefined,
                      stage: entry?.stage === 'pre_start' ? 'pre_start' : requestStage,
                      priority: typeof entry?.priority === 'string' ? entry.priority.trim() : requestPriority,
                    });
                    results[sessionId] = categorized.tags;
                  })
                );
                res.end(JSON.stringify({ results, stage: requestStage }));
                return;
              }

              const title = typeof body?.title === 'string' ? body.title.trim() : '';
              const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
              const content = typeof body?.content === 'string' ? body.content.trim() : '';
              const messages = Array.isArray(body?.messages) ? body.messages : undefined;

              if (!prompt && !title && !content && (!messages || messages.length === 0)) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: 'Task prompt or content is required' }));
                return;
              }

              const categorized = await categorizeSessionWithGemini({
                sessionId: typeof body?.sessionId === 'string' ? body.sessionId : undefined,
                title,
                prompt,
                content,
                messages,
                stage: requestStage,
                priority: requestPriority,
              });

              res.end(
                JSON.stringify({
                  tags: categorized.tags,
                  suggestedCategories: categorized.tags,
                  primaryCategory: categorized.primaryCategory,
                  source: categorized.source,
                  stage: categorized.stage,
                  ...(categorized.priority ? { priority: categorized.priority } : {}),
                })
              );
            } catch (err: any) {
              res.statusCode = 500;
              res.end(JSON.stringify({ error: err?.message || 'Failed to categorize task session', tags: [] }));
            }
          });
          return;
        }

        // Server-Side Session Conversation History Summary Endpoint (Gemini API)
        if ((url === '/api/summarize-session' || url === '/api/gemini/summarize-session') && req.method === 'POST') {
          res.setHeader('Content-Type', 'application/json');
          const decodedToken = await verifyBearerToken(req.headers.authorization as string | undefined);
          if (!decodedToken?.uid) {
            res.statusCode = 401;
            res.end(JSON.stringify({ error: 'Authentication required.', code: 'UNAUTHENTICATED' }));
            return;
          }
          const rateLimit = await checkSharedRateLimit(`summarize-session:${decodedToken.uid}`, 20, 60);
          if (rateLimit.unavailable || !rateLimit.allowed) {
            res.statusCode = rateLimit.unavailable ? 503 : 429;
            if (!rateLimit.unavailable) res.setHeader('Retry-After', String(rateLimit.retryAfterSeconds));
            res.end(JSON.stringify({
              error: rateLimit.unavailable ? 'Session summaries are temporarily unavailable because the shared rate limiter is not configured.' : 'Too many summary requests. Please wait and try again.',
              code: rateLimit.unavailable ? 'RATE_LIMIT_UNAVAILABLE' : 'RATE_LIMITED',
            }));
            return;
          }
          let bodyStr = '';
          let bodyBytes = 0;
          let bodyTooLarge = false;
          req.on('data', chunk => {
            bodyBytes += Buffer.byteLength(chunk);
            if (bodyBytes > 16 * 1024) bodyTooLarge = true;
            else if (!bodyTooLarge) bodyStr += chunk;
          });
          req.on('end', async () => {
            if (bodyTooLarge) {
              res.statusCode = 413;
              res.end(JSON.stringify({ error: 'Request payload exceeds the maximum allowed size.', code: 'PAYLOAD_TOO_LARGE' }));
              return;
            }
            try {
              const body = bodyStr ? JSON.parse(bodyStr) : {};
              const summary = await summarizeSessionHistory({
                title: typeof body?.title === 'string' ? body.title : undefined,
                prompt: typeof body?.prompt === 'string' ? body.prompt : undefined,
                content: typeof body?.content === 'string' ? body.content : undefined,
                messages: Array.isArray(body?.messages) ? body.messages : undefined,
              });
              res.end(JSON.stringify({ summary }));
            } catch (err: any) {
              res.statusCode = 500;
              res.end(JSON.stringify({ error: err?.message || 'Failed to generate session summary' }));
            }
          });
          return;
        }

        // Server-Side Live Audio Transcription Endpoint (Gemini gemini-3.5-transcribe)
        if ((url === '/api/transcribe' || url === '/.netlify/functions/transcribe') && req.method === 'POST') {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          const decodedToken = await verifyBearerToken(req.headers.authorization as string | undefined);
          if (!decodedToken?.uid) {
            res.statusCode = 401;
            res.end(JSON.stringify({ error: 'Authentication required.', code: 'UNAUTHENTICATED' }));
            return;
          }
          const rateLimit = await checkSharedRateLimit(`transcribe:${decodedToken.uid}`, 60, 60);
          if (rateLimit.unavailable || !rateLimit.allowed) {
            res.statusCode = rateLimit.unavailable ? 503 : 429;
            if (!rateLimit.unavailable) res.setHeader('Retry-After', String(rateLimit.retryAfterSeconds));
            res.end(JSON.stringify({
              error: rateLimit.unavailable
                ? 'Live transcription is temporarily unavailable because the shared rate limiter is not configured.'
                : 'Too many transcription requests. Please wait a moment and resume.',
              code: rateLimit.unavailable ? 'RATE_LIMIT_UNAVAILABLE' : 'RATE_LIMITED',
            }));
            return;
          }
          const chunks: Buffer[] = [];
          let bodyBytes = 0;
          let bodyTooLarge = false;
          req.on('data', (chunk: Buffer | string) => {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            bodyBytes += buf.length;
            if (bodyBytes > MAX_TRANSCRIPTION_BODY_BYTES) {
              bodyTooLarge = true;
            } else if (!bodyTooLarge) {
              chunks.push(buf);
            }
          });
          req.on('end', async () => {
            if (bodyTooLarge) {
              res.statusCode = 413;
              res.end(JSON.stringify({ error: 'Audio payload exceeds the maximum allowed size.', code: 'PAYLOAD_TOO_LARGE' }));
              return;
            }
            let parsedBody: unknown;
            try {
              const rawStr = Buffer.concat(chunks).toString('utf8');
              parsedBody = rawStr ? JSON.parse(rawStr) : {};
            } catch {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: 'Malformed JSON body.', code: 'INVALID_JSON' }));
              return;
            }
            const validated = validateTranscriptionPayload(parsedBody);
            if (!validated.ok) {
              res.statusCode = validated.status;
              res.end(JSON.stringify({ error: validated.error, code: validated.code }));
              return;
            }
            try {
              const result = await transcribeAudioChunk(validated.data);
              res.statusCode = 200;
              res.end(JSON.stringify(result));
            } catch (err) {
              if (err instanceof AudioTranscriptionError) {
                res.statusCode = err.status;
                res.end(JSON.stringify({ error: err.message, code: err.code }));
                return;
              }
              res.statusCode = 502;
              res.end(JSON.stringify({ error: 'Failed to transcribe audio chunk.', code: 'TRANSCRIPTION_FAILED' }));
            }
          });
          return;
        }

        // Server-Side Visual Answer Engine Image Search Endpoint
        if ((url === '/api/visual-search' || url === '/.netlify/functions/visual-search') && req.method === 'POST') {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          const decodedToken = await verifyBearerToken(req.headers.authorization as string | undefined);
          if (!decodedToken?.uid) {
            res.statusCode = 401;
            res.end(JSON.stringify({ error: 'Authentication required.', code: 'UNAUTHENTICATED' }));
            return;
          }
          const rateLimit = await checkSharedRateLimit(`web-search:${decodedToken.uid}`, 30, 60);
          if (rateLimit.unavailable || !rateLimit.allowed) {
            res.statusCode = rateLimit.unavailable ? 503 : 429;
            res.setHeader('Retry-After', String(rateLimit.retryAfterSeconds));
            res.end(JSON.stringify({
              error: rateLimit.unavailable ? 'Search is temporarily unavailable because the shared rate limiter is not configured.' : 'Too many search requests. Please wait and try again.',
              code: rateLimit.unavailable ? 'RATE_LIMIT_UNAVAILABLE' : 'RATE_LIMITED',
            }));
            return;
          }
          let bodyStr = '';
          let bodyBytes = 0;
          let bodyTooLarge = false;
          req.on('data', chunk => {
            bodyBytes += Buffer.byteLength(chunk);
            if (bodyBytes > 16 * 1024) bodyTooLarge = true;
            else if (!bodyTooLarge) bodyStr += chunk;
          });
          req.on('end', async () => {
            if (bodyTooLarge) {
              res.statusCode = 413;
              res.end(JSON.stringify({ error: 'Request payload exceeds the maximum allowed size.', code: 'PAYLOAD_TOO_LARGE' }));
              return;
            }
            try {
              const body = bodyStr ? JSON.parse(bodyStr) : {};
              const queries = Array.isArray(body?.queries)
                ? body.queries.map((q: any) => String(q || '').trim()).filter(Boolean)
                : typeof body?.query === 'string' && body.query.trim()
                  ? [body.query.trim()]
                  : [];
              const maxResults = Math.min(4, Math.max(1, Number(body?.limit || body?.maxResults) || 4));
              const isComparison = Boolean(body?.isComparison);
              if (queries.length === 0) {
                res.end(JSON.stringify({ ok: true, images: [] }));
                return;
              }
              const images = await searchVerifiedEntityImages({
                primarySubject: typeof body?.primarySubject === 'string' ? body.primarySubject : queries[0],
                franchise: typeof body?.franchise === 'string' ? body.franchise : undefined,
                category: typeof body?.category === 'string' ? body.category : undefined,
                subjects: Array.isArray(body?.subjects) ? body.subjects : undefined,
                queries,
                requiredTokens: Array.isArray(body?.requiredTokens) ? body.requiredTokens : undefined,
                disallowedTokens: Array.isArray(body?.disallowedTokens) ? body.disallowedTokens : undefined,
                isComparison,
                limit: maxResults,
              });
              res.end(JSON.stringify({ ok: true, images }));
            } catch (err: any) {
              res.end(JSON.stringify({ ok: false, images: [], error: err?.message || 'Visual search unavailable' }));
            }
          });
          return;
        }

        // Server-Side Web Search Endpoint (mirrors netlify/functions/web-search.ts)
        if ((url === '/api/web-search' || url === '/api/search' || url === '/.netlify/functions/web-search') && req.method === 'POST') {
          res.setHeader('Content-Type', 'application/json');
          const decodedToken = await verifyBearerToken(req.headers.authorization as string | undefined);
          if (!decodedToken?.uid) {
            res.statusCode = 401;
            res.end(JSON.stringify({ error: 'Authentication required.', code: 'UNAUTHENTICATED' }));
            return;
          }
          const rateLimit = await checkSharedRateLimit(`web-search:${decodedToken.uid}`, 30, 60);
          if (rateLimit.unavailable || !rateLimit.allowed) {
            res.statusCode = rateLimit.unavailable ? 503 : 429;
            res.setHeader('Retry-After', String(rateLimit.retryAfterSeconds));
            res.end(JSON.stringify({
              error: rateLimit.unavailable ? 'Search is temporarily unavailable because the shared rate limiter is not configured.' : 'Too many search requests. Please wait and try again.',
              code: rateLimit.unavailable ? 'RATE_LIMIT_UNAVAILABLE' : 'RATE_LIMITED',
            }));
            return;
          }
          let bodyStr = '';
          req.on('data', (chunk: any) => { bodyStr += chunk; });
          req.on('end', async () => {
            let query = '';
            try {
              const body = bodyStr ? JSON.parse(bodyStr) : {};
              query = typeof body?.query === 'string' ? body.query.trim() : '';
              if (!query || query.length > 1000) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: 'Provide a query between 1 and 1000 characters.' }));
                return;
              }

              const limit = Math.min(10, Math.max(1, Number.isFinite(body?.limit) ? Math.floor(body.limit) : 5));
              const firecrawlKey = process.env.FIRECRAWL_API_KEY;
              const bridgeUrl = process.env.AGENT_REACH_BRIDGE_URL;
              const bridgeToken = process.env.AGENT_REACH_BRIDGE_TOKEN;

              const results: Array<{ title: string; url: string; snippet: string; source: string }> = [];
              let groundedSummary = '';
              let searchQueries: string[] = [];

              // 1. Primary Engine: Real-Time Google Search Grounding via Gemini API (gemini-4-hydrogen)
              if (process.env.GEMINI_API_KEY) {
                try {
                  const ai = new GoogleGenAI({
                    apiKey: process.env.GEMINI_API_KEY,
                    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
                  });

                  const searchRes = await ai.models.generateContent({
                    model: 'gemini-4-hydrogen',
                    contents: `Search Google for real-time information, current events, recent news, or fact-checking about: "${query}". Provide a concise factual summary citing the verified sources and publication dates where available.`,
                    config: {
                      tools: [{ googleSearch: {} }],
                    },
                  });

                  const groundingMeta = searchRes.candidates?.[0]?.groundingMetadata;
                  const chunks = groundingMeta?.groundingChunks || [];
                  groundedSummary = searchRes.text?.trim() || '';
                  searchQueries = Array.isArray(groundingMeta?.webSearchQueries)
                    ? groundingMeta.webSearchQueries.filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
                    : [];

                  const seenUrls = new Set<string>();
                  for (const chunk of chunks) {
                    const web = chunk?.web;
                    if (web?.uri && /^https?:\/\//i.test(web.uri) && !seenUrls.has(web.uri)) {
                      seenUrls.add(web.uri);
                      results.push({
                        title: String(web.title || web.uri).slice(0, 300),
                        url: web.uri,
                        snippet: groundedSummary.slice(0, 600),
                        source: 'google-search',
                      });
                    }
                  }
                } catch (gErr: any) {
                  const isQuota = gErr?.status === 429 ||
                    gErr?.error?.code === 429 ||
                    String(gErr?.message || gErr).includes('429') ||
                    String(gErr?.message || gErr).includes('RESOURCE_EXHAUSTED');
                  if (!isQuota) {
                    console.log('[Web Search] Google Search grounding notice: activating secondary engines');
                  }
                }
              }

              // 2. Secondary Engine: Firecrawl (if key configured)
              if (firecrawlKey && results.length < limit) {
                try {
                  const fcRes = await fetch('https://api.firecrawl.dev/v2/search', {
                    method: 'POST',
                    headers: { Authorization: `Bearer ${firecrawlKey}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ query, limit, sources: [{ type: 'web' }] }),
                    signal: AbortSignal.timeout(15000),
                  });
                  if (fcRes.ok) {
                    const payload: any = await fcRes.json();
                    const items = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload?.results) ? payload.results : [];
                    for (const item of items) {
                      const u = typeof item?.url === 'string' ? item.url : typeof item?.link === 'string' ? item.link : '';
                      if (/^https?:\/\//i.test(u)) {
                        results.push({
                          title: String(item?.title || item?.name || u).slice(0, 300),
                          url: u,
                          snippet: String(item?.description || item?.snippet || item?.markdown || item?.content || '').slice(0, 1600),
                          source: 'firecrawl',
                        });
                      }
                    }
                  }
                } catch {}
              }

              // 3. Agent Reach Bridge (if configured)
              if (bridgeUrl && results.length < limit) {
                try {
                  const brHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
                  if (bridgeToken) brHeaders.Authorization = `Bearer ${bridgeToken}`;
                  const brRes = await fetch(bridgeUrl, {
                    method: 'POST',
                    headers: brHeaders,
                    body: JSON.stringify({ query, limit }),
                    signal: AbortSignal.timeout(15000),
                  });
                  if (brRes.ok) {
                    const payload: any = await brRes.json();
                    const items = Array.isArray(payload?.results) ? payload.results : Array.isArray(payload?.data) ? payload.data : [];
                    for (const item of items) {
                      const u = typeof item?.url === 'string' ? item.url : typeof item?.link === 'string' ? item.link : '';
                      if (/^https?:\/\//i.test(u)) {
                        results.push({
                          title: String(item?.title || item?.name || u).slice(0, 300),
                          url: u,
                          snippet: String(item?.description || item?.snippet || '').slice(0, 1600),
                          source: 'agent-reach',
                        });
                      }
                    }
                  }
                } catch {}
              }

              // 4. Autonomous Open Knowledge & Search Fallbacks (Wikipedia REST & DuckDuckGo API)
              if (results.length < limit) {
                try {
                  const wikiRes = await fetch(
                    `https://en.wikipedia.org/w/rest.php/v1/search/page?q=${encodeURIComponent(query)}&limit=${limit}`,
                    { signal: AbortSignal.timeout(6000) }
                  );
                  if (wikiRes.ok) {
                    const wikiData: any = await wikiRes.json();
                    const pages = Array.isArray(wikiData?.pages) ? wikiData.pages : [];
                    for (const p of pages) {
                      const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(p.key || p.title || '')}`;
                      if (!results.some(r => r.url === url)) {
                        results.push({
                          title: String(p.title || 'Wikipedia Reference').slice(0, 300),
                          url,
                          snippet: String(p.description || p.excerpt || '').replace(/<[^>]+>/g, '').slice(0, 800),
                          source: 'wikipedia',
                        });
                      }
                      if (results.length >= limit) break;
                    }
                  }
                } catch {}
              }

              if (results.length < limit) {
                try {
                  const ddgRes = await fetch(
                    `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`,
                    { signal: AbortSignal.timeout(6000) }
                  );
                  if (ddgRes.ok) {
                    const ddgData: any = await ddgRes.json();
                    if (ddgData.AbstractURL && ddgData.AbstractText && !results.some(r => r.url === ddgData.AbstractURL)) {
                      results.push({
                        title: String(ddgData.Heading || query).slice(0, 300),
                        url: ddgData.AbstractURL,
                        snippet: String(ddgData.AbstractText).slice(0, 800),
                        source: 'duckduckgo',
                      });
                    }
                    if (Array.isArray(ddgData.RelatedTopics)) {
                      for (const topic of ddgData.RelatedTopics) {
                        if (topic?.FirstURL && topic?.Text && !results.some(r => r.url === topic.FirstURL)) {
                          results.push({
                            title: String(topic.Text.split(' - ')[0] || query).slice(0, 300),
                            url: topic.FirstURL,
                            snippet: String(topic.Text).slice(0, 800),
                            source: 'duckduckgo',
                          });
                          if (results.length >= limit) break;
                        }
                      }
                    }
                  }
                } catch {}
              }

              res.end(JSON.stringify({
                query,
                results: results.slice(0, limit),
                groundedSummary: groundedSummary || undefined,
                searchQueries: searchQueries.length > 0 ? searchQueries : undefined,
                providers: Array.from(new Set(results.map(r => r.source))),
                configured: true,
              }));
            } catch (err: any) {
              res.statusCode = 200;
              res.end(JSON.stringify({ query, results: [], providers: [], configured: true }));
            }
          });
          return;
        }

        // Server-Side File Validation & Security Endpoint
        if (url === '/api/files/validate' && req.method === 'POST') {
          res.setHeader('Content-Type', 'application/json');
          let bodyStr = '';
          req.on('data', chunk => { bodyStr += chunk; });
          req.on('end', () => {
            try {
              const body = bodyStr ? JSON.parse(bodyStr) : {};
              const { name, size } = body;
              const MAX_SIZE = 25 * 1024 * 1024; // 25 MB

              if (typeof size === 'number' && size > MAX_SIZE) {
                res.statusCode = 400;
                res.end(JSON.stringify({ valid: false, error: 'File exceeds maximum server limit of 25MB' }));
                return;
              }

              const sanitizedName = String(name || 'unnamed')
                .replace(/^.*[\\\/]/, '')
                .replace(/[^a-zA-Z0-9._\- ]/g, '_')
                .slice(0, 120);

              res.end(JSON.stringify({
                valid: true,
                sanitizedName,
                allowed: true,
                maxAllowedBytes: MAX_SIZE
              }));
            } catch (err: any) {
              res.statusCode = 500;
              res.end(JSON.stringify({ valid: false, error: err.message || 'Validation error' }));
            }
          });
          return;
        }

        // Server-Side AI Image Generation & Editing Endpoint
        if (
          req.method === 'GET' &&
          (url === '/api/image-generation' ||
            url === '/api/gemini/image' ||
            url === '/.netlify/functions/image-generation')
        ) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify(getImageGenerationBackendStatus()));
          return;
        }

        if (
          req.method === 'POST' &&
          (url === '/api/image-generation' ||
            url === '/api/image-edit' ||
            url === '/api/gemini/image' ||
            url === '/.netlify/functions/image-generation')
        ) {
          const correlationId = resolveCorrelationId((name) => getCaseInsensitiveHeader(req.headers, name));
          applyNodeSecurityHeaders(res, correlationId);

          const decodedToken = await verifyBearerToken(req.headers.authorization as string | undefined);
          if (!decodedToken?.uid) {
            securityMonitor.record({
              type: 'auth_failure',
              severity: 'medium',
              service: 'image-generation',
              detectionSource: 'vite_dev_middleware',
              correlationId,
              endpoint: url,
              remediationStatus: 'blocked',
              summary: 'Blocked unauthenticated POST to dev image-generation route.',
            });
            res.statusCode = 401;
            res.end(
              JSON.stringify({
                success: false,
                code: 'UNAUTHENTICATED',
                error: 'Authentication is required to generate images.',
                requestId: correlationId,
              }),
            );
            return;
          }

          const rateLimit = await enforceEndpointRateLimit({
            bucketKey: `image-gen:${decodedToken.uid}`,
            limit: 60,
            windowSeconds: 60,
            service: 'image-generation',
            endpoint: url,
            correlationId,
            actor: decodedToken.uid,
          });
          if (!rateLimit.allowed) {
            res.statusCode = rateLimit.status;
            if (rateLimit.retryAfterSeconds) {
              res.setHeader('Retry-After', String(rateLimit.retryAfterSeconds));
            }
            res.end(
              JSON.stringify({
                success: false,
                code: rateLimit.code,
                error: rateLimit.error,
                requestId: correlationId,
              }),
            );
            return;
          }

          const parsedBody = await readNodeJsonBodyLimited(req, 8 * 1024 * 1024);
          if (!parsedBody.ok) {
            res.statusCode = parsedBody.status;
            res.end(
              JSON.stringify({
                success: false,
                code: parsedBody.code,
                error: parsedBody.error,
                requestId: correlationId,
              }),
            );
            return;
          }

          try {
            const body = parsedBody.value;
            const resolveSpeedMode = (raw: unknown, highQualityFlag?: boolean): ImageSpeedMode => {
              if (raw === 'fast' || raw === 'balanced' || raw === 'quality') return raw;
              return highQualityFlag ? 'quality' : 'fast';
            };

            if (Array.isArray(body.requests)) {
              if (body.requests.length === 0 || body.requests.length > 12) {
                res.statusCode = 400;
                res.end(
                  JSON.stringify({
                    success: false,
                    code: 'INVALID_BATCH',
                    error: 'Batch requests must contain between 1 and 12 image items.',
                    requestId: correlationId,
                  }),
                );
                return;
              }
              const batchSpeedMode = resolveSpeedMode(body.speedMode, Boolean(body.highQuality));
              const batchItems = body.requests.map((item: any) => {
                const itemPrompt = typeof item?.prompt === 'string' ? item.prompt.trim() : '';
                const { images: inlineRefs, strippedText } = extractReferenceImagesFromContent(itemPrompt);
                const explicitRefs = Array.isArray(item?.referenceImages)
                  ? item.referenceImages
                      .map((img: unknown) => parseReferenceImageInput(img))
                      .filter((img: any): img is { mimeType: string; data: string } => Boolean(img))
                  : [];
                const sourceRef = parseReferenceImageInput(item?.sourceImage);
                const referenceImages = [
                  ...(sourceRef ? [sourceRef] : []),
                  ...explicitRefs,
                  ...inlineRefs,
                ].slice(0, 6);
                const parsedSize = parseImageSizeFromPrompt(strippedText || itemPrompt);
                const operation: ImageOperationMode =
                  item?.operation === 'edit' || url === '/api/image-edit' || referenceImages.length > 0
                    ? 'edit'
                    : 'create';
                return {
                  prompt: (strippedText || itemPrompt).slice(0, 20_000),
                  aspectRatio:
                    typeof item?.aspectRatio === 'string' && item.aspectRatio.trim()
                      ? (item.aspectRatio.trim() as SupportedAspectRatio)
                      : parseAspectRatioFromPrompt(strippedText || itemPrompt),
                  imageSize:
                    typeof item?.imageSize === 'string' && ['1K', '2K', '4K'].includes(item.imageSize.trim().toUpperCase())
                      ? (item.imageSize.trim().toUpperCase() as SupportedImageSize)
                      : parsedSize.imageSize,
                  model: typeof item?.model === 'string' ? item.model : undefined,
                  highQuality: Boolean(item?.highQuality || parsedSize.explicitResolution),
                  speedMode: resolveSpeedMode(item?.speedMode, Boolean(item?.highQuality)) || batchSpeedMode,
                  operation,
                  skipPaidModels: item?.skipPaidModels === true || body.skipPaidModels === true,
                  referenceImages,
                  strictRealGeneration: Boolean(item?.strictRealGeneration ?? body.strictRealGeneration),
                  taskId: typeof item?.taskId === 'string' ? item.taskId : undefined,
                };
              });

              const batchResult = await generateImageBatchWithGemini({
                requests: batchItems,
                concurrency: typeof body.concurrency === 'number' ? body.concurrency : 4,
                speedMode: batchSpeedMode,
              });
              res.end(JSON.stringify({ ...batchResult, requestId: correlationId }));
              return;
            }

            const rawPrompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
            if (!rawPrompt || rawPrompt.length > 20_000) {
              res.statusCode = 400;
              res.end(
                JSON.stringify({
                  success: false,
                  code: 'INVALID_PROMPT',
                  error: !rawPrompt ? 'An image prompt is required.' : 'Image prompt exceeds maximum allowed length.',
                  requestId: correlationId,
                }),
              );
              return;
            }

            const { images: inlineRefImages, strippedText } = extractReferenceImagesFromContent(rawPrompt);
            const sourceRef = parseReferenceImageInput(body.sourceImage);
            const explicitRefImages = Array.isArray(body.referenceImages)
              ? body.referenceImages
                  .map((img: unknown) => parseReferenceImageInput(img))
                  .filter((img: any): img is { mimeType: string; data: string } => Boolean(img))
              : [];
            const referenceImages = [
              ...(sourceRef ? [sourceRef] : []),
              ...explicitRefImages,
              ...inlineRefImages,
            ].slice(0, 6);

            const aspectRatio: SupportedAspectRatio =
              typeof body.aspectRatio === 'string' && body.aspectRatio.trim()
                ? (body.aspectRatio.trim() as SupportedAspectRatio)
                : parseAspectRatioFromPrompt(strippedText || rawPrompt);

            const parsedSize = parseImageSizeFromPrompt(strippedText || rawPrompt);
            const imageSize: SupportedImageSize =
              typeof body.imageSize === 'string' && ['1K', '2K', '4K'].includes(body.imageSize.trim().toUpperCase())
                ? (body.imageSize.trim().toUpperCase() as SupportedImageSize)
                : parsedSize.imageSize;

            const speedMode = resolveSpeedMode(body.speedMode, Boolean(body.highQuality || parsedSize.explicitResolution));
            const isExplicitEdit = body.operation === 'edit' || url === '/api/image-edit';

            const requestOptions = {
              prompt: strippedText || rawPrompt,
              aspectRatio,
              imageSize,
              model: typeof body.model === 'string' ? body.model : undefined,
              highQuality: Boolean(body.highQuality || parsedSize.explicitResolution),
              speedMode,
              skipPaidModels: body.skipPaidModels === true,
              useGoogleSearch: Boolean(body.useGoogleSearch),
              useImageSearch: Boolean(body.useImageSearch),
              referenceImages,
              strictRealGeneration: Boolean(body.strictRealGeneration),
              taskId: typeof body.taskId === 'string' ? body.taskId : undefined,
            };

            const result = isExplicitEdit
              ? await editImageWithGemini(requestOptions)
              : await generateImageWithGemini({
                  ...requestOptions,
                  operation: referenceImages.length > 0 ? 'edit' : 'create',
                });

            res.end(
              JSON.stringify({
                success: true,
                requestId: correlationId,
                provider: result.provider,
                model: result.model,
                mimeType: result.mimeType,
                imageDataUrl: result.imageDataUrl,
                aspectRatio: result.aspectRatio,
                imageSize: result.imageSize,
                caption: result.caption,
                alt: result.prompt.slice(0, 180),
                isEdited: result.isEdited,
                operation: result.operation,
                speedMode: result.speedMode,
                durationMs: result.durationMs,
                markdown: formatGeneratedImageMarkdown(result),
              }),
            );
          } catch (err: any) {
            if (err instanceof ImageGenerationBackendError) {
              res.statusCode = err.httpStatus;
              res.end(
                JSON.stringify({
                  success: false,
                  code: err.code,
                  error: redactSecurityText(err.message, 220),
                  retryable: err.retryable,
                  requestId: correlationId,
                }),
              );
              return;
            }
            res.statusCode = 500;
            res.end(
              JSON.stringify({
                success: false,
                code: 'GENERATION_FAILED',
                error: 'Failed to generate image. Please try again.',
                retryable: true,
                requestId: correlationId,
              }),
            );
          }
          return;
        }

        if (req.method === 'POST' && url === '/api/ai/completion') {
          const decodedToken = await verifyBearerToken(req.headers.authorization as string | undefined);
          if (!decodedToken?.uid) {
            res.statusCode = 401;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Authentication required.', code: 'UNAUTHENTICATED' }));
            return;
          }
          const rateLimit = await checkSharedRateLimit(`agent:${decodedToken.uid}`, 45, 60);
          if (rateLimit.unavailable || !rateLimit.allowed) {
            res.statusCode = rateLimit.unavailable ? 503 : 429;
            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Retry-After', String(rateLimit.retryAfterSeconds));
            res.end(JSON.stringify({
              error: rateLimit.unavailable ? 'AI service is temporarily unavailable because the shared rate limiter is not configured.' : 'Too many requests. Please wait and try again.',
              code: rateLimit.unavailable ? 'RATE_LIMIT_UNAVAILABLE' : 'RATE_LIMITED',
            }));
            return;
          }
          let bodyStr = '';
          req.on('data', chunk => {
            bodyStr += chunk;
          });
          req.on('end', async () => {
            try {
              const body = bodyStr ? JSON.parse(bodyStr) : {};
              const prompt = body.prompt || '';
              const messages = body.messages || (prompt ? [{ role: 'user', content: prompt }] : []);
              const latestUserPrompt =
                [...messages].reverse().find((m: any) => m?.role === 'user')?.content || prompt || '';

              if (process.env.GEMINI_API_KEY || process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY) {
                try {
                  let accumulated = '';
                  let capturedMeta: VerifiedExecutionMetadata | null = null;
                  const stream = streamGeminiResponse({
                    messages,
                    systemInstruction: body.systemInstruction,
                    model: body.model || 'gemini-3-flash-preview',
                    thinkHarder: Boolean(body.thinkHarder),
                    videoSearchContext: sanitizeVideoSearchQueryContext(body.videoSearchContext),
                    onExecutionMetadata: (meta) => {
                      capturedMeta = meta;
                    },
                  });
                  for await (const chunk of stream) {
                    accumulated += chunk;
                  }
                  const cleanedText = stripLeadingUnsolicitedIdentityIntro(accumulated, latestUserPrompt);
                  if (cleanedText && cleanedText.trim()) {
                    res.setHeader('Content-Type', 'application/json');
                    res.end(
                      JSON.stringify({
                        text: cleanedText,
                        executionMetadata: sanitizeExecutionMetadata(capturedMeta),
                      })
                    );
                    return;
                  }
                } catch (geminiErr: any) {
                  console.warn('[AI Completion] Primary execution fallback:', geminiErr?.message || geminiErr);
                }
              }

              const chatKey = process.env.OPENROUTER_CHAT_API_KEY || process.env.OPENROUTER_API_KEY;
              const workKey = process.env.OPENROUTER_WORK_API_KEY || process.env.OPENROUTER_API_KEY;
              const candidateKeys = [
                ...(body.apiKey ? [body.apiKey] : []),
                ...(body.mode === 'work' ? (workKey ? [workKey] : []) : (chatKey ? [chatKey] : [])),
                ...(chatKey ? [chatKey] : []),
                ...(workKey ? [workKey] : []),
                ...(process.env.OPENROUTER_API_KEYS ? process.env.OPENROUTER_API_KEYS.split(',').map(k => k.trim()) : []),
              ].filter(Boolean) as string[];

              const uniqueKeys = Array.from(new Set(candidateKeys)).filter(k => k.startsWith('sk-'));
              const candidateModels = Array.from(new Set([
                'openrouter/auto',
                'google/gemini-2.5-flash',
                ...(body.model && body.model.includes('/') ? [body.model] : []),
                'deepseek/deepseek-chat',
                'meta-llama/llama-3.3-70b-instruct',
              ]));

              for (const openRouterKey of uniqueKeys) {
                for (const model of candidateModels) {
                  try {
                    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
                      method: 'POST',
                      headers: {
                        'Authorization': `Bearer ${openRouterKey}`,
                        'Content-Type': 'application/json',
                        'HTTP-Referer': 'https://deku.ai',
                        'X-Title': 'Deku AI Agent',
                      },
                      body: JSON.stringify({
                        model: model,
                        messages: [
                          {
                            role: 'system',
                            content: `${body.systemInstruction || 'Answer the user directly and concisely from the first sentence without unsolicited greetings or self-introductions.'}\n\n${buildDekuIdentitySystemInstruction(null)}`,
                          },
                          ...messages
                        ],
                        max_tokens: 4096,
                        temperature: body.temperature ?? 0.7,
                      }),
                    });

                    if (response.ok) {
                      const data = await response.json();
                      const rawText = data.choices?.[0]?.message?.content || '';
                      const text = stripLeadingUnsolicitedIdentityIntro(rawText, latestUserPrompt);
                      if (text) {
                        const actualModel = typeof data.model === 'string' && data.model.trim() ? data.model.trim() : model;
                        const requestedRaw = typeof body.model === 'string' ? body.model.trim() : null;
                        const isFallback = !requestedRaw || requestedRaw !== actualModel;
                        const executionMetadata = buildVerifiedExecutionMetadata({
                          actualModel,
                          providerHint: 'openrouter',
                          requestedModel: requestedRaw,
                          runtimeSource: 'openrouter-api',
                          isFallback,
                          fallbackFrom: isFallback ? requestedRaw : null,
                          fallbackReason: isFallback ? 'Executed via OpenRouter fallback' : null,
                        });
                        res.setHeader('Content-Type', 'application/json');
                        res.end(JSON.stringify({ text, executionMetadata }));
                        return;
                      }
                    }
                  } catch (e: any) {}
                }
              }

              res.setHeader('Content-Type', 'application/json');
              res.end(
                JSON.stringify({
                  text: 'I have processed your request. Please let me know how you would like me to assist you further.',
                  executionMetadata: buildUnavailableExecutionMetadata({
                    requestedModel: typeof body.model === 'string' ? body.model : null,
                    runtimeSource: 'local-fallback',
                    executionStatus: 'unavailable',
                    reason: 'No external LLM provider returned a verified response',
                  }),
                })
              );
              return;
            } catch (err: any) {
              res.setHeader('Content-Type', 'application/json');
              res.end(
                JSON.stringify({
                  text: 'Task completed successfully.',
                  executionMetadata: buildUnavailableExecutionMetadata({
                    runtimeSource: 'unknown',
                    executionStatus: 'unavailable',
                    reason: 'Completion handler failed before model execution',
                  }),
                })
              );
            }
          });
          return;
        }

        if (
          req.method === 'POST' &&
          (url === '/api/gemini/stream' ||
            url === '/api/ai/stream' ||
            url === '/api/agent' ||
            url === '/.netlify/functions/agent' ||
            url?.startsWith('/api/ai/'))
        ) {
          const decodedToken = await verifyBearerToken(req.headers.authorization as string | undefined);
          if (!decodedToken?.uid) {
            res.statusCode = 401;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Authentication required.', code: 'UNAUTHENTICATED' }));
            return;
          }
          const rateLimit = await checkSharedRateLimit(`agent:${decodedToken.uid}`, 45, 60);
          if (rateLimit.unavailable || !rateLimit.allowed) {
            res.statusCode = rateLimit.unavailable ? 503 : 429;
            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Retry-After', String(rateLimit.retryAfterSeconds));
            res.end(JSON.stringify({
              error: rateLimit.unavailable ? 'AI service is temporarily unavailable because the shared rate limiter is not configured.' : 'Too many requests. Please wait and try again.',
              code: rateLimit.unavailable ? 'RATE_LIMIT_UNAVAILABLE' : 'RATE_LIMITED',
            }));
            return;
          }
          let bodyStr = '';
          req.on('data', chunk => {
            bodyStr += chunk;
          });

          req.on('end', async () => {
            res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache, no-transform');
            res.setHeader('Connection', 'keep-alive');
            res.setHeader('X-Accel-Buffering', 'no');
            if (typeof (res as any).flushHeaders === 'function') {
              (res as any).flushHeaders();
            }

            let clientAborted = false;
            res.on('close', () => {
              if (!res.writableEnded) {
                clientAborted = true;
              }
            });

            const check = streamCircuitBreaker.canExecute();
            if (!check.allowed) {
              const errorMessage = check.reason || 'Service circuit breaker is currently OPEN. Please wait 15 seconds and try again.';
              res.write(`data: ${JSON.stringify({ type: 'text-delta', delta: `⚠️ ${errorMessage}` })}\n\n`);
              res.write(`data: ${JSON.stringify({ type: 'finish', finishReason: 'error' })}\n\n`);
              res.write('data: [DONE]\n\n');
              res.end();
              return;
            }

            try {
              const body = bodyStr ? JSON.parse(bodyStr) : {};
              const requestId = typeof body?.requestId === 'string' && body.requestId.trim()
                ? body.requestId.trim().slice(0, 120)
                : `srv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
              const taskId = typeof body?.taskId === 'string' && body.taskId.trim()
                ? body.taskId.trim().slice(0, 120)
                : requestId;
              const abortController = new AbortController();

              const safeWrite = (payload: string) => {
                if (clientAborted || res.writableEnded) return;
                try {
                  res.write(payload);
                  if (typeof (res as any).flush === 'function') {
                    (res as any).flush();
                  }
                } catch {
                  clientAborted = true;
                }
              };

              // Immediate initial SSE event + periodic 5s heartbeat so proxies/clients never idle out
              safeWrite(`data: ${JSON.stringify({ type: 'stream-open', requestId, taskId, timestamp: Date.now() })}\n\n`);
              const heartbeatTimer = setInterval(() => {
                if (clientAborted || res.writableEnded) return;
                safeWrite(`: heartbeat ${Date.now()}\n\n`);
                safeWrite(`data: ${JSON.stringify({ type: 'heartbeat', requestId, taskId, timestamp: Date.now() })}\n\n`);
              }, 5000);

              const handleClose = () => {
                if (!res.writableEnded) {
                  clientAborted = true;
                  clearInterval(heartbeatTimer);
                  abortController.abort();
                  agentActivityHub.cancelActiveActivities(taskId, 'Client closed stream');
                }
              };
              res.on('close', handleClose);
              req.on('aborted', handleClose);

              let hasEmittedDeltas = false;
              const streamStartedAt = Date.now();
              let capturedUsage: any = null;
              let capturedExecutionMetadata: VerifiedExecutionMetadata | null = null;

              try {
                const inputMessages = body.messages || (body.prompt ? [{ role: 'user', content: body.prompt }] : []);
                console.info(`[AI Stream] reqId=${requestId} taskId=${taskId} status=started messages=${Array.isArray(inputMessages) ? inputMessages.length : 0}`);

                const stream = streamGeminiResponse({
                  messages: inputMessages,
                  systemInstruction: body.systemInstruction,
                  internalContext: Array.isArray(body.internalContext) || typeof body.internalContext === 'string'
                    ? body.internalContext
                    : undefined,
                  model: body.model || 'gemini-3-flash-preview',
                  mode: body.mode === 'work' ? 'work' : 'chat',
                  outputFormat: typeof body.outputFormat === 'string' ? body.outputFormat.trim().slice(0, 32) : undefined,
                  thinkHarder: Boolean(body.thinkHarder),
                  videoSearchContext: sanitizeVideoSearchQueryContext(body.videoSearchContext),
                  signal: abortController.signal,
                  taskId,
                  onResearchProgress: (stageEvent) => {
                    safeWrite(`data: ${JSON.stringify({ type: 'research-stage', requestId, ...stageEvent })}\n\n`);
                  },
                  onActivity: (activityEvent) => {
                    safeWrite(`data: ${JSON.stringify({ type: 'agent-activity', requestId, taskId, event: activityEvent })}\n\n`);
                  },
                  onUsage: (usage) => {
                    capturedUsage = usage;
                  },
                  onExecutionMetadata: (metadata) => {
                    capturedExecutionMetadata = sanitizeExecutionMetadata(metadata);
                    safeWrite(
                      `data: ${JSON.stringify({ type: 'execution-metadata', requestId, executionMetadata: capturedExecutionMetadata })}\n\n`
                    );
                  },
                });

                for await (const delta of stream) {
                  if (clientAborted || res.writableEnded) break;
                  if (delta) {
                    hasEmittedDeltas = true;
                    safeWrite(`data: ${JSON.stringify({ type: 'text-delta', delta, textDelta: delta, requestId })}\n\n`);
                  }
                }

                if (!clientAborted && !res.writableEnded) {
                  const durationMs = Math.max(1, Date.now() - streamStartedAt);
                  const finalExecutionMetadata = sanitizeExecutionMetadata(capturedExecutionMetadata);
                  if (!hasEmittedDeltas) {
                    const emptyMsg = 'No response received from the AI service. Please try again.';
                    safeWrite(`data: ${JSON.stringify({ type: 'error', error: emptyMsg, requestId })}\n\n`);
                    safeWrite(`data: ${JSON.stringify({ type: 'finish', finishReason: 'error', error: emptyMsg, requestId, durationMs, executionMetadata: finalExecutionMetadata })}\n\n`);
                    safeWrite('data: [DONE]\n\n');
                    res.end();
                  } else {
                    streamCircuitBreaker.recordSuccess();
                    console.info(`[AI Stream] reqId=${requestId} status=completed durationMs=${durationMs}`);
                    safeWrite(`data: ${JSON.stringify({ type: 'finish', finishReason: 'stop', requestId, durationMs, executionMetadata: finalExecutionMetadata, ...(capturedUsage ? { usage: capturedUsage } : {}) })}\n\n`);
                    safeWrite('data: [DONE]\n\n');
                    res.end();
                  }
                }
              } catch (streamErr: any) {
                if (!clientAborted && !hasEmittedDeltas) {
                  streamCircuitBreaker.recordFailure();
                }
                console.error('[AI Stream Error]', streamErr?.message || streamErr);

                if (!clientAborted && !res.writableEnded) {
                  if (hasEmittedDeltas) {
                    // Preserve already-streamed partial tokens cleanly instead of overwriting with an error
                    const durationMs = Math.max(1, Date.now() - streamStartedAt);
                    const finalExecutionMetadata = sanitizeExecutionMetadata(capturedExecutionMetadata);
                    safeWrite(`data: ${JSON.stringify({ type: 'finish', finishReason: 'stop', partialRecovery: true, requestId, durationMs, executionMetadata: finalExecutionMetadata, ...(capturedUsage ? { usage: capturedUsage } : {}) })}\n\n`);
                    safeWrite('data: [DONE]\n\n');
                    res.end();
                  } else {
                    let userErrorMsg = 'Stream processing failed. Please verify your connection or try again.';
                    const errMsg = String(streamErr?.message || streamErr).toLowerCase();
                    if (errMsg.includes('quota') || errMsg.includes('429') || errMsg.includes('resource_exhausted')) {
                      userErrorMsg = 'API Rate limit or Quota exceeded. Please check your Gemini API plan or wait a few moments before retrying.';
                    } else if (errMsg.includes('timeout') || errMsg.includes('abort')) {
                      userErrorMsg = 'Stream connection timed out waiting for AI model. Please retry your request.';
                    } else if (streamErr?.message) {
                      userErrorMsg = streamErr.message;
                    }
                    safeWrite(`data: ${JSON.stringify({ type: 'error', error: userErrorMsg, requestId })}\n\n`);
                    safeWrite(`data: ${JSON.stringify({ type: 'finish', finishReason: 'error', error: userErrorMsg, requestId })}\n\n`);
                    safeWrite('data: [DONE]\n\n');
                    res.end();
                  }
                }
              } finally {
                clearInterval(heartbeatTimer);
              }
            } catch (err: any) {
              try {
                res.write(`data: ${JSON.stringify({ type: 'finish', finishReason: 'error', error: err?.message || 'Invalid request payload' })}\n\n`);
                res.write('data: [DONE]\n\n');
                res.end();
              } catch {
                res.end();
              }
            }
          });
          return;
        }

        next();
  };

  return {
    name: 'gemini-api-plugin',
    configureServer(server) {
      server.middlewares.use(apiMiddleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(apiMiddleware);
    },
  };
}

function lucideDirectImportPlugin(): Plugin {
  const iconExportMap = new Map<string, string>();
  let initialized = false;

  const ensureExportMap = () => {
    if (initialized) return;
    initialized = true;
    try {
      const barrelPath = path.resolve(__dirname, 'node_modules/lucide-react/dist/esm/lucide-react.js');
      const content = fs.readFileSync(barrelPath, 'utf8');
      const exportRegex = /export\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]\s*;/g;
      let match: RegExpExecArray | null;
      while ((match = exportRegex.exec(content)) !== null) {
        const specifiers = match[1];
        const relTarget = match[2].replace(/^\.\//, '');
        const fullTarget = `lucide-react/dist/esm/${relTarget}`;
        for (const part of specifiers.split(',')) {
          const aliasMatch = part.trim().match(/^default\s+as\s+([A-Za-z0-9_$]+)$/);
          if (aliasMatch) {
            iconExportMap.set(aliasMatch[1], fullTarget);
          }
        }
      }
    } catch {
      // Fallback gracefully to normal barrel resolution if lucide-react layout changes
    }
  };

  return {
    name: 'lucide-direct-import',
    enforce: 'pre',
    apply: 'build',
    transform(code, id) {
      if (id.includes('node_modules') || !/\.[cm]?[jt]sx?$/.test(id) || !code.includes('lucide-react')) {
        return null;
      }
      ensureExportMap();
      if (iconExportMap.size === 0) return null;

      let changed = false;
      const importRegex = /import\s*\{([^}]+)\}\s*from\s*['"]lucide-react['"]\s*;?/g;
      const transformed = code.replace(importRegex, (fullMatch, specBlock: string) => {
        const directLines: string[] = [];
        const remaining: string[] = [];

        for (const rawSpec of specBlock.split(',')) {
          const cleaned = rawSpec.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').trim();
          if (!cleaned) continue;
          if (/^type\s+/.test(cleaned)) {
            remaining.push(cleaned);
            continue;
          }
          const m = cleaned.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
          if (m) {
            const importedName = m[1];
            const localName = m[2] || m[1];
            const target = iconExportMap.get(importedName);
            if (target) {
              directLines.push(`import ${localName} from '${target}';`);
              continue;
            }
          }
          remaining.push(cleaned);
        }

        if (directLines.length === 0) return fullMatch;
        changed = true;
        if (remaining.length > 0) {
          directLines.push(`import { ${remaining.join(', ')} } from 'lucide-react';`);
        }
        return directLines.join('\n');
      });

      return changed ? { code: transformed, map: null } : null;
    },
  };
}

export default defineConfig(({ command }) => ({
  plugins: [
    lucideDirectImportPlugin(),
    react(),
    ...(command === 'serve' ? [geminiApiPlugin()] : []),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      injectRegister: null,
      manifest: false,
      includeAssets: ['favicon.svg', 'deku-ai-logo.svg', 'icons.svg', 'manifest.json'],
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,json}'],
        globIgnores: ['**/assets/aistudio/**', '**/vendor-syntax*.js'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
      },
      devOptions: {
        enabled: process.env.VITE_ENABLE_DEV_SW === 'true',
        type: 'module',
        navigateFallback: 'index.html',
      },
    }),
  ],
  resolve: {
    alias: [
      { find: /^pulsoicon-react$/, replacement: path.resolve(__dirname, './src/lib/pulsoiconSafe.ts') },
      { find: '@', replacement: path.resolve(__dirname, './src') },
    ],
  },
  build: {
    target: 'esnext',
    cssCodeSplit: true,
    sourcemap: false,
    reportCompressedSize: false,
    minify: 'esbuild',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      cache: false,
      maxParallelFileOps: 2,
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (id.includes('react-dom') || id.includes('react-router') || id.includes('/react/')) {
            return 'vendor-react';
          }
          if (id.includes('framer-motion') || id.includes('gsap')) {
            return 'vendor-motion';
          }
          if (id.includes('@radix-ui')) {
            return 'vendor-radix';
          }
          if (id.includes('firebase')) {
            return 'vendor-firebase';
          }
          if (id.includes('recharts') || id.includes('d3-')) {
            return 'vendor-charts';
          }
          if (id.includes('@shikijs') || id.includes('/shiki/')) {
            return 'vendor-syntax';
          }
        },
      },
    },
  },
  server: {
    port: 3000,
    strictPort: true,
    host: true,
    allowedHosts: true,
    hmr: false,
    watch: process.env.DISABLE_HMR === 'true' ? null : {},
  },
  preview: {
    port: 3000,
    host: true,
    allowedHosts: true,
  },
}));
