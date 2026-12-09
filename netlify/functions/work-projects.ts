/**
 * Netlify Serverless Function: Universal Work Mode project services.
 * Routes: /api/work/* and /.netlify/functions/work-projects/*
 *
 * These endpoints plan projects, prepare deployment configuration, analyze
 * build errors and report honest provider capabilities. They do not execute
 * untrusted code; builds run in the external sandbox engine.
 */

import { checkSharedRateLimit } from '../../server/distributedRateLimiter';
import {
  composeProjectAgentBrief,
  planProjectRequest,
} from '../../src/lib/projectPlanning';
import { analyzeBuildFailure } from '../../src/lib/buildErrorAnalysis';
import { getWorkCapabilities } from '../../server/workProjects/capabilities';
import { prepareDeployment } from '../../server/workProjects/deploymentManager';
import { planCloudResources } from '../../server/workProjects/cloudResourceManager';
import { verifyBearerToken } from '../../src/middleware/auth';

const SECURITY_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: SECURITY_HEADERS,
  });
}

function redact(text: string): string {
  return String(text || '')
    .replace(/((?:api[_-]?key|token|secret|password|authorization)\s*[=:]\s*)[^\s,;]+/gi, '$1[redacted]')
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|AIza[0-9A-Za-z_-]{8,})\b/g, '[redacted]');
}

async function readJsonBody(req: Request, maxBytes = 48 * 1024): Promise<{ ok: true; data: any } | { ok: false; response: Response }> {
  const text = await req.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    return { ok: false, response: jsonResponse({ ok: false, code: 'PAYLOAD_TOO_LARGE', error: 'Request payload is too large.' }, 413) };
  }
  if (!text.trim()) return { ok: true, data: {} };
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, response: jsonResponse({ ok: false, code: 'BAD_REQUEST', error: 'Expected a JSON object body.' }, 400) };
    }
    return { ok: true, data: parsed };
  } catch {
    return { ok: false, response: jsonResponse({ ok: false, code: 'BAD_REQUEST', error: 'Malformed JSON body.' }, 400) };
  }
}

export async function handleWorkProjectsRequest(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const subPath = url.pathname
    .replace(/^\/\.netlify\/functions\/work-projects/, '')
    .replace(/^\/api\/work/, '') || '/';

  const decoded = await verifyBearerToken(req.headers.get('authorization') || undefined);
  if (!decoded?.uid) {
    return jsonResponse({ ok: false, code: 'UNAUTHENTICATED', error: 'Authentication required.' }, 401);
  }

  const rate = await checkSharedRateLimit(`work:${decoded.uid}`, 60, 60);
  if (rate.unavailable) {
    return jsonResponse({ ok: false, code: 'RATE_LIMIT_UNAVAILABLE', error: 'Work Mode services are temporarily unavailable.' }, 503);
  }
  if (!rate.allowed) {
    return jsonResponse({ ok: false, code: 'RATE_LIMITED', error: 'Too many Work Mode requests. Please wait a moment.' }, 429);
  }

  try {
    if (req.method === 'GET' && (subPath === '/capabilities' || subPath === '/')) {
      return jsonResponse({ ok: true, capabilities: getWorkCapabilities() });
    }

    if (req.method !== 'POST') {
      return jsonResponse({ ok: false, code: 'METHOD_NOT_ALLOWED', error: 'Use GET for capabilities and POST for other Work Mode endpoints.' }, 405);
    }

    const body = await readJsonBody(req);
    if (!body.ok) return body.response;
    const data = body.data;
    const prompt = typeof data.prompt === 'string' ? data.prompt.slice(0, 20_000) : '';

    if (subPath === '/plan') {
      if (!prompt.trim()) {
        return jsonResponse({ ok: false, code: 'INVALID_PROMPT', error: 'A project prompt is required.' }, 400);
      }
      const plan = planProjectRequest(prompt, {
        format: 'website',
        websiteName: typeof data.title === 'string' ? data.title.slice(0, 80) : undefined,
      });
      return jsonResponse({
        ok: true,
        plan,
        brief: plan.isBuildRequest ? composeProjectAgentBrief(plan, prompt) : null,
      });
    }

    if (subPath === '/debug/analyze') {
      const log = typeof data.log === 'string' ? data.log.slice(0, 60_000) : '';
      if (!log.trim()) {
        return jsonResponse({ ok: false, code: 'INVALID_LOG', error: 'Build output is required.' }, 400);
      }
      return jsonResponse({ ok: true, analysis: analyzeBuildFailure(log) });
    }

    if (subPath === '/deployment/prepare') {
      if (!prompt.trim()) {
        return jsonResponse({ ok: false, code: 'INVALID_PROMPT', error: 'A project prompt is required.' }, 400);
      }
      const targets = Array.isArray(data.targets)
        ? data.targets.filter((value: unknown): value is string => typeof value === 'string').slice(0, 8)
        : undefined;
      const preparation = prepareDeployment({
        prompt,
        title: typeof data.title === 'string' ? data.title.slice(0, 80) : undefined,
        targets,
      });
      return jsonResponse({ ok: true, preparation });
    }

    if (subPath === '/cloud/plan') {
      if (!prompt.trim()) {
        return jsonResponse({ ok: false, code: 'INVALID_PROMPT', error: 'A project prompt is required.' }, 400);
      }
      const cloudPlan = planCloudResources({
        prompt,
        title: typeof data.title === 'string' ? data.title.slice(0, 80) : undefined,
        confirmed: data.confirmed === true,
      });
      return jsonResponse({ ok: true, cloudPlan });
    }

    return jsonResponse({ ok: false, code: 'NOT_FOUND', error: 'Unknown Work Mode endpoint.' }, 404);
  } catch (error: any) {
    const message = redact(error?.message || 'Unexpected Work Mode service error.').slice(0, 400);
    return jsonResponse({ ok: false, code: 'WORK_SERVICE_ERROR', error: message }, 500);
  }
}

export default async (req: Request) => handleWorkProjectsRequest(req);
