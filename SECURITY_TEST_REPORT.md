# Security Test Report — Hardening Pass (December 2025)

Branch: `security/hardening-backend`
Baseline: `main @ 42ffe0d`
Verification commands executed in a clean install:
`npx tsc --noEmit`, `npx vitest run`, `npm run build`.

## Executive scorecard

| Area | Status | Notes |
| --- | --- | --- |
| Authentication | PASS | All protected endpoints verify bearer tokens; guest sessions HMAC-signed, constant-time verified |
| Authorization / isolation | PASS (1 fixed) | Shared-identity token-vault fallback removed; ownership checks verified across engines |
| API security | PASS (8 fixed) | Rate limits now on every route; byte-counted body caps; generic error messages |
| Rate limiting / DDoS | PASS | Fail-closed distributed limiter; public probes IP-throttled; stricter quota on billable image generation |
| SSRF | PASS (2 fixed) | RTIE fetch path DNS-validated + post-redirect re-validated; obfuscated IPs and IPv4-mapped IPv6 blocked; DNS fail-closed in production |
| Secrets | PASS (1 fixed) | Plaintext MCP credential persistence removed; no secrets in client bundles or logs (verified by grep + tests) |
| Sandbox | PASS (1 improved) | E2B template allowlist; env denylist + path confinement verified; no host-side shell-out |
| Webhooks | PASS (1 improved) | Generic HMAC now supports timestamp-bound signatures (±5 min replay window) |
| Data-layer isolation | PASS | Firestore rules default-deny; tautological rule replaced with explicit literal; client userId writes forced to token uid |
| Frontend reliability | PASS (3 fixed) | Fallback stream cancellation; SSE stall detection; sign-out cache purge |
| Build | PASS (1 fixed) | Production build previously failed on npm installs (d3 entry resolution) — now green |
| Test coverage | PASS | 37 new security regression tests; full suite has zero regressions vs baseline |

Findings are assessed honestly; this is not a 100% security claim. Remaining
gaps are listed at the bottom.

## Findings fixed (with verification status)

| # | Severity | Finding | Fix | Verification |
| --- | --- | --- | --- | --- |
| 1 | CRITICAL | `/api/image-generation` POST ran paid Gemini image generation with no auth and no rate limit | `verifyBearerToken` + `image-gen:{uid}` 10/min quota; GET status IP-throttled; all 6 frontend call sites now attach the shared bearer header | `tests/securityHardening.test.ts` (4 assertions); `npx vitest run tests/securityHardening.test.ts` — 37/37 pass |
| 2 | HIGH | RTIE fetched user-supplied URLs with static-only SSRF checks: no DNS check, no post-redirect validation, obfuscated IP literals passed | `fetchAndExtractWebPage` now runs `validateBrowserNavigationUrlWithDns` pre-fetch and re-validates the final redirect target; `validateSafeExternalUrl` blocks hex/decimal/octal literals and IPv4-mapped IPv6 | Unit tests: `http://2130706433/`, `http://0x7f000001/`, `http://0177.0.0.1/`, `[::ffff:127.0.0.1]` all blocked; `rtieEngine.test.ts` contract intact |
| 3 | HIGH | Connectors token vault fell back to a shared legacy identity: any authenticated user could use or revoke credentials stored under it | Strict per-uid lookup in `getUserToken`/`isUserTokenExpiringSoon`; `revokeUserToken` owner-only | Source-contract tests assert no shared-identity fallback in those functions |
| 4 | MEDIUM | 8 endpoints lacked rate limits (study, checkpoints, permissions, connectors, attachments, workspace-integrations, agent-status, cloud SQL) | Per-uid quotas added everywhere; anonymous surfaces keyed per IP | Source-contract tests for all 8 |
| 5 | MEDIUM | `checkpoints.ts` 1 MB limit bypassable via chunked encoding; unbounded in-memory store | `parseJsonBodyLimited` (counts received bytes); store capped at 2000 entries with oldest-entry eviction | Tests + manual code review |
| 6 | MEDIUM | `cloudSqlRoutes.ts` buffered unbounded bodies; raw DB error strings returned to clients | 512 KB body cap; generic 500 message; per-uid rate limit | Source-contract tests |
| 7 | MEDIUM | Generic inbound webhook HMAC had no replay window | Optional `x-webhook-timestamp` (±5 min, signed `<ts>.<body>`); legacy body-only signatures still accepted for compatibility | `nextGenAgentFeatures.test.ts` webhook suite passes |
| 8 | MEDIUM | MCP bridge persisted plaintext credentials when `TOKEN_ENCRYPTION_SECRET` missing outside production | Refuses to store credentials in any environment without the secret | `nextGenAgentFeatures.test.ts` updated to exercise the encrypted path; passes |
| 9 | MEDIUM | DNS-rebinding check failed open on DNS errors | `validateBrowserNavigationUrlWithDns` fails closed in production (`CONTEXT=production` / `NODE_ENV=production`); dev/test stays permissive | Source-contract test |
| 10 | MEDIUM | Cross-user device leaks: SW cached `/api/tasks/*` snapshots across accounts; sign-out kept them | `PURGE_USER_CACHES` SW message deletes all non-static caches; `signOutUser` sends it | Source-contract tests |
| 11 | MEDIUM | Fallback agent stream never cancelled when request superseded (tokens wasted server-side for dead requests) | `reader.cancel()` on staleness; AbortError-safe | Source-contract test |
| 12 | MEDIUM | Live sync SSE loop blocked forever on silent TCP hang | 60 s stall timer arms per read; abort triggers existing backoff reconnect | Source-contract test |
| 13 | LOW | Internal error strings leaked to clients (agent 500, study, attachments, connectors, workspace-integrations, cloud SQL) | Generic messages + server-side logging everywhere | Source-contract tests |
| 14 | LOW | E2B `templateID` accepted arbitrary client-supplied template ids | Allowlist = approved catalog + server-configured default | Source-contract test |
| 15 | LOW | `firestore.rules` `/test/connection` used a tautology (`request.time != null`) | Explicit `allow get: if true` literal with rationale comment | Source-contract test |
| 16 | LOW | `firebase-admin.ts` could be pulled into a client bundle silently; ADC-only init | Runtime browser guard throws; optional `FIREBASE_SERVICE_ACCOUNT_JSON` explicit credentials | Source-contract test |
| 17 | LOW | Production build failed on npm installs (`d3/src/index.js` missing from npm layout) | `build-vendor.mjs` resolves d3 via its published `module` entry with fallbacks | `npm run build` green end-to-end (vite + vendor + SW) |

## Executed checks and actual results

| Check | Command | Result |
| --- | --- | --- |
| Type safety | `npx tsc --noEmit` | 0 errors |
| Unit + regression suites | `npx vitest run` | 888 passed / 34 failed — failure set identical to pristine `main` baseline (verified via worktree diff); all 23 failing files fail identically on `main` (missing `GEMINI_API_KEY`-style env fixtures and pre-existing UI source-contract drift), plus one network-flaky geocoding test that passes in isolation on both trees |
| New security suite | `npx vitest run tests/securityHardening.test.ts` | 37/37 passed |
| Production build | `npm run build` | vite build ✓ (16 s), vendor bundles ✓, service worker ✓ (89 precache entries) |
| Secret scan | grep for `AIza…/sk-…/ghp_…/AKIA…` patterns | Only the public Firebase web config key (public by design) and test fixtures — no real server secrets committed |
| Dependency audit | `npm install` (audit deferred to CI: Dependabot + `npm audit` configured) | No install-time blockers |

## Remaining known issues (documented, not hidden)

1. Redis durable-store keys for sandbox/browser-session records are not
   uid-prefixed; isolation relies on engine-level ownership checks (verified
   working today). Roadmap: uid-prefix keys structurally.
2. `GET /api/connectors` remains unauthenticated (frontend contract); catalog
   data only, IP-throttled. Requires coordinated frontend change to tighten.
3. Browserless token travels as a URL query parameter (provider limitation);
   never logged. Move to header auth if/when the provider supports it.
4. Guest token rotation allows bounded amplification (~30 identities/min/IP
   via issuance limit); mitigation documented in SECURITY.md.
5. E2B sandboxes rely on plan-level CPU/memory quotas; per-sandbox limits are
   enforced for Daytona only (provider API limitation).
6. Full-suite test debt on `main`: 23 files fail without provider-env fixtures
   and due to UI source-contract drift — pre-existing, unchanged by this pass.
7. No automated end-to-end browser tests in CI yet; unit + source-contract
   coverage only.

## Deployment requirements

See `SECURITY.md` (required env vars) and `BACKUP_POLICY.md` (backup/restore).
Deploy only after CI passes `tsc --noEmit`, `vitest run`, and
`npm run build` on the release commit.
