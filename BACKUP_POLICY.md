# Backup & Disaster Recovery Policy — Deku AI

## Data stores and responsibility

| Store | Data | Backup mechanism | RPO target | RTO target |
| --- | --- | --- | --- | --- |
| Firebase Firestore | Conversations, messages, tasks, checkpoints, settings, audit logs | Firebase PITR (point-in-time recovery) or scheduled exports to Cloud Storage | ≤ 1 h (PITR) / ≤ 24 h (exports) | ≤ 4 h |
| Cloud SQL (PostgreSQL, optional) | Relational mirror: users, conversations, messages, projects | Managed automated backups + PITR | ≤ 15 min | ≤ 2 h |
| Upstash Redis | Rate-limit counters, idempotency keys, durable KV caches | Not backed up (reconstructible; TTL data) | n/a | n/a |
| Netlify env/config | Secrets, redirects, function config | Export `netlify.toml` (versioned in Git) + documented env inventory (`SECURITY.md`) | ≤ 24 h | ≤ 1 h |

## Rules

1. **Never restore over newer valid data.** Restores go to a temporary
   namespace/collection prefix first; only after integrity verification is
   data merged forward. Firestore document `createdAt`/`updatedAt` and SQL
   row versions are compared before any merge.
2. **Backups are encrypted** at rest (Cloud Storage default SSE or CMEK) and
   access-restricted to administrators (principle of least privilege).
3. **Destructive migrations require** (a) a verified backup taken immediately
   before, (b) an explicit approval in the PR, and (c) a documented reverse
   path. Migrations must be reversible where practical.
4. **Restoration drill**: quarterly, restore an export into an isolated
   project and run read-integrity spot checks (conversation/message counts vs
   source, checksum verification for checkpoints via `calculateChecksum`).
5. **Accidental-deletion protection**: user-facing deletes are soft where the
   store supports it (SQL `deleted` flag); Firestore deletes are final, which
   is why backup cadence matters. Server-side bulk deletes do not exist.

## Recovery procedures (summary)

### Firestore restore
1. Identify target timestamp (PITR) or export bucket.
2. Restore into `<project>-restore-<date>` project.
3. Verify: sample reads, rules still default-deny, counts match source.
4. Merge forward only for uids/paths affected by the incident.

### Cloud SQL restore
1. PITR to a new instance; do not overwrite production.
2. Compare `updated_at` high-water marks; replay nothing older than the
   latest valid write.
3. Swap connection string after verification.

### Full platform rebuild
1. `netlify.toml`, `firestore.rules`, function code are in Git — deploy from
   the last verified commit (CI must be green on that commit).
2. Re-enter environment variables from the password manager / secret manager
   inventory (rotate any secret whose exposure window is unknown).
3. Run the verification battery from `SECURITY.md`.

## What is deliberately NOT backed up

- Rate-limit/idempotency state (TTL-scoped, self-healing).
- In-memory checkpoint cache on serverless instances (Firestore is the
  durable store; the in-memory layer is best-effort by design).
- Sandbox workspace contents beyond provider TTL (users must persist
  artifacts they need; sandbox storage is ephemeral by contract).
