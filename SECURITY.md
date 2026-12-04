# Security Policy — Deku AI (manus-remix)

## Reporting a vulnerability

Do NOT open a public GitHub issue for security vulnerabilities.

Report privately to the repository owner via GitHub Security Advisories
(Security → Report a vulnerability) or the maintainers' contact channel.
Include: affected file/endpoint, reproduction steps, impact assessment, and
any proof-of-concept (non-destructive only).

You will receive an acknowledgement within 72 hours. Please do not test
against production infrastructure or real user accounts.

## Supported configuration

| Component | Requirement |
| --- | --- |
| Hosting | Netlify Functions (Node.js runtime, no persistent processes) |
| Auth | Firebase Authentication (ID tokens) + server-issued HMAC guest sessions (`guest_v1.*`) |
| Database | Firestore (rules-enforced per-user isolation) + optional Cloud SQL (parameterized, uid-scoped) |
| Rate limiting | Upstash Redis REST (`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`) — **required in production**; limiter fails closed without it |
| Secrets | Server-side environment variables only; never in client bundles (`VITE_*` vars are public by definition) |

## Required server environment variables (production)

Critical (startup validation fails closed without them where noted):

- `POLICY_GATEWAY_SECRET` (min 32 chars) — permission gateway signing
- `TOKEN_ENCRYPTION_SECRET` (min 32 chars) — AES-256-GCM sealing of MCP/connector credentials
- `SESSION_SECRET` or `POLICY_GATEWAY_SECRET` (min 16 chars) — stable guest-session HMAC signing across instances
- `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` — distributed rate limiting
- `WEBHOOK_SIGNING_SECRET` (min 32 chars) — inbound webhook HMAC
- `SANDBOX_WEBHOOK_SECRET` (min 16 chars) — sandbox provider callback HMAC
- `SCHEDULER_SECRET` (min 16 chars) — scheduler dispatch HMAC
- `BACKGROUND_WORKER_SECRET` (min 16 chars) — background worker HMAC
- `FIREBASE_SERVICE_ACCOUNT_JSON` (optional but recommended on non-Google hosts) — explicit Admin SDK credentials; ADC is the fallback

Model/provider keys (`GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`,
`OPENROUTER_API_KEY`, `E2B_API_KEY`, `DAYTONA_API_KEY`, `BROWSERLESS_TOKEN`,
`BROWSERBASE_API_KEY`, `FIRECRAWL_API_KEY`, `GITHUB_TOKEN`, …) are optional
per feature; endpoints degrade gracefully and report `configured_not_verified`
rather than leaking availability.

## Security architecture summary

Every `/api/*` route is a Netlify function that:

1. Verifies a bearer token (Firebase ID token or server-signed guest token) — no client-supplied identity is ever trusted.
2. Applies a per-user (or per-IP for public probes) rate limit backed by shared Redis; **fails closed** in production when the limiter is unavailable.
3. Parses request bodies with byte-counted limits (`server/limitedJsonBody.ts`) — chunked-encoding bypasses are not possible.
4. Enforces ownership: resource ids are always resolved through the verified uid (`userId:resourceId` keys, per-user durable-store collections).
5. Returns generic error messages; details go to server logs only, with secret redaction (`redactSensitiveExecutionText`).
6. Stamps `X-Request-ID` correlation ids and never logs tokens, keys, or personal data.

Outbound fetches of user-supplied URLs (RTIE research, browser, MCP, outbound
webhooks) run through `validateBrowserNavigationUrlWithDns` — protocol
allowlist, embedded-credential rejection, private/loopback/metadata IP
blocking (including hex/octal/decimal-obfuscated literals and IPv4-mapped
IPv6), DNS-resolution checks that **fail closed in production**, and
post-redirect re-validation.

Code execution never happens on the application server. Sandboxes run in
external isolated providers (E2B / Daytona / HTTP runtime worker) with
workspace path confinement, command screening, secret-free environment
sanitization, timeouts, and per-user ownership checks on every operation.

Firestore rules are default-deny with per-user path scoping; the only public
surface is a constant connectivity-probe document (`/test/connection`, read
only). Client-writable `userId` fields are forced to equal the auth token uid
on every write.

See `THREAT_MODEL.md`, `SECURITY_ARCHITECTURE.md`, `SECURITY_TEST_REPORT.md`,
`INCIDENT_RESPONSE.md`, and `BACKUP_POLICY.md` for details.

## Known accepted risks (documented, monitored)

- `GET /api/connectors` remains unauthenticated (frontend contract); it returns catalog data only and is IP-throttled.
- Browserless provider API token is sent as a URL query parameter (provider limitation); it is never logged. Prefer header auth if the provider adds support.
- Guest sessions mint fresh uids per issuance; per-guest limits are supplemented by the IP rate limit on `/api/auth/session` (30/min/IP).
- Firebase web session persistence (`browserLocalPersistence`) is standard SDK behavior; tokens are stealable only by an XSS that would already compromise the session.

## Verification

Run locally:

```bash
npm install
npx tsc --noEmit      # type safety
npx vitest run        # unit + security regression suites (tests/securityHardening.test.ts)
npm run build         # production build + vendor bundles + service worker
```

CI must pass all four before merge. Security-critical failures block release.
