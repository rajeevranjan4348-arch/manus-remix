# Threat Model — Deku AI

Scope: Netlify function backend, Firebase data layer, AI agent runtime,
sandbox execution, browser automation, connectors/MCP, background jobs.

Assets: provider API keys, user conversation/task data, connector OAuth
tokens, sandbox workspaces, approval/permission state, availability.

## STRIDE summary

| Threat | Vector | Control (verified) |
| --- | --- | --- |
| Spoofing | Forged bearer tokens; guest token forgery | Admin SDK `verifyIdToken`; HMAC guest tokens, constant-time compare, uid pattern + expiry validation; secrets fail-closed |
| Tampering | Client-supplied `userId`, resource ids | Identity always derived from verified token; `body.userId !== uid → 403`; ownership checks on every engine operation |
| Repudiation | Silent destructive actions | Append-only audit/execution collections; single-use approval tokens bound to user+tool+args-hash; tool execution audit logs |
| Information disclosure | Error strings, logs, secret-bearing env in sandbox | Generic 500 messages; `redactSensitiveExecutionText`; `sanitizeSandboxEnv` denylist; no tokens in logs; MCP credentials AES-256-GCM sealed |
| Denial of service | Unauthenticated billable endpoints, unbounded bodies/stores | Auth + rate limits on all routes incl. image generation (10/min/uid); byte-counted body caps; bounded in-memory checkpoint store; IP-throttled public probes |
| Elevation of privilege | Prompt injection → tool abuse; malicious MCP tools | Permission gateway challenge flow; destructive tools force approval; unknown MCP tools default to privileged risk classification; model output treated as untrusted input |

## Attack surfaces & defenses

1. **Unauthenticated abuse of paid endpoints** — `/api/image-generation` was
   public. Now requires bearer auth, per-uid quota (10/min), IP-throttled
   status probe. Regression-tested.
2. **SSRF via research/browser/MCP** — DNS rebinding, redirect bounce,
   obfuscated IP literals. All validated pre-fetch and post-redirect; DNS
   failures fail closed in production; regression-tested.
3. **Cross-tenant credential use** — shared-identity token vault fallback
   removed; strict per-uid lookup; revocation owner-only. Regression-tested.
4. **Prompt injection / indirect injection** — webpage content sanitized
   (`sanitizeUntrustedWebContent`), separated from system instructions;
   retrieved content cannot override security policy; tool args validated;
   approval required for destructive actions.
5. **Sandbox escape / secret theft** — external isolated providers only;
   workspace confinement; env denylist; command screening; provider webhook
   HMAC with fail-closed secret enforcement.
6. **Webhook replay** — Stripe/Slack 5-min windows; generic provider supports
   timestamp-bound HMAC (`x-webhook-timestamp` ±5 min, `<ts>.<body>` signed);
   GitHub delivery-id dedupe.
7. **Rate-limit bypass** — limiter fails closed when Redis unavailable in
   production; guest rotation bounded by IP limit on token issuance.
8. **Cross-user device data** — sign-out purges user-specific service-worker
   caches (`PURGE_USER_CACHES`); offline sync replay filters by uid.

## Out of scope / assumptions

- Physical/device compromise of a signed-in browser (IndexedDB Firebase
  session is stealable by any XSS; no XSS sinks for untrusted content were
  found — verified by audit — but this remains the key invariant to keep).
- Compromise of external providers (E2B/Upstash/Netlify) is trusted
  infrastructure; compromise there is an incident-response scenario, not a
  code control.
- No guarantee of invulnerability: defenses are layered, tested, and
  monitored; findings are tracked in SECURITY_TEST_REPORT.md.
