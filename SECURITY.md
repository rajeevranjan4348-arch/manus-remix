# Security Policy — Deku AI (Manus Remix)

**Status:** Active · **Last reviewed:** 2026-12-06 · **Owner:** rajeevranjan4348-arch

## 1. Supported deployment

| Surface | Description | Security support |
| --- | --- | --- |
| `main` branch | Production build source (Netlify + Firebase) | Full — audited, tested, monitored |
| Netlify Functions (`netlify/functions/*`) | All `/api/*` serverless endpoints | Full — zero-trust pipeline, fail-closed |
| Firebase (Auth, Firestore) | Identity and per-user data plane | Full — strict security rules, owner-only access |
| `main` prior commits | Historical snapshots | Best effort — no fixes backported |
| Other branches (`arena/*`, `agent-v2/*`) | Experimental | None — never deploy |

## 2. Reporting a vulnerability

1. **Preferred:** open a GitHub Security Advisory ("Report a vulnerability") on this repository — private by default.
2. **Fallback:** open a regular issue titled `[SECURITY] <short summary>` **without technical exploit details**, then continue privately.

**Do not** open a public issue with reproduction steps, payloads, or affected endpoints for an exploitable finding.

Response targets:

| Severity | First response | Status update cadence | Target fix |
| --- | --- | --- | --- |
| Critical | 24 h | Daily | 7 days |
| High | 72 h | Every 2 days | 14 days |
| Medium | 7 days | Weekly | 30 days |
| Low | 14 days | On milestone | Best effort |

Please include: affected endpoint/file, request shape (no real credentials), observed vs expected behavior, and your assessment of impact. We will never ask you to send us production user data or live tokens.

## 3. Non-negotiable engineering invariants

These apply to every change (manual or agent-generated). CI and code review enforce them:

1. **Never disable authentication, authorization, rate limiting, or validation** to "recover" a failing service. The self-healing engine (`server/security/selfHealingEngine.ts`) is hard-wired to fail fast on 400/401/403/404/413/422 instead of retrying them.
2. **Never auto-modify production security rules.** Firestore rule changes are human-reviewed pull requests validated by `firestore.rules.test.ts`.
3. **Never delete user data as part of automated recovery.**
4. **Never deploy unverified code.** `main` must pass: type check (`tsc --noEmit`), full test suite (`vitest run`), production build (`npm run build`), secret scan, and production-dependency audit.
5. **Structured logs are secret-free.** `redactSecurityText()` / `redactSensitiveExecutionText()` strip credentials, tokens, API keys, and PII before any log, telemetry, or error response leaves the server. Never log `Authorization` headers, provider keys, or raw user content.
6. **Fail closed.** When the shared distributed rate limiter (`server/distributedRateLimiter.ts`) is unavailable, AI/search endpoints return `503 RATE_LIMIT_UNAVAILABLE` — they never degrade to unauthenticated or unlimited operation.
7. **Never fabricate tool or model results.** The agent stream carries `execution-metadata` describing which provider/model actually ran; the client renders it verbatim and must not invent success states.

## 4. Required production configuration

Server-only secrets (Netlify environment, never `VITE_*`, never committed):

| Variable | Requirement |
| --- | --- |
| `GEMINI_API_KEY` | Provider key, server-side only |
| `TOKEN_ENCRYPTION_SECRET` | Independent random ≥ 32 chars; encrypts connector/webhook tokens at rest |
| `POLICY_GATEWAY_SECRET` | Independent random ≥ 32 chars; fail-closed permission gateway |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | Shared atomic per-user rate limiting across serverless instances |
| `FIREBASE_SERVICE_ACCOUNT` | Admin SDK token verification |
| `E2B_API_KEY` | Sandbox execution (server-side; sandboxes run in E2B's isolated cloud, not this app) |
| `BACKGROUND_WORKER_SECRET` | ≥ 16 chars; durable background task dispatch |
| `SCHEDULER_SECRET` | External cron trigger auth |

Client-exposable values are limited to publishable identifiers (`VITE_BLINK_PROJECT_ID`, `VITE_BLINK_PUBLISHABLE_KEY`, `VITE_GOOGLE_MAPS_API_KEY` restricted to allowed domains + required APIs, public API base URLs). The Firebase web API key in `firebase-applet-config.json` is a public client identifier by design; protection is enforced by Firestore security rules, authorized domains, and API-key restrictions — it must never gain server privileges.

## 5. Control summary (with implementation locations)

| Control | Implementation |
| --- | --- |
| Identity | Firebase ID token verification (`src/middleware/auth.ts`) + HMAC guest sessions (`server/guestSessionAuth.ts`, timing-safe compare) |
| Zero-trust request pipeline | Method check → auth → shared rate limit → bounded JSON parse → schema validation → injection telemetry on every endpoint (see `netlify/functions/agent.ts`, `server/security/apiSecurityGateway.ts`) |
| Tenant isolation | Firestore rules with `isOwner()` on every collection (`firestore.rules`, 34 match blocks, default-deny catch-all) |
| Rate limiting | Per-user buckets via Upstash Redis (`server/distributedRateLimiter.ts`), fail-closed |
| Prompt-injection defense | `server/security/promptInjectionGuard.ts` — weighted rule engine + tool-argument audit + event logging |
| Permission boundaries | `server/permissionsGateway.ts` + single-use approval tokens (`/api/permissions/*`) |
| SSRF protection | `server/browser/browserEngine.ts`, `server/webhooks/webhookEngine.ts` — private-network/DNS-rebinding blocks, HTTPS enforcement |
| Sandbox isolation | `server/sandbox/` — E2B/Daytona providers with server-side keys, per-user durable context, redacted error surfaces |
| Secrets at rest | `TOKEN_ENCRYPTION_SECRET` AES envelope for stored third-party tokens |
| Supply chain | CI secret scan, `npm audit --omit=dev` gate, pinned direct deps, `overrides` for vulnerable transitives |
| Monitoring | `server/security/securityMonitor.ts` structured events (severity, actor, endpoint, remediation status, correlation ID) + `/api/health?deep=true` |
| Self-healing | Failure classification, bounded retries with jitter, circuit breakers (`server/circuitBreaker.ts`), stale-state cleanup — no security-sensitive auto-actions |

## 6. Exception handling

Any deviation from the invariants above requires a written exception in this file with: reason, scope, expiry date, and compensating control. Exceptions without all four fields are invalid.

## Related documents

- [SECURITY_ARCHITECTURE.md](SECURITY_ARCHITECTURE.md) — full control architecture and data flows
- [THREAT_MODEL.md](THREAT_MODEL.md) — STRIDE analysis per component
- [SECURITY_TEST_REPORT.md](SECURITY_TEST_REPORT.md) — executed test evidence
- [INCIDENT_RESPONSE.md](INCIDENT_RESPONSE.md) — severity model and playbooks
- [DISASTER_RECOVERY.md](DISASTER_RECOVERY.md) / [BACKUP_POLICY.md](BACKUP_POLICY.md) — resilience and backup
- [SYSTEM_HEALTH.md](SYSTEM_HEALTH.md) — health endpoints, metrics, alert thresholds
