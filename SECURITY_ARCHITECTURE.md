# Security Architecture — Deku AI (Manus Remix)

**Status:** Active · **Last reviewed:** 2026-12-06 · **Applies to:** `main` branch

## 1. System topology

```
┌──────────────────────────────────────────────────────────────────────────┐
│ Client (React 19 + Vite SPA, Capacitor Android shell)                    │
│  • Firebase JS SDK (Auth, Firestore direct reads of own documents)      │
│  • IndexedDB local cache (chat history, drafts)                         │
│  • SSE reader with watchdog, adaptive batcher, partial preservation     │
└───────────────┬──────────────────────────────────────────────────────────┘
                │ HTTPS (Bearer: Firebase ID token | guest_v1 HMAC token)
                ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ Netlify Edge → redirects (netlify.toml) → Netlify Functions              │
│  Step 0  Method allow-list            (405 otherwise)                    │
│  Step 1  verifyBearerToken            (Firebase Admin JWT or HMAC guest) │
│  Step 2  Shared rate limit            (Upstash Redis, per-user, fail-    │
│                                       closed → 503 if unavailable)       │
│  Step 3  Bounded JSON body parse      (parseJsonBodyLimited, 413/400)    │
│  Step 4  Schema validation            (roles, lengths, counts bounded)   │
│  Step 5  Injection telemetry scan     (promptInjectionGuard, non-blocking│
│                                       observe + record)                  │
│  Step 6  Capability execution         (permission gateway + approval     │
│                                       tokens for privileged actions)     │
│  Step 7  Response hardening           (buildApiSecurityHeaders: nosniff, │
│                                       no-store, referrer policy, request │
│                                       ID; error redaction)               │
└──────┬───────────────┬───────────────┬───────────────┬──────────────────┘
       │               │               │               │
       ▼               ▼               ▼               ▼
┌────────────┐  ┌────────────┐  ┌────────────┐  ┌────────────────┐
│ Gemini /   │  │ Firecrawl  │  │ E2B /      │  │ Firebase Admin │
│ OpenRouter │  │ / Agent    │  │ Daytona    │  │ (Auth + Firestore│
│ (server    │  │ Reach /    │  │ sandbox    │  │  per-user docs, │
│ keys only) │  │ public APIs│  │ providers  │  │  owner-only rules)│
└────────────┘  └────────────┘  └────────────┘  └────────────────┘
```

Key property: **the client never holds a provider credential.** Every model call, search call, sandbox call, and admin operation executes inside a Netlify Function after the seven-step pipeline.

## 2. Trust zones

| Zone | Contents | Boundary |
| --- | --- | --- |
| Z0 — Untrusted | User input, external web content, tool stdout, webhook payloads | Treated as data, never as instructions (injection guard + untrusted-context framing) |
| Z1 — Edge | Netlify Functions | Auth, rate limit, validation, redaction |
| Z2 — App data | Firestore per-user collections | Owner-only rules; admin SDK bypasses only for token verification |
| Z3 — Execution | E2B/Daytona sandboxes, remote browser sessions | Isolated provider infrastructure; server-side keys; per-user session scoping |
| Z4 — Secrets | Netlify env vars | Server-only; runtime redaction on any surfaced error |

## 3. Authentication and session model

1. **Firebase ID tokens** — verified server-side via `adminAuth.verifyIdToken` (`src/middleware/auth.ts`). No session secret lives client-side beyond the standard Firebase persistence.
2. **Guest sessions** — `guest_v1.` prefixed HMAC-signed tokens (`server/guestSessionAuth.ts`): random 12-byte uid, ephemeral per-process secret with server-start randomization, **timing-safe signature comparison**, same-origin enforcement at issuance (`/api/auth/session`), IP rate limit (30/min).
3. **Guest tokens are second-class by design** — functions extract them out before passing credentials to Firestore REST (`extractBearerToken` in sandbox/browser functions), so guest identities can never read Firestore.

## 4. Authorization model

- **Firestore:** default-deny catch-all (`match /{document=**} { allow read, write: if false; }`), then per-collection rules with `isOwner(userId)` (uid equality), strict `hasOnly` field whitelists, per-field type/length validation, and immutability constraints on completed conversations (`firestore.rules`, validated by `firestore.rules.test.ts`).
- **Serverless endpoints:** every operational route requires a verified uid; buckets are keyed `service:uid` (e.g. `agent:<uid>`, 45 req/60 s) — never `service:ip` alone, so a shared NAT cannot weaponize another user's quota.
- **Privileged agent actions** (shell, fill, click, external delivery) route through `server/permissionsGateway.ts` with single-use approval tokens, revocation lists, and policy checks; denial responses never leak policy internals.

## 5. Data flows and isolation

| Data | Written by | Read by | Cross-user leakage control |
| --- | --- | --- | --- |
| Chat sessions / messages | Client + Firestore sync | Owner only (`isOwner`) | uid equality on every rule |
| Agent memory (`memories`) | Client/UI | Owner only | List-level validation, size caps |
| Checkpoints / tasks | Functions (lease + owner checks) | Owner + worker (secret) | Lease expiry recovery, no global reads |
| Connector OAuth tokens | Functions (AES-GCM with `TOKEN_ENCRYPTION_SECRET`) | Never returned to client | Encrypt-at-rest + redaction |
| Webhook endpoints | Functions with SSRF validation | Owner only | Private-IP/DNS-rebinding blocks at create + dispatch |
| Sandbox filesystem | E2B/Daytona per-user sandbox | Sandbox owner via session token | Ephemeral infra, no shared volumes |

## 6. AI agent containment

1. **Prompt-injection guard** (`server/security/promptInjectionGuard.ts`): weighted detectors for instruction override, system-prompt exfiltration, secret/env exfiltration (`process.env`, provider key names), role-hijack delimiters, approval bypass, and outbound exfil commands; risky tool arguments (path traversal, metadata SSRF) are audited before execution.
2. **Identity integrity** (`server/modelIdentity.ts`): every stream carries sanitized `execution-metadata` (provider/model actually used, `runtimeSource`). Degraded local-fallback responses are explicitly labeled `degraded` — the UI cannot mistake them for provider output.
3. **Cost/loop bounds**: message count (≤ 200), per-message size (≤ 500 KB), body cap (2 MB), rate limits, circuit breakers with half-open probes, timeout budgets (`server/streamReliability.ts`).
4. **No simulated tool success**: tool execution either returns real provider results or an explicit error/degraded state; the system prompt forbids placeholder fabrication and the frontend watchdog finalizes partial text instead of inventing completion.

## 7. Failure containment (self-healing without security regression)

- `server/circuitBreaker.ts` — CLOSED/OPEN/HALF_OPEN per provider (Gemini, OpenRouter, global), failure thresholds, half-open success threshold 2, metrics exported to `/api/health?deep=true`.
- `server/security/selfHealingEngine.ts` — classifies failures (`transient_network`, `rate_limited`, `upstream_outage`, `timeout` vs `auth_or_permission`, `client_validation`, `critical_internal`); retries only retryable classes with exponential backoff + jitter; **hard invariants** documented in the file header and enforced in code (fail-fast on 4xx validation/auth).
- `server/recoveryTelemetry.ts` + `securityMonitor` — bounded event ring buffers for health summaries; no raw payloads.

## 8. Transport and browser hardening

`netlify.toml` global headers: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera/mic/geo self-only), HSTS (`max-age=31536000; includeSubDomains; preload`), `X-XSS-Protection`, per-path cache control. API responses additionally receive `Cache-Control: no-store`, `X-Content-Type-Options`, and a correlation ID. The CSP is currently permissive (`https:` + `unsafe-inline`/`unsafe-eval`) — documented as accepted exception A-1 (Three.js/Shiki runtime needs) with planned tightening tracked in THREAT_MODEL.md.

## 9. Change control

- All changes via PR to `main`; CI (`.github/workflows/ci.yml`) is expected to gate on: secret scan → `tsc --noEmit` → full `vitest` suite (989 tests) → production build → production-dependency audit (`npm audit --omit=dev --audit-level=high`). **Note (2026-12-06): the CI workflow hardening commit could not be applied through automation because the GitHub App token lacks the `workflows` permission; the exact workflow content is documented in SECURITY_TEST_REPORT.md §7 and must be applied manually by a maintainer with workflow write access.**
- Firestore rule changes additionally require `firestore.rules.test.ts` to pass and human review of every `match` block diff.
- Dependency changes require re-running the audit gate; production dependencies currently report **0 known vulnerabilities** (verified 2026-12-06, see SECURITY_TEST_REPORT.md).
