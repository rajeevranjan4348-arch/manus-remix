# Incident Response — Deku AI

## Severity classification

| Level | Definition | Response time |
| --- | --- | --- |
| SEV1 | Confirmed data exposure across users, auth bypass, secret leak | Immediate; all hands |
| SEV2 | Single-user data exposure, working exploit requiring auth, provider outage with data risk | < 4 hours |
| SEV3 | Abuse of quotas, defensible degradation, failed integrity check | < 1 business day |
| SEV4 | Informational / hygiene findings | Next maintenance window |

## Playbooks

### 1. Compromised secret (API key / signing secret)

1. Revoke/rotate the credential at the provider (do this first — logs and PRs can wait).
2. Update the Netlify environment variable; redeploy functions (redeploy invalidates warm instances).
3. For HMAC signing secrets (`POLICY_GATEWAY_SECRET`, `WEBHOOK_SIGNING_SECRET`,
   `SANDBOX_WEBHOOK_SECRET`, `SCHEDULER_SECRET`, `BACKGROUND_WORKER_SECRET`,
   `TOKEN_ENCRYPTION_SECRET`): rotation invalidates existing guest tokens and
   sealed credentials. Issue new guest tokens (clients re-mint automatically)
   and re-register MCP/connector credentials after rotation.
4. Search logs for the old secret's usage footprint; document exposure window.
5. Post-incident review: how it leaked, detection gap, monitoring addition.

### 2. Compromised user account

1. Disable the Firebase user (console or Admin SDK `updateUser(uid, {disabled: true})`).
2. Revoke refresh tokens (`revokeRefreshTokens(uid)`) — forces re-auth everywhere.
3. Review the user's audit/execution collections (`users/{uid}/audit_logs`) for
   actions taken under the compromised session.
4. Rotate any connector credentials the user registered (MCP servers, OAuth tokens).

### 3. Cross-user data exposure (IDOR discovered)

1. Freeze the vulnerable function by adding a deny guard (feature flag or 503)
   — do NOT ship a partial fix silently.
2. Determine exposure scope from durable-store/Firestore access patterns.
3. Notify affected users per policy; document exactly what was readable.
4. Ship ownership fix + regression test in the same PR; the security test
   suite (`tests/securityHardening.test.ts`) must extend.

### 4. Service abuse / runaway spend

1. The rate limiter fails closed in production — if quotas are being hit, the
   limiter is working; adjust `checkSharedRateLimit` budgets deliberately.
2. For provider key abuse: rotate the key (see playbook 1), tighten the
   endpoint quota, then investigate the identity used (verified uid is always
   present in logs).
3. Consider per-endpoint concurrency limits and quota page-level messaging.

### 5. Sandbox/provider compromise suspicion

1. Destroy affected sandboxes (`destroySandbox`); provider TTLs (≤3600 s E2B) bound exposure.
2. Rotate `SANDBOX_WEBHOOK_SECRET` and provider keys; check
   `executions` audit records for the affected uids.
3. Sandbox processes never hold production secrets (env denylist verified) —
   document any deviation as SEV1.

## Recovery verification

After any SEV1/SEV2: run `npx tsc --noEmit && npx vitest run && npm run build`
in CI, verify the affected endpoint manually with a non-production account,
and record the incident in the security log before closing.

## Principles

- Never disable authentication, weaken validation, or open rules "temporarily".
- Never modify production security rules or delete user data as a recovery action.
- Recovery actions must be reversible or explicitly destructive-with-approval.
