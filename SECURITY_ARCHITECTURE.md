# Security Architecture — Deku AI

## Trust boundaries

```
Browser (untrusted)
   │  Bearer token (Firebase ID token | guest_v1 HMAC token)
   ▼
Netlify Function edge (per-request, stateless)
   │  1. verifyBearerToken  → server-side identity only
   │  2. checkSharedRateLimit (Upstash Redis, fail-closed in prod)
   │  3. parseJsonBodyLimited (byte-counted)
   │  4. ownership checks via verified uid
   ▼
Server services (server/*) ──► External providers
   ├── Firebase Admin (verifyIdToken)      → Firestore (rules: default deny)
   ├── Gemini / Anthropic / OpenRouter     → model APIs (server-held keys)
   ├── E2B / Daytona / HTTP runtime worker → isolated sandboxes (no host exec)
   ├── Browserless / Browserbase           → isolated remote browsers
   ├── Upstash Redis                       → rate limits, idempotency, durable KV
   └── QStash / background worker (HMAC)   → async task queue
```

## Authentication

- Firebase ID tokens verified with the Admin SDK (`src/middleware/auth.ts`).
  The Admin SDK bootstrap (`src/lib/firebase-admin.ts`) is guarded against
  client bundling and supports explicit credentials via
  `FIREBASE_SERVICE_ACCOUNT_JSON`.
- Guest sessions: HMAC-SHA256 signed `guest_v1.<payload>.<sig>` tokens with
  constant-time comparison, 12 h TTL, uid pattern validation. Issued only by
  the origin-checked, IP-throttled `/api/auth/session`.
- Session/token revocation: guest tokens expire server-side (no revocation
  list needed); Firebase sessions follow SDK revocation semantics.

## Authorization

- Every durable resource is keyed by `userId` (e.g. `manus:col:mcp_servers:{uid}:{id}`,
  `manus:sb:{uid}:{sandboxId}` idempotency keys, Firestore
  `users/{uid}/...` subcollections). Cross-user access requires engine-level
  ownership checks that run on every operation (verified by tests).
- RBAC on tools: static policy catalog + per-user policies through
  `permissionsGateway` (single-use approval tokens bound to
  user + tool + args hash, CAS burn-on-use, revocable, append-only audit).

## Request hardening chain

| Control | Implementation |
| --- | --- |
| Authn | `verifyBearerToken` on every protected route |
| Rate limit | `checkSharedRateLimit` per uid / per IP; 503 when limiter unavailable in production |
| Payload cap | `parseJsonBodyLimited` (counts received bytes; immune to chunked-encoding bypass) |
| Origin | `/api/auth/session` validates Origin vs Host; bearer-token model makes CSRF largely inapplicable (no cookies) |
| SSRF | `validateBrowserNavigationUrlWithDns` + post-redirect re-validation; numeric/hex/octal IP literal blocking; IPv4-mapped IPv6 decoding; DNS fail-closed in production |
| Error hygiene | Generic client errors; server-side detail logs; `redactSensitiveExecutionText` for any execution-derived text |
| Correlation | `X-Request-ID` echoed and logged |

## Secrets management

- All provider keys are server-only env vars; client `VITE_*` vars are public
  by definition and contain no secrets.
- Connector/MCP credentials are sealed with AES-256-GCM
  (`TOKEN_ENCRYPTION_SECRET`, scrypt-derived key). Plaintext persistence is
  refused in every environment.
- Sandbox processes receive only denylist-sanitized env vars
  (`sanitizeSandboxEnv` blocks `*_API_KEY`, `*_SECRET`, `*_TOKEN`, …).
- Logs never contain tokens or keys (redaction + log hygiene tests).

## Code execution isolation

- No `child_process` anywhere in the request path; providers are HTTPS JSON APIs.
- Workspace paths canonicalized and confined (`resolveWorkspacePath`).
- Commands screened (`validateSandboxCommand`); >60 s commands require approval.
- Timeouts clamped per sandbox limits; E2B template IDs restricted to the
  approved catalog; provider callbacks HMAC-verified and fail-closed.

## Observability

- Structured error logs with request ids; recovery telemetry
  (`server/recoveryTelemetry.ts`); circuit breakers for model providers
  (`server/circuitBreaker.ts`); health endpoints (`/api/health`,
  `/api/agent/status` — IP-throttled).

## Residual gaps (tracked)

- Redis durable-store keys for sandbox/browser-session records are not
  uid-prefixed (engine-level checks cover access today; uid-prefixing is the
  roadmap item to make isolation structural).
- E2B plan-level resource quotas (CPU/memory) are provider-managed; per-sandbox
  limits are enforced for Daytona but rely on plan defaults for E2B.
- `GET /api/connectors` unauthenticated (catalog only, IP-throttled).
- Browserless token in query string (provider limitation, never logged).
