# KConnect Performance, Load & Index Verification Report (S5.5)

This report documents the baseline performance harnesses, Core Web Vitals & widget size budgets, and MongoDB `explain('queryPlanner')` index review fulfilling `NFR-PERF-001` through `NFR-PERF-005` (`docs/13-testing.md §7`).

## 1. Load & Soak Scenarios (k6)

| Scenario | Script | Target Profile | Enforced Thresholds |
| --- | --- | --- | --- |
| Baseline Capacity (`T5.5.1`) | `ops/perf/k6-baseline.js` | 50 concurrent agents (`agents_inbox`), 500 concurrent widget visitors (`widget_visitors`), 20 msg/s steady arrival (`message_throughput`) | `http_req_failed < 0.5%`, inbox `p(95) < 300ms`, widget session `p(95) < 400ms`, message round-trip `p(95) < 500ms`, health `p(95) < 100ms` |
| 1-Hour Soak (`T5.5.2`) | `ops/perf/k6-soak-1h.js` | 30 sustained VUs for 60m + `/api/v1/metrics` telemetry probe every 30s (`kconnect_process_heap_used_bytes`, `kconnect_process_resident_memory_bytes`, `kconnect_eventloop_lag_p95_ms`, `kconnect_socket_connections_active`) | `http_req_failed < 0.5%`, `p(95) < 500ms`, `p(99) < 1000ms`, event-loop p95 lag `< 100ms`, zero upward heap slope |

## 2. Frontend & Widget Budgets (Enforced in CI)

| Artifact / Target | Budget (`NFR-PERF-003/004`) | CI Enforcement | Current Baseline |
| --- | --- | --- | --- |
| Widget loader (`loader.js`) | `< 10 KB` gzipped | `npm run build -w apps/widget` (`scripts/build.mjs` hard fail) | `~0.50 KB` gzipped |
| Widget bundle (`widget.<hash>.js`) | `< 50 KB` gzipped | `npm run build -w apps/widget` (`scripts/build.mjs` hard fail) | `~16.6 KB` gzipped |
| Dashboard Lighthouse CI | LCP `< 2500ms`, TBT/INP proxy `< 200ms`, CLS `< 0.1`, Performance `>= 0.85`, Accessibility `>= 0.95` | `.github/workflows/lighthouse.yml` (`ops/perf/lighthouserc.json`) | Configured & enforced on dashboard PRs |

## 3. MongoDB Hot Query Index Review (`T5.5.3`)

Automated via `apps/api/src/infrastructure/database/performance-indexes.spec.ts` against an in-memory MongoDB replica set after executing all `apps/api/migrations/*` files:

| Collection | Query Shape | Sort | Verified Plan Stage |
| --- | --- | --- | --- |
| `tickets` | `{ team_id, status, deleted_at: null }` | `{ last_message_at: -1 }` | `IXSCAN` (zero `COLLSCAN`) |
| `tickets` | `{ assignee_id, status, deleted_at: null }` | `{ last_message_at: -1 }` | `IXSCAN` (zero `COLLSCAN`) |
| `tickets` | `{ code }` | — | `EXPRESS_IXSCAN` / `IXSCAN` |
| `ticket_messages` | `{ ticket_id }` | `{ created_at: 1 }` | `IXSCAN` (zero `COLLSCAN`) |
| `contacts` | `{ email }` / `{ external_id, deleted_at: null }` | — | `EXPRESS_IXSCAN` / `IXSCAN` |
| `articles` | `{ slug }` | — | `EXPRESS_IXSCAN` / `IXSCAN` |
| `articles` | `{ status: 'published', category_id }` | `{ updated_at: -1 }` | `IXSCAN` (zero `COLLSCAN`) |
| `api_tokens` | `{ token_hash }` | — | `EXPRESS_IXSCAN` / `IXSCAN` |
| `domain_event_outbox` | `{ status: 'pending', next_attempt_at: { $lte: now } }` | — | `IXSCAN` (zero `COLLSCAN`) |
| `users` | `{ email, deleted_at: null }` | — | `IXSCAN` (`idx_users_email_deleted_at`) |
| `channels` | `{ public_token, deleted_at: null }` | — | `IXSCAN` (`idx_channels_public_token_deleted_at`) |
| `automation_rules` | `{ trigger, is_active: true, deleted_at: null }` | `{ position: 1 }` | `IXSCAN` (`idx_automation_rules_lookup`) |

### Findings Remediated in Migration `202612150013-performance-lookup-indexes`

During `explain('queryPlanner')` verification, partial unique indexes with `partialFilterExpression: { deleted_at: null }` were observed not to satisfy `{ deleted_at: null }` queries (since equality to `null` also matches missing fields in MongoDB's query planner), resulting in `COLLSCAN` on `contacts.external_id`, `users.email`, `channels.public_token`, and `automation_rules`. Added non-partial compound lookup indexes via expand-only migration `apps/api/migrations/202612150013-performance-lookup-indexes.migration.ts` while retaining the partial unique constraints.
