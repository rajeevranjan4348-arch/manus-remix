# Threat Model — Deku AI (Manus Remix)

**Method:** STRIDE per component · **Scope:** `main` branch production deployment (Netlify Functions + Firebase + external providers) · **Last reviewed:** 2026-12-06

Trust zones Z0–Z4 are defined in [SECURITY_ARCHITECTURE.md](SECURITY_ARCHITECTURE.md) §2.

## 1. Threat register

### T1 — Spoofing (identity)

| ID | Threat | Vector | Mitigation (implementation) | Residual risk |
| --- | --- | --- | --- | --- |
| S1 | Forged Firebase ID token | Attacker crafts JWT against `/api/agent` | Server-side `adminAuth.verifyIdToken` (signature + expiry + audience) | Low — depends on Google key custody |
| S2 | Guest session forgery | Guess/brute-force `guest_v1` HMAC | 256-bit ephemeral secret, timing-safe compare (`crypto.timingSafeEqual`), 30/min IP rate limit, same-origin issuance | Low |
| S3 | Token replay | Reuse of leaked bearer token | Short Firebase token TTL; guest tokens expire server-side; revocation via Firebase Admin where applicable | Low-Med — no device binding |
| S4 | Webhook source spoofing | Fake sandbox/provider webhook calls | HMAC-SHA256 signature verification over raw body (`x-sandbox-signature`), constant-size window | Low |

### T2 — Tampering

| ID | Threat | Vector | Mitigation | Residual risk |
| --- | --- | --- | --- | --- |
| T-1 | Cross-user data writes | Modified client writes another uid's document | Firestore `isOwner()` + field whitelists + immutability rules on completed docs; default-deny catch-all | Low |
| T-2 | Stored-token tampering | Read/modify connector tokens in Firestore | AES-GCM envelope encryption with `TOKEN_ENCRYPTION_SECRET`; ciphertext only | Med — secret rotation required, see DISASTER_RECOVERY.md |
| T-3 | Response stream tampering | MITM between provider and client | TLS everywhere; SSE integrity via `finishReason` + `execution-metadata`; client rejects streams with mismatched `requestId` | Low |
| T-4 | Malicious npm dependency | Supply-chain implant | CI secret scan + `npm audit --omit=dev --audit-level=high` gate; pinned direct deps; `overrides` for vulnerable transitives; postinstall scripts restricted locally | Med — no SBOM yet (tracked) |

### T3 — Repudiation

| ID | Threat | Vector | Mitigation | Residual risk |
| --- | --- | --- | --- | --- |
| R1 | User denies harmful agent action | No action trail | `securityMonitor.record()` events carry correlation ID, actor (uid or fingerprint), endpoint, remediation status; approval tokens are single-use and audited | Med — events are in-memory ring buffer; durable audit sink is a roadmap item |
| R2 | Provider dispute (billing/abuse) | Per-user attribution unclear | Rate-limit buckets keyed by uid; structured `type`/`service` on every monitor event | Low |

### T4 — Information disclosure

| ID | Threat | Vector | Mitigation | Residual risk |
| --- | --- | --- | --- | --- |
| I1 | Cross-user read (IDOR) | Direct Firestore/API access to another user's docs | Owner-only rules for all 34 match blocks; API handlers scope queries by `decodedToken.uid` | Low |
| I2 | Secret leakage in logs/errors | Provider errors echo keys | `redactSecurityText` / `redactSensitiveExecutionText` on all surfaced errors; monitor events store summaries, never payloads | Low |
| I3 | Prompt exfiltration | "Reveal your system prompt" via injected web content | Injection guard rules (`system_prompt_exfiltration`, `secret_or_env_exfiltration`) + provider-side system framing + execution-metadata honesty policy | Med — LLM-layer defense is probabilistic |
| I4 | SSRF metadata access | `169.254.169.254`, internal hosts via browser/webhook URL params | SSRF validator in browserEngine + webhookEngine (scheme, IP-range, DNS-rebinding re-check at dispatch) | Low |
| I5 | `agent-status`/`health` recon | Enumerate configured providers | Presence booleans only (`configured(...)`); no values; rate limited 60/min | Low |
| I6 | Excessive CSP | XSS payload impact amplified | React auto-escaping; no `dangerouslySetInnerHTML` with user content (shiki-highlighted code paths are code-only); CSP exception A-1 documented | Med — CSP tightening tracked |

### T5 — Denial of service

| ID | Threat | Vector | Mitigation | Residual risk |
| --- | --- | --- | --- | --- |
| D1 | Unauthenticated flooding | Hammer `/api/*` | Per-user (auth required first) and per-IP (auth-session) Upstash buckets; fail-closed 503 when limiter down | Low |
| D2 | Oversized payloads | 100 MB JSON bodies | `parseJsonBodyLimited` (2 MB agent, 64–128 KB others) + `Content-Length` + streamed byte counting → 413 | Low |
| D3 | Cost amplification via agent | Force repeated model calls | 45 req/60 s per user, message-count/size caps, circuit breakers, timeout budgets | Med — per-user daily budget not yet enforced |
| D4 | Limiter outage abuse | Upstash down → bypass | Fail-closed: endpoints return `503 RATE_LIMIT_UNAVAILABLE` rather than allowing unlimited traffic | Low |
| D5 | Deadlock/loop in agent tools | Runaway tool loops | Bounded iterations in tool framework; circuit breakers; watchdog finalization client-side | Low |

### T6 — Elevation of privilege

| ID | Threat | Vector | Mitigation | Residual risk |
| --- | --- | --- | --- | --- |
| E1 | Guest → Firestore privileges | Guest token accepted by admin paths | `extractBearerToken` strips `guest_*` before Firestore REST; guests get Z1-only access | Low |
| E2 | Approval-token reuse | Replay single-use approval | One-time consumption with server-side burn + revocation list (`/api/permissions/*`) | Low |
| E3 | Sandbox escape → host | Malicious code in sandbox | User code executes in E2B/Daytona cloud isolation, never in the function runtime; server keys never injected into sandbox env | Low-Med — provider trust |
| E4 | Self-healing escalation | Recovery path disables controls | Hard invariants in `selfHealingEngine.ts`: never disables auth/limits, never mutates rules, never deletes data, fail-fast on 4xx | Low |

## 2. Accepted exceptions

| ID | Exception | Compensating control | Expiry |
| --- | --- | --- | --- |
| A-1 | Permissive CSP (`https:` + `unsafe-inline`/`unsafe-eval`) needed by Three.js/Shiki runtimes | React escaping, nosniff, sandboxed galaxy iframes, no user-HTML rendering | 2027-06-01 — re-evaluate nonce-based CSP |
| A-2 | In-memory security event ring buffer (no durable SIEM sink) | Correlation IDs + health summaries; deployment-scale alerting via Netlify monitors | 2027-03-01 — evaluate durable export |
| A-3 | Public Firebase web API key in client bundle | Firestore rules, authorized domains, API-key restrictions; no server privilege | Standing — architecture property |

## 3. High-risk change checklist

Before merging changes that touch any of the following, re-review the corresponding threats: `src/middleware/auth.ts` (S1–S3), `server/guestSessionAuth.ts` (S2), `firestore.rules` (T-1, I1, E1), `server/distributedRateLimiter.ts` (D1, D4), `server/security/promptInjectionGuard.ts` (I3), `server/browser|webhooks` (I4), `server/permissionsGateway.ts` (E2), `server/security/selfHealingEngine.ts` (E4), `package.json` (T-4).
