# Security hardening regression suite.
#
# These tests pin the security fixes introduced by the repository-wide
# hardening pass. Source-contract assertions follow the existing repo
# convention (see agentActivitySystem.test.ts, liveAudioTranscription.test.ts)
# for handlers whose runtime dependencies (Firebase Admin, Upstash, provider
# APIs) are not available in the unit-test environment; pure functions are
# exercised directly.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateSafeExternalUrl } from '../server/rtie';

const repoRoot = resolve(process.cwd());
const readSrc = (relPath: string): string =>
  readFileSync(resolve(repoRoot, relPath), 'utf8');

describe('SSRF hardening — validateSafeExternalUrl', () => {
  it('blocks loopback, private, and metadata targets (existing contract)', () => {
    expect(validateSafeExternalUrl('http://127.0.0.1:8080/admin').valid).toBe(false);
    expect(validateSafeExternalUrl('http://169.254.169.254/latest/meta-data/').valid).toBe(false);
    expect(validateSafeExternalUrl('http://localhost:3000/api/secrets').valid).toBe(false);
    expect(validateSafeExternalUrl('file:///etc/passwd').valid).toBe(false);
    expect(validateSafeExternalUrl('http://10.1.2.3/').valid).toBe(false);
    expect(validateSafeExternalUrl('http://192.168.1.5/').valid).toBe(false);
  });

  it('blocks numeric, hex, and octal obfuscated IPv4 literals (new)', () => {
    // 2130706433 == 127.0.0.1
    expect(validateSafeExternalUrl('http://2130706433/').valid).toBe(false);
    // 0x7f000001 == 127.0.0.1
    expect(validateSafeExternalUrl('http://0x7f000001/').valid).toBe(false);
    // 0177.0.0.1 == 127.0.0.1 (octal)
    expect(validateSafeExternalUrl('http://0177.0.0.1/').valid).toBe(false);
    // 0xA9FEA9FE == 169.254.169.254
    expect(validateSafeExternalUrl('http://0xA9FEA9FE/latest/meta-data/').valid).toBe(false);
  });

  it('blocks IPv4-mapped IPv6 loopback (new)', () => {
    expect(validateSafeExternalUrl('http://[::ffff:127.0.0.1]/').valid).toBe(false);
    expect(validateSafeExternalUrl('http://[::ffff:169.254.169.254]/').valid).toBe(false);
  });

  it('still allows legitimate public URLs', () => {
    expect(validateSafeExternalUrl('https://ai.google.dev/gemini-api/docs/models').valid).toBe(true);
    expect(validateSafeExternalUrl('https://example.com/article?q=1#frag').valid).toBe(true);
  });
});

describe('CRITICAL fix — image generation endpoint is authenticated and throttled', () => {
  const src = readSrc('netlify/functions/image-generation.ts');

  it('verifies a bearer token before any billable provider call', () => {
    expect(src).toContain("verifyBearerToken(req.headers.get('authorization')");
    expect(src).toContain("'UNAUTHENTICATED'");
  });

  it('applies a per-user rate limit keyed on the verified uid', () => {
    expect(src).toContain("checkSharedRateLimit(`image-gen:${decodedToken.uid}`");
  });

  it('IP-throttles the public GET status probe', () => {
    expect(src).toContain('image-gen-status:');
  });

  it('frontend image-generation callers attach the shared Authorization header', () => {
    expect(readSrc('src/lib/imageStudio.ts')).toContain('getFirebaseAuthorizationHeader');
    expect(readSrc('src/lib/toolFramework.ts')).toContain('getFirebaseAuthorizationHeader');
    expect(readSrc('src/components/image-studio/ImageStudioPage.tsx')).toContain(
      'getFirebaseAuthorizationHeader'
    );
  });
});

describe('HIGH fix — RTIE fetch path validates DNS and redirects', () => {
  const src = readSrc('server/rtie/contentExtractionService.ts');

  it('runs DNS-level validation before fetching user-supplied URLs', () => {
    expect(src).toContain("import { validateBrowserNavigationUrlWithDns } from '../sandbox/security'");
    expect(src).toMatch(/const dnsCheck = await validateBrowserNavigationUrlWithDns\(/);
  });

  it('re-validates the post-redirect target (redirect SSRF)', () => {
    expect(src).toContain('Redirect target blocked by SSRF policy.');
    expect(src).toMatch(/redirectDnsCheck/);
  });
});

describe('HIGH fix — connectors token vault has no shared-identity fallback', () => {
  const src = readSrc('server/connectorsService.ts');

  /** Slice a single function body: from its declaration to the next top-level export. */
  const functionSlice = (declaration: string): string => {
    const start = src.indexOf(declaration);
    if (start === -1) return '';
    const rest = src.slice(start + declaration.length);
    const nextDecl = rest.search(/export (async )?function |export const /);
    return nextDecl === -1 ? rest : rest.slice(0, nextDecl);
  };

  it('getUserToken no longer consults the usr_manus_default shared identity', () => {
    expect(functionSlice('export function getUserToken')).not.toContain('usr_manus_default');
  });

  it('revokeUserToken can no longer delete shared-identity credentials', () => {
    expect(functionSlice('export function revokeUserToken')).not.toContain('usr_manus_default');
  });

  it('isUserTokenExpiringSoon no longer consults the shared identity', () => {
    expect(functionSlice('export function isUserTokenExpiringSoon')).not.toContain('usr_manus_default');
  });
});

describe('Endpoint coverage — authentication and rate limiting', () => {
  const authenticatedRateLimited: Array<[string, RegExp]> = [
    ['netlify/functions/study.ts', /checkSharedRateLimit\(`study:\$\{decoded\.uid\}`/],
    ['netlify/functions/checkpoints.ts', /checkSharedRateLimit\(`checkpoints:\$\{userId\}`/],
    ['netlify/functions/permissions.ts', /checkSharedRateLimit\(`permissions:\$\{authenticatedUserId\}`/],
    ['netlify/functions/attachments.ts', /checkSharedRateLimit\(`attachments:\$\{decoded\.uid\}`/],
    ['netlify/functions/connectors.ts', /checkSharedRateLimit\(/],
    ['netlify/functions/agent-status.ts', /checkSharedRateLimit\(`agent-status:/],
    ['netlify/functions/workspace-integrations.ts', /checkSharedRateLimit\(/],
    ['server/cloudSqlRoutes.ts', /checkSharedRateLimit\(`sql:\$\{uid\}`/],
  ];

  for (const [file, pattern] of authenticatedRateLimited) {
    it(`${file} applies a shared rate limit`, () => {
      expect(readSrc(file)).toMatch(pattern);
    });
  }
});

describe('Resource protection fixes', () => {
  it('checkpoints body limit counts received bytes (chunked bypass closed)', () => {
    const src = readSrc('netlify/functions/checkpoints.ts');
    expect(src).toContain('parseJsonBodyLimited(req, 1024 * 1024)');
  });

  it('checkpoint in-memory store is bounded with eviction', () => {
    const src = readSrc('netlify/functions/checkpoints.ts');
    expect(src).toContain('CHECKPOINT_STORE_MAX_ENTRIES');
    expect(src).toContain('evictCheckpointStoreIfFull');
  });

  it('cloud SQL routes cap body accumulation', () => {
    const src = readSrc('server/cloudSqlRoutes.ts');
    expect(src).toContain('MAX_JSON_BODY_BYTES');
  });

  it('cloud SQL routes never reflect raw database errors to clients', () => {
    const src = readSrc('server/cloudSqlRoutes.ts');
    expect(src).toContain("sendJson(res, 500, { error: 'Database query failed. Please try again later.' })");
    expect(src).not.toMatch(/sendJson\(res, 500, \{ error: error\?\.message/);
  });
});

describe('Webhook replay protection', () => {
  const src = readSrc('server/webhooks/webhookEngine.ts');

  it('supports a timestamp-bound generic HMAC signature', () => {
    expect(src).toContain('x-webhook-timestamp');
    expect(src).toContain('outside 5-minute replay tolerance');
  });
});

describe('MCP credential handling', () => {
  it('never persists plaintext auth payloads in any environment', () => {
    const src = readSrc('server/mcp/mcpBridgeService.ts');
    const fnSrc = src.slice(src.indexOf('function sealAuthPayload'));
    expect(fnSrc).not.toContain('return { devAuthPayload: json }');
    expect(fnSrc).toContain('ENCRYPTION_SECRET_REQUIRED');
  });
});

describe('Sandbox provider hardening', () => {
  it('E2B template IDs are restricted to the approved catalog', () => {
    const src = readSrc('server/sandbox/providers/e2bProvider.ts');
    expect(src).toContain('approvedTemplates');
  });

  it('DNS validation fails closed in production when lookup errors', () => {
    const src = readSrc('server/sandbox/security.ts');
    const fnSrc = src.slice(src.indexOf('export async function validateBrowserNavigationUrlWithDns'));
    expect(fnSrc).toContain("process.env.CONTEXT === 'production'");
    expect(fnSrc).toMatch(/DNS resolution for "\$\{host\}" failed/);
  });
});

describe('Error hygiene — internal error strings are not returned to clients', () => {
  it('agent.ts 500 handler returns a generic message', () => {
    const src = readSrc('netlify/functions/agent.ts');
    expect(src).not.toMatch(/error: error\?\.message \|\| 'Internal server error'/);
    expect(src).toContain('encountered an internal error while processing this request');
  });

  it('study.ts, attachments.ts, connectors.ts, workspace-integrations.ts redact 500 details', () => {
    expect(readSrc('netlify/functions/study.ts')).not.toMatch(/error: err\?\.message/);
    expect(readSrc('netlify/functions/attachments.ts')).not.toMatch(/error: err\?\.message/);
    expect(readSrc('netlify/functions/connectors.ts')).not.toMatch(/error: err\?\.message/);
    expect(readSrc('netlify/functions/workspace-integrations.ts')).not.toMatch(/error: err\?\.message/);
  });
});

describe('Frontend isolation and reliability fixes', () => {
  it('sign-out purges user-specific service worker caches', () => {
    const swSrc = readSrc('src/sw.ts');
    expect(swSrc).toContain('PURGE_USER_CACHES');
    expect(swSrc).toContain('PRESERVED_NON_USER_CACHES');
    expect(readSrc('src/lib/firebase.ts')).toContain("postMessage({ type: 'PURGE_USER_CACHES' })");
  });

  it('fallback agent stream reader is cancelled when superseded', () => {
    const src = readSrc('src/hooks/useAgentTask.ts');
    expect(src).toContain("reader.cancel('Fallback stream superseded by a newer request')");
  });

  it('live sync SSE loop detects stalls instead of blocking forever', () => {
    const src = readSrc('src/lib/liveSyncClient.ts');
    expect(src).toContain('STALL_TIMEOUT_MS');
    expect(src).toContain('live-sync stall detected');
  });
});

describe('Admin SDK placement guard', () => {
  it('firebase-admin.ts refuses to evaluate in a browser context', () => {
    const src = readSrc('src/lib/firebase-admin.ts');
    expect(src).toContain('runningInBrowser');
    expect(src).toContain('server-only');
  });
});

describe('Firestore rules — no tautological grants', () => {
  const rules = readSrc('firestore.rules');

  it('the connectivity probe uses an explicit literal grant, not a tautology', () => {
    expect(rules).not.toContain('request.time != null');
    expect(rules).toMatch(/match \/test\/connection \{[\s\S]*?allow get: if true;/);
  });

  it('keeps the catch-all deny rule intact', () => {
    expect(rules).toContain('allow read, write: if false;');
  });
});
