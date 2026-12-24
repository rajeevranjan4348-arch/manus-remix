/**
 * Centralized Zero-Trust API Security Gateway
 *
 * Shared security primitives for Netlify Functions and Node/Vite API routes:
 * - Hardened API response security headers + X-Request-ID correlation IDs
 * - Safe, secret-redacted error responses (never leaks internal stack traces or keys)
 * - Client fingerprint extraction for rate limiting & anomaly correlation
 * - Bounded JSON body parsing for Netlify event-style & Web Fetch Request handlers
 * - Same-origin / allowlisted Origin verification for state-changing browser requests
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { checkSharedRateLimit } from '../distributedRateLimiter';
import { redactSecurityText, securityMonitor } from './securityMonitor';

export const DEFAULT_API_SECURITY_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

export function resolveCorrelationId(
  headerGetter: (name: string) => string | null | undefined,
): string {
  const incoming = (headerGetter('x-request-id') || headerGetter('x-correlation-id') || '').trim();
  if (incoming && /^[a-zA-Z0-9_.:-]{4,100}$/.test(incoming)) {
    return incoming;
  }
  return `req_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

export function buildApiSecurityHeaders(
  correlationId: string,
  extra?: Record<string, string>,
): Record<string, string> {
  return {
    ...DEFAULT_API_SECURITY_HEADERS,
    'X-Request-ID': correlationId,
    ...(extra || {}),
  };
}

export function secureJsonResponse(
  data: unknown,
  status = 200,
  correlationId = resolveCorrelationId(() => null),
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: buildApiSecurityHeaders(correlationId, extraHeaders),
  });
}

export function createSafeServerErrorMessage(err: unknown, fallbackMessage: string): string {
  // Log-safe redaction hook reserved for callers; never expose raw internal errors to clients.
  void redactSecurityText(err, 180);
  return fallbackMessage;
}

export function getCaseInsensitiveHeader(
  headers: Record<string, string | string[] | undefined> | undefined,
  name: string,
): string {
  if (!headers) return '';
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      if (Array.isArray(v)) return String(v[0] || '');
      if (typeof v === 'string') return v;
    }
  }
  return '';
}

export function extractClientFingerprint(
  headerGetter: (name: string) => string | null | undefined,
): string {
  const forwarded =
    headerGetter('x-nf-client-connection-ip') ||
    headerGetter('x-forwarded-for')?.split(',')[0] ||
    headerGetter('x-real-ip') ||
    'unknown';
  const ua = (headerGetter('user-agent') || '').slice(0, 80);
  return crypto
    .createHash('sha256')
    .update(`${forwarded.trim()}|${ua}`)
    .digest('hex')
    .slice(0, 20);
}

/**
 * Enforces distributed rate limiting and records structured security events on rejection.
 */
export async function enforceEndpointRateLimit(params: {
  bucketKey: string;
  limit: number;
  windowSeconds: number;
  service: string;
  endpoint: string;
  correlationId: string;
  actor?: string;
}): Promise<
  | { allowed: true }
  | { allowed: false; status: 429 | 503; code: string; error: string; retryAfterSeconds?: number }
> {
  const check = await checkSharedRateLimit(params.bucketKey, params.limit, params.windowSeconds);
  if (check.unavailable) {
    securityMonitor.record({
      type: 'provider_failure',
      severity: 'high',
      service: params.service,
      detectionSource: 'api_security_gateway',
      correlationId: params.correlationId,
      actor: params.actor,
      endpoint: params.endpoint,
      remediationStatus: 'blocked',
      summary: 'Distributed rate limiter unavailable in fail-closed production mode.',
    });
    return {
      allowed: false,
      status: 503,
      code: 'RATE_LIMIT_UNAVAILABLE',
      error: 'Service temporarily unavailable because rate limiting is not configured.',
    };
  }

  if (!check.allowed) {
    securityMonitor.record({
      type: 'rate_limit_exceeded',
      severity: 'medium',
      service: params.service,
      detectionSource: 'api_security_gateway',
      correlationId: params.correlationId,
      actor: params.actor,
      endpoint: params.endpoint,
      remediationStatus: 'blocked',
      summary: `Rate limit exceeded on ${params.endpoint} (limit ${params.limit}/${params.windowSeconds}s).`,
      metadata: {
        limit: params.limit,
        windowSeconds: params.windowSeconds,
        retryAfterSeconds: check.retryAfterSeconds,
      },
    });
    return {
      allowed: false,
      status: 429,
      code: 'RATE_LIMITED',
      error: 'Too many requests. Please wait a moment and try again.',
      retryAfterSeconds: check.retryAfterSeconds,
    };
  }

  return { allowed: true };
}

/**
 * Bounded JSON parser for legacy Netlify Lambda-style `event.body` strings.
 */
export function parseEventJsonBodyLimited(
  rawBody: unknown,
  maxBytes: number,
):
  | { ok: true; value: Record<string, any> }
  | { ok: false; status: 400 | 413; code: string; error: string } {
  const text = typeof rawBody === 'string' ? rawBody : '';
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    return {
      ok: false,
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
      error: `Request payload exceeds the ${Math.round(maxBytes / 1024)}KB limit.`,
    };
  }
  if (!text.trim()) {
    return { ok: true, value: {} };
  }
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_PAYLOAD',
        error: 'Expected a JSON object body.',
      };
    }
    return { ok: true, value: parsed as Record<string, any> };
  } catch {
    return {
      ok: false,
      status: 400,
      code: 'BAD_REQUEST',
      error: 'Malformed JSON payload.',
    };
  }
}

/**
 * Bounded JSON body reader for Node HTTP IncomingMessage (used by Cloud SQL & Vite dev routes).
 * Enforces an actual streamed byte cap so chunked bodies cannot exhaust memory.
 */
export function readNodeJsonBodyLimited(
  req: IncomingMessage,
  maxBytes = 1024 * 1024,
): Promise<
  | { ok: true; value: Record<string, any> }
  | { ok: false; status: 400 | 413; code: string; error: string }
> {
  return new Promise((resolve) => {
    const rawContentLength = req.headers['content-length'];
    if (rawContentLength !== undefined) {
      const lengthStr = Array.isArray(rawContentLength) ? rawContentLength[0] : String(rawContentLength);
      if (!/^\d+$/.test(lengthStr)) {
        resolve({
          ok: false,
          status: 400,
          code: 'INVALID_CONTENT_LENGTH',
          error: 'Content-Length must be a non-negative integer.',
        });
        return;
      }
      if (Number(lengthStr) > maxBytes) {
        resolve({
          ok: false,
          status: 413,
          code: 'PAYLOAD_TOO_LARGE',
          error: `Request payload exceeds the ${Math.round(maxBytes / 1024)}KB limit.`,
        });
        return;
      }
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const finish = (
      result:
        | { ok: true; value: Record<string, any> }
        | { ok: false; status: 400 | 413; code: string; error: string },
    ) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        finish({
          ok: false,
          status: 413,
          code: 'PAYLOAD_TOO_LARGE',
          error: `Request payload exceeds the ${Math.round(maxBytes / 1024)}KB limit.`,
        });
        req.destroy();
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (settled) return;
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) {
        finish({ ok: true, value: {} });
        return;
      }
      try {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          finish({
            ok: false,
            status: 400,
            code: 'INVALID_PAYLOAD',
            error: 'Expected a JSON object body.',
          });
          return;
        }
        finish({ ok: true, value: parsed as Record<string, any> });
      } catch {
        finish({
          ok: false,
          status: 400,
          code: 'BAD_REQUEST',
          error: 'Malformed JSON payload.',
        });
      }
    });

    req.on('error', () => {
      finish({
        ok: false,
        status: 400,
        code: 'BAD_REQUEST',
        error: 'Failed to read request body.',
      });
    });
  });
}

export function applyNodeSecurityHeaders(res: ServerResponse, correlationId: string): void {
  for (const [k, v] of Object.entries(buildApiSecurityHeaders(correlationId))) {
    res.setHeader(k, v);
  }
}

/**
 * Verifies Origin header (when present on browser requests) against the Host header
 * or configured ALLOWED_ORIGINS allowlist to prevent cross-site request abuse.
 */
export function isOriginAllowed(
  originHeader: string | null | undefined,
  hostHeader: string | null | undefined,
): boolean {
  const origin = (originHeader || '').trim();
  if (!origin) return true; // Non-browser or same-origin requests without Origin header

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return false;
  }

  const isProd = process.env.NODE_ENV === 'production';
  if (parsedOrigin.protocol !== 'https:' && parsedOrigin.protocol !== 'http:') {
    return false;
  }
  const isLocal = parsedOrigin.hostname === 'localhost' || parsedOrigin.hostname === '127.0.0.1';
  if (isProd && parsedOrigin.protocol !== 'https:' && !isLocal) {
    return false;
  }

  const host = (hostHeader || '').split(',')[0].trim().toLowerCase();
  const expectedScheme = isProd && !isLocal ? 'https:' : parsedOrigin.protocol;
  if (host && parsedOrigin.protocol === expectedScheme && parsedOrigin.host.toLowerCase() === host) {
    return true;
  }

  // Allow localhost / 127.0.0.1 in non-production environments
  if (!isProd && isLocal) {
    return true;
  }

  const extraAllowed = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  if (extraAllowed.includes(parsedOrigin.origin.toLowerCase())) {
    return true;
  }

  return false;
}
