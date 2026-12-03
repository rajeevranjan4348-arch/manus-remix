# Backend Security Audit — Initial Findings

**Scope:** Initial source review of the default branch and targeted authentication, Firestore, Netlify, rate-limit, agent, sandbox, and reliability files. This is not yet a complete repository-wide audit or a production penetration test.

## Verified observations

| Severity | Area | Evidence | Status |
|---|---|---|---|
| High | Firebase token revocation | `src/middleware/auth.ts` previously called `adminAuth.verifyIdToken(token)` without enabling revocation checks in both verification paths. | Fixed in this branch by passing `true` to both calls. Runtime verification still required. |
| Medium | Authentication diagnostics | The same middleware logged the raw verification exception. | Reduced to a generic event message; no token or exception payload is emitted. |
| Medium | HTTP security headers | `netlify.toml` currently allows broad `http:`/ `https:` sources, `unsafe-inline`, `unsafe-eval`, and `frame-ancestors *` in CSP. | Open finding. Requires an inventory of actual origins and inline-script dependencies before tightening to avoid breaking production. |
| Medium | Rate-limit identity | `server/distributedRateLimiter.ts` fails closed in production when Upstash is unavailable or unconfigured, which is a good default. Call sites still need endpoint-by-endpoint review for key composition and quota coverage. | Partially verified; broader call-site audit pending. |
| Informational | Firestore rules | `firestore.rules` begins with a deny-all catch-all and includes owner checks and field validation for several collections. | Positive control observed; all match blocks and emulator tests still need full review. |
| Informational | Health endpoint | `netlify/functions/health.ts` describes itself as a liveness probe and does not claim database/provider health. | Appropriate separation; dependency readiness remains to be implemented/verified. |

## Changes in this branch

- Firebase ID token verification now checks revocation in both `verifyBearerToken` and `requireAuth`.
- Authentication failures no longer print the raw exception object.
- Added a GitHub Actions security workflow for Gitleaks history scanning and CodeQL security-extended analysis on pull requests, main/security branch pushes, and a weekly schedule.

## Required follow-up before production sign-off

1. Run the repository's actual Bun-based test, type-check, and Netlify build commands in CI.
2. Run Firebase Emulator tests for every Firestore match block, including cross-user reads, writes, list queries, and Admin SDK bypass boundaries.
3. Review every Netlify Function and every call site of `verifyBearerToken`, `checkSharedRateLimit`, and privileged tool execution.
4. Inventory trusted origins and remove broad CSP allowances incrementally with report-only telemetry before enforcement.
5. Verify guest-session expiry, signature validation, replay characteristics, and revocation expectations.
6. Verify E2B provider isolation, network policy, workspace ownership, cleanup, and secret separation with provider-level tests.
7. Verify durable queue semantics, idempotency, dead-letter handling, backup restore, alert delivery, and SSE reconnect behavior.
8. Run dependency and license analysis against the repository's Bun lockfile using a scanner that explicitly supports its lockfile format.
9. Run the full test/build pipeline and inspect the resulting deployment preview before merging.

## Verification status

No claim of complete security, exploit-free operation, or production readiness is made. The change set requires CI execution and review. Do not merge if security scans, tests, or build checks fail.
