# 14 — Deployment & Operations

Target topology: **one application server** (VPS or bare metal) running the API process, the Next.js dashboard and static widget assets behind a reverse proxy, plus **managed MongoDB and Redis** owned by the team. No Docker is required; processes run under a process manager. The design keeps a clear path to multiple instances ([03 §8](03-architecture.md)).

## 1. Topology

```mermaid
flowchart LR
    U[Visitors / Agents] -->|HTTPS + WSS| N[nginx / Caddy<br/>TLS, gzip, headers]
    N -->|/api, /socket.io| API[NestJS API :4000<br/>1 instance]
    N -->|/| DASH[Next.js dashboard :3000]
    N -->|/widget/*| WS[Static widget files]
    API --> MDB[(MongoDB cloud<br/>replica set)]
    API -.optional.-> RDS[(Redis cloud)]
    API --> DISK[(/var/lib/kconnect/uploads)]
    API --> SMTP[Cloudflare Email Service]
```

Suggested domains: `app.example.com` (dashboard), `api.example.com` (API + Socket.IO), `chat.example.com` (widget assets) — or a single domain with path routing. Choose one and keep CORS/cookies consistent.

## 2. Environments

| Environment | Purpose | Data | Deploy trigger |
|-------------|---------|------|----------------|
| `local` | Development | `kconnect_dev` (cloud) | manual |
| `staging` | Pre-release verification, E2E | `kconnect_staging` | merge to `main` |
| `production` | Live | `kconnect_prod` | tagged release (`vX.Y.Z`) after manual approval |

Each environment has its own database, Redis prefix, secrets, mail sender and `allowed_origins`. Staging data must never contain real customer data.

## 3. Server setup (one-time)

1. Create a non-root user `kconnect`; disable password SSH login; firewall allows 22 (restricted), 80, 443 only.
2. Install Node LTS (same major as `.nvmrc`), nginx (or Caddy), certbot (if nginx), PM2 (or systemd units).
3. Create directories:
   - `/opt/kconnect/releases/<version>` (app builds), `/opt/kconnect/current` (symlink)
   - `/etc/kconnect/api.env`, `/etc/kconnect/dashboard.env` (mode `600`, owner `kconnect`)
   - `/var/lib/kconnect/uploads` (owner `kconnect`, mode `750`, **not** served directly by nginx)
   - `/var/log/kconnect`
4. Allow the server's public IP in the MongoDB and Redis network allow-lists; verify TLS connections.
5. Configure log rotation and time synchronization (chrony/systemd-timesyncd).

## 4. Build and release procedure

CI builds an artifact (no source compile on the server):

```bash
npm ci
npm run build                      # builds shared, api, dashboard, widget
npm prune --omit=dev -w apps/api   # production dependencies only
tar czf kconnect-<version>.tgz \
    apps/api/dist apps/api/package.json apps/api/migrations \
    apps/dashboard/.next apps/dashboard/package.json apps/dashboard/next.config.* \
    apps/widget/dist apps/widget/package.json \
    packages/shared/dist packages/shared/package.json \
    package.json package-lock.json
# packages/shared is a runtime dependency of api and dashboard (npm workspace link)
```

Release on the server (scripted, repeatable):

1. Upload and extract to `/opt/kconnect/releases/<version>`; run `npm ci --omit=dev`.
2. Run migrations: `node apps/api/dist/migrate.js up` (idempotent, backward-compatible with the running version — see §6).
3. Switch symlink `current → releases/<version>`.
4. Reload processes (`pm2 reload`), wait for `/ready` = 200, run a smoke test (login, create test ticket in staging, widget session).
5. Keep the previous 3 releases for rollback.

**Rollback**: repoint `current` to the previous release and `pm2 reload`; migrations are written to be backward compatible so rollback does not require a down-migration (see §6).

### Process manager (PM2 example)

```js
// ecosystem.config.cjs
module.exports = {
  apps: [
    { name: 'kconnect-api', cwd: '/opt/kconnect/current/apps/api',
      script: 'dist/main.js', instances: 1, exec_mode: 'fork',
      env_file: '/etc/kconnect/api.env', max_memory_restart: '800M',
      kill_timeout: 15000, out_file: '/var/log/kconnect/api.out.log' },
    { name: 'kconnect-dashboard', cwd: '/opt/kconnect/current/apps/dashboard',
      script: 'node_modules/next/dist/bin/next', args: 'start -p 3000',
      env_file: '/etc/kconnect/dashboard.env' }
  ]
};
```

`instances: 1` and `exec_mode: 'fork'` are intentional: **do not run multiple API instances** until Redis adapter + sticky sessions + job locks + event outbox are in place ([03 §8](03-architecture.md)). `pm2 reload` on a single fork instance causes a brief reconnect; clients reconnect automatically (NFR-REL-003). The API handles `SIGTERM` gracefully (stop accepting, drain sockets, finish jobs, close DB).

## 5. Reverse proxy (nginx outline)

```nginx
server {
  listen 443 ssl http2;
  server_name api.example.com;
  # ssl_certificate … (certbot)
  client_max_body_size 12m;                 # > MAX_UPLOAD_BYTES

  add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
  add_header X-Content-Type-Options nosniff always;

  location /socket.io/ {
    proxy_pass http://127.0.0.1:4000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 75s;
  }
  location / {
    proxy_pass http://127.0.0.1:4000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

The API sets `trust proxy` so rate limiting and logs use the real client IP. Static widget bundles (`chat.example.com/widget/v1/…`) are served by nginx with long-lived caching for hashed files. Do **not** expose `UPLOAD_DIR` through nginx.

## 6. Database operations

- **Migrations** (`migrate-mongo`): run once per release before switching traffic; all changes follow *expand → migrate → contract*: (1) add new fields/indexes while old code still works, (2) deploy code that writes both/reads new, (3) backfill, (4) remove old fields in a later release. This keeps rollbacks safe.
- **Indexes**: created through migrations (`autoIndex=false` in production); large builds happen off-peak, monitored.
- **Backups**: rely on the provider's continuous/daily snapshots (retention ≥ 7 days, ideally 35); additionally a weekly logical export (`ops/backup/backup-mongodb.sh`) stored encrypted off-site and nightly upload backups (`ops/backup/backup-uploads.sh`). **Restore drill** (`ops/backup/restore-drill.sh`) runs at least quarterly into a scratch database, verifying ticket counts, sample messages, and RTO (< 15 min) / RPO (≤ 24 h).
- **Redis**: treat as ephemeral if used for cache/queues only; if BullMQ is used, enable persistence (AOF) and `noeviction`.
- **Capacity**: watch collection sizes (`ticket_messages` grows fastest), index sizes and slow queries (profiler threshold 100 ms) at the provider dashboard.

## 7. Uploads storage operations

- Directory `/var/lib/kconnect/uploads` on a dedicated disk/volume if possible; alert at 80 % usage.
- Nightly `rsync`/restic backup to off-site storage (encrypted), retention aligned with ticket retention.
- Housekeeping job removes orphaned files (no `attachments` record) and unattached uploads > 24 h.
- Switching to S3/MinIO later only requires the `StorageService` implementation + a one-off copy script and `storage_driver` update.

## 8. Monitoring, logging, alerting

| Area | Tooling | Alert on |
|------|---------|----------|
| Uptime | External HTTP checks on `/ready` (API) and the dashboard login page | Down > 1 min |
| Logs | JSON (pino) to files, shipped to a log service (Loki/ELK/Papertrail); retention 30 days | Error rate spike, repeated `auth.login_failed` |
| Errors | Sentry (api, dashboard, widget with release tags + source maps) | New issue, regression |
| Metrics | Process metrics (CPU, RAM, event loop lag), HTTP latency/error rate, socket connections, job durations, queue length | p95 > 1 s, event loop lag > 200 ms, RAM > 80 %, socket drop to 0 |
| Business | Unassigned tickets older than 5 min, SLA breaches, failed email deliveries | Thresholds configured per team |
| Infra | Disk usage (uploads), cert expiry, MongoDB/Redis provider alerts (connections, storage, replication lag) | 80 % thresholds, cert < 14 days |

Every request logs `request_id`, route, status, duration, `user_id` (when authenticated). The `request_id` is returned to clients in `meta.request_id` and on error responses so support can find the log line.

## 9. Operational runbooks (short form)

| Situation | Steps |
|-----------|-------|
| API unresponsive | `pm2 status` / logs → check MongoDB connectivity (`/ready`) → restart `pm2 restart kconnect-api` → if DB issue, check provider status/allow-list/IP change |
| Widget not loading on a customer site | Check `allowed_origins` for that exact origin, CSP on the host page, CDN/static file 200s, browser console |
| Messages delayed | Check socket connections count, event loop lag, DB latency; verify nginx upgrade headers |
| Tickets stuck unassigned | Check team strategy, agents' presence/capacity, `queue-drainer` log, `job_locks` stale lock (clear if `locked_until` is in the past) |
| SLA not updating | Check `sla-evaluator` job logs and `ENABLE_SCHEDULED_JOBS`; verify server clock sync |
| Disk full | Identify uploads vs logs; purge old logs; extend volume; verify housekeeping job |
| Suspected compromise | Follow [11 §13](11-security.md): revoke sessions, rotate secrets, review `audit_logs` |
| Bad release | Rollback symlink + reload; open an incident note; fix forward in a new release |

## 9b. SaaS operations (M5)

Use the [SaaS operations runbook and launch checklist](../ops/saas-runbook.md) for recovery, alerts and sign-off.

- Public webhook `POST /api/v1/webhooks/sepay` must be reachable over HTTPS from SePay; nginx allows it without auth, with body-size and rate limits, and (if SePay publishes them) an IP allow-list. Staging uses SePay test mode and a different API key.
- Env/secrets: `SEPAY_*`, `PAYMENT_CODE_PREFIX`, `PLATFORM_ADMIN_IP_ALLOWLIST`, `DEFAULT_WORKSPACE_SLUG`, `FEATURE_MULTI_TENANT` ([12 §4](12-development.md)).
- Jobs (single-runner, idempotent): period rollover, renewal invoicing, dunning, auto-downgrade, invoice expiry, SePay poller, payment reconcile, usage reconciler, entitlement override expiry, workspace purge.
- Alerts: webhook 401 spike, unmatched transaction > 1 h, paid invoice without applied subscription, poller recovered a missed transaction, quota job lag, purge failures. Backups must cover billing data (`invoices`, `payments`, `payment_transactions`) with the same restore drill.

## 10. Capacity and scaling checkpoints

Baseline sizing for 50 agents / 500 concurrent visitors / 20 msg/s peak: 2 vCPU, 4 GB RAM app server; MongoDB shared tier upgraded as data grows. Revisit when any of the following holds: CPU > 70 % sustained, event-loop lag > 100 ms, > 1 000 concurrent sockets, need for zero-downtime deploys, or availability target above 99.5 %. Then execute the scale-out path in [03 §8](03-architecture.md).

### 10.1 Zero-data-loss horizontal scale-out & rollback runbook (S4.9)

Execute in order when scaling from 1 API instance to N instances:

1. **Redis & sticky sessions (T4.9.1):**
   - Provision Redis with AOF persistence and `maxmemory-policy noeviction`.
   - Set environment-isolated `REDIS_URL` and `REDIS_KEY_PREFIX` (e.g., `kconnect:prod:`) and install `@socket.io/redis-adapter` + `ioredis`; `apps/api/src/main.ts` automatically attaches `RedisIoAdapter`.
   - Enable sticky sessions on nginx upstream (`ip_hash;` or `hash $cookie_kconnect_sid consistent;`) for `/socket.io/`.
2. **Job scheduler & durable outbox (T4.9.2):**
   - Run migration `202612150012-outbox-indexes.migration.ts` so `domain_event_outbox` enforces unique `event_id` idempotency.
   - Switch `JOB_SCHEDULER_DRIVER=bullmq` once Redis `noeviction` is verified; `OutboxRelayJob` acquires `job_locks` so multi-instance polls never double-relay.
3. **S3 / MinIO shared uploads migration (T4.9.3):**
   - Dry-run first: `node apps/api/scripts/migrate-uploads-to-s3.mjs --dry-run`.
   - Copy existing local files to S3 while keeping local files untouched: `node apps/api/scripts/migrate-uploads-to-s3.mjs --apply`.
   - Switch `STORAGE_DRIVER=s3` + `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` and bring up Instance 2..N.
4. **Rollback plan (zero data loss):**
   - Keep local `UPLOAD_DIR` intact for at least 7 days after S3 cutover; to roll back to single-instance, scale down to 1 API instance, set `STORAGE_DRIVER=local_disk` and `JOB_SCHEDULER_DRIVER=in_process`, unset `REDIS_URL`, and sync any newly uploaded S3 objects back to `UPLOAD_DIR`.
   - All migrations are additive (`expand → migrate → contract`) so rolling back the API binary requires zero destructive schema reverts.

### 10.2 Multi-tenant migration, rollout & rollback rehearsal (S6.3 / T6.3.4)

Execute in order when enabling pooled multi-tenancy (`docs/17-saas-multitenancy.md §8`):

1. **Pre-flight backup:** Take a fresh encrypted MongoDB backup (`ops/backup/backup-mongodb.sh`) and verify checksums.
2. **Deploy code with `FEATURE_MULTI_TENANT=false`:** Keep legacy single-tenant JWTs accepted while `workspaces`, `workspace_members`, and `workspace_invitations` collections come online.
3. **Run expand migrations (`202612150014` & `202612150015`):**
   - `ensureDefaultWorkspaceAndMemberships` creates the default workspace (`DEFAULT_WORKSPACE_SLUG`) and maps existing users to `workspace_members` (first active admin becomes `owner`), copying `counters.ticket_code` to `ws:<defaultWorkspaceId>:ticket_code`.
   - `backfillWorkspaceIdsBatched` populates `workspace_id` across all 29 tenant-owned collections in resumable batches with checkpoints in `migration_checkpoints`.
   - `createWorkspacePrefixedIndexes` adds `workspace_id`-prefixed compound indexes without dropping legacy single-tenant indexes.
4. **Verify before cutover:** Run `verifyZeroMissingWorkspaceId(db)` (must report `totalMissing === 0`) and confirm `explain('queryPlanner')` uses `IXSCAN` (verified in `apps/api/src/infrastructure/database/tenant-migration.util.spec.ts`).
5. **Enable enforcement:** Set `FEATURE_MULTI_TENANT=true` and reload PM2 (`pm2 reload ecosystem.config.cjs --update-env`).
6. **Instant rollback plan:** If any anomaly is observed, set `FEATURE_MULTI_TENANT=false` and reload PM2. Because legacy single-tenant indexes and documents remain intact (expand-only), single-tenant traffic resumes immediately with zero data loss.

## 11. Release checklist

- [ ] CI green on the release commit (lint, types, tests, build, size budget)
- [ ] Migrations reviewed (backward compatible), tested on a staging copy
- [ ] `.env` diff reviewed; new variables added to staging and production
- [ ] Security checklist ([11 §12](11-security.md)) done for changed areas
- [ ] Changelog and docs updated
- [ ] Backup verified within the last 24 h
- [ ] Deployed to staging, smoke + E2E pass
- [ ] Production deploy in a low-traffic window, post-deploy smoke test, monitoring watched for 30 min
