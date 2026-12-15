# 15 — Roadmap & Backlog

Phases map to the priority column in [02-requirements.md](02-requirements.md): **MVP = P0**, **V2 = P1**, **V3 = P2**. Estimates are in ideal developer-days (ID) for planning only; refine in sprint planning. Each task lists requirement IDs and a clear "done" criterion. Work in vertical slices (API + UI + tests + docs) rather than layer by layer.

## 0. Milestone overview

| Milestone | Outcome | Rough size |
|-----------|---------|-----------|
| **M0 Foundations** | Monorepo, CI, conventions enforced, auth + users + teams skeleton | 2 weeks |
| **M1 MVP Chat & Inbox** | Visitor chats; agents reply in real time; manual assignment; notes; attachments | 5–6 weeks |
| **M2 Routing & SLA (V2a)** | Routing rules, auto-assignment, categories/tags, business hours, SLA | 4–5 weeks |
| **M3 Automation & Email (V2b)** | Rule engine, email channel, CSAT, reports, custom fields | 4–5 weeks |
| **M4 Intelligence & Omnichannel (V3)** | AI assist, KB, Zalo/Facebook, skill routing, escalation, API tokens/webhooks, live board | 6+ weeks |
| **M7 Omnichannel, CDP & Campaigns (P5)** | Facebook/Zalo channels, personal-channel add-on, CDP import + medallion, marketing campaigns | 12–16 weeks |
| **M6 AI Knowledge (P4)** | Workspace knowledge base on Context Hub, AI suggestions and auto-reply, credits, handoff | 6–8 weeks |
| **M5 SaaS (P3)** | Multi-tenant workspaces, Free + paid plans, quotas/buckets, SePay payments, platform admin console, support mode | 10–12 weeks |

Team assumption: 2 backend, 1–2 frontend, 1 QA/DevOps part-time.

## 1. M0 — Foundations

| # | Task | Req | Done when |
|---|------|-----|-----------|
| 0.1 | npm workspaces monorepo (`apps/api`, `apps/dashboard`, `apps/widget`, `packages/shared`, `packages/config`), `.nvmrc`, root scripts | NFR-MNT-005 | `npm ci && npm run build` works from a clean clone |
| 0.2 | Shared TS/ESLint/Prettier presets; lint rules for file naming, layer boundaries, snake_case schema check; Husky + commitlint | NFR-MNT-002/005 | Violations fail CI (verified with fixtures) |
| 0.3 | CI pipeline (install cache, lint, typecheck, test+coverage gate, build, audit, secret scan) | NFR-MNT-001 | Required status check on PRs |
| 0.4 | API skeleton: config (Zod env), logging (pino), error filter, response envelope, health/ready, request id, throttler, helmet, Swagger/OpenAPI from Zod | NFR-OBS-001/002 | `/health`, `/ready`, `/api/docs` work; envelope tests green |
| 0.5 | Mongo connection, migration runner (`migrate-mongo`), base repository helpers (soft delete, pagination cursor) | — | `db:migrate` creates indexes on a fresh DB |
| 0.6 | `auth`: login, refresh rotation + reuse detection, logout, invite/reset flows, lockout, audit entries | FR-AUTH-001…006 | Integration tests incl. reuse and lockout |
| 0.7 | `users` + `teams` + RBAC guards/policies, permission matrix tests | FR-USR-001/002/003, FR-TEAM-001/002 | Allowed/denied table-driven tests |
| 0.8 | Dashboard shell: login, layout, API client with refresh, i18n (vi/en), design tokens, base UI kit | NFR-UX-001/003/004 | Login → empty inbox page; axe clean |
| 0.9 | Seed script and `docs/12-development.md` verified by a fresh developer | — | New dev runs the app in < 30 min |

## 2. M1 — MVP: Chat & Inbox

| # | Task | Req | Done when |
|---|------|-----|-----------|
| 1.1 | `channels` (web_chat): CRUD, public token, allowed origins, widget settings, embed snippet | FR-CHN-001 | Admin creates a channel in UI and copies snippet |
| 1.2 | `contacts`: visitor/contact creation, `visitor_id` recognition, context capture | FR-CON-001/002/004/006 | Returning visitor maps to the same contact |
| 1.3 | `tickets` core: entity, status machine, code counter, repository, list/filter/cursor, activities | FR-TKT-001/002/003/008/011/012 | State-machine and listing tests; indexes verified by `explain` |
| 1.4 | Messages: send (idempotent), internal notes, mentions, unread counters, read receipts | FR-TKT-004/005/014 | REST + socket parity tests |
| 1.5 | Socket gateways (`/agent`, `/widget`): auth, rooms, acks, typing, presence, reconnect gap recovery | NFR-REL-002/003, FR-USR-003 | Room isolation and reconnect tests |
| 1.6 | Widget MVP: loader, session, UI, composer, offline form, history, i18n, a11y | FR-INT-003, FR-CHN-002, NFR-UX-002 | Bundle < 50 KB; Playwright smoke on 3 engines |
| 1.7 | Attachments: upload/download, validation, storage port + local disk, housekeeping job | FR-TKT-006 | Security tests (type spoofing, traversal) pass |
| 1.8 | Manual assignment: claim (atomic), assign, transfer with note, load counter | FR-RTE-001/002 | T-RTE-02 concurrency test green |
| 1.9 | Dashboard inbox: views/counts, virtualized list, conversation, composer (canned `/`), contact sidebar, realtime bridge | FR-TKT-007/008, FR-CON-004 | E2E-01/02/05 pass |
| 1.10 | Canned responses CRUD + variables | FR-TKT-007 | Variables substituted in tests |
| 1.11 | Notifications: in-app, browser/sound, email for offline agents/customers (debounced) | FR-NTF-001/002/003 | Debounce unit tests; E2E-03 |
| 1.12 | Basic business hours + online/offline state for widget | FR-SLA-001 (basic) | Widget shows offline outside hours |
| 1.13 | Audit log (writes + admin view), settings screens for users/teams/channels | FR-ADM-001/002 | Audit entries for each config change |
| 1.14 | Hardening pass: rate limits, CSP/headers, pen-test checklist, load test baseline, backup/restore drill, staging deploy | NFR-PERF-*, NFR-REL-005 | Release checklist ([14 §11](14-deployment.md)) completed |

**MVP exit criteria**: all E2E-01…03, 05, 08, 09 pass; baseline load test meets NFR-PERF-001/002/005; security checklist ([11 §12](11-security.md)) signed off; production deployed with monitoring and backups.

## 3. M2 — V2a: Routing, Classification, SLA

| # | Task | Req |
|---|------|-----|
| 2.1 | `settings`: categories (tree), tags, custom field definitions (+ validation on write/resolve) | FR-CLS-001/002/004 |
| 2.2 | Routing rules engine (condition evaluators registry, simulate endpoint, UI builder) | FR-RTE-003 |
| 2.3 | Assignment strategies: eligibility, `least_loaded`, `round_robin`, sticky; atomic reservation/release; load reconciler | FR-RTE-004/005/006, FR-USR-004 |
| 2.4 | Queue + drainer + no-agent behaviours + agent-unavailable policy | FR-RTE-008/009, FR-TEAM-004 |
| 2.5 | Full business hours (holidays, time zones), SLA clock library | FR-SLA-001 |
| 2.6 | SLA policies, due dates, pause/resume, evaluator job, notifications | FR-SLA-002…005 |
| 2.7 | Ticket search (basic), saved views, bulk actions, merge, contact merge/block | FR-TKT-008/009/010/013, FR-CON-005 |
| 2.8 | Pre-chat form + topic→category mapping | FR-CLS-003 |
| 2.9 | Identity verification (HMAC) for the widget | FR-CON-003 |
| 2.10 | 2FA (TOTP) | FR-AUTH-007 |

Exit: T-RTE-01…05 and T-SLA-01…04 automated and green; E2E-04, 07 pass.

## 4. M3 — V2b: Automation, Email, Insight

| # | Task | Req |
|---|------|-----|
| 3.1 | Automation engine (triggers, conditions, actions, loop protection, runs log, test endpoint) + UI + templates | FR-AUT-001…004, 006 |
| 3.2 | Email channel: inbound (IMAP/provider webhook), threading, outbound SMTP with reply headers, bounce handling | FR-CHN-003 |
| 3.3 | CSAT collection (widget + email link) | FR-RPT-004 |
| 3.4 | Reports: overview, response times, SLA, agents, CSAT, CSV export | FR-RPT-001/002/003 |
| 3.5 | Notification preferences | FR-NTF-004 |
| 3.6 | Privacy tooling: contact export/erasure, retention jobs | FR-ADM-003 |

Exit: T-AUT-01/02 green; report numbers verified against a seeded dataset; E2E-06 passes.

## 5. M4 — V3: Intelligence & Omnichannel

| # | Task | Req |
|---|------|-----|
| 4.1 | `TicketClassifier` port + keyword and LLM implementations (suggest-only first), sentiment/language detection | FR-CLS-006 |
| 4.2 | Skill/language-based assignment + agent skills UI | FR-RTE-007, FR-USR-005 |
| 4.3 | Escalation policies on SLA events | FR-RTE-010 |
| 4.4 | Proactive chat triggers (widget + validation) | FR-AUT-005 |
| 4.5 | Knowledge base (admin editor, public site, search, widget suggestions) | FR-KB-001/002 |
| 4.6 | Zalo OA and Facebook Messenger adapters | FR-CHN-004 |
| 4.7 | Public API tokens (scopes) and outbound webhooks (HMAC, retries, delivery log) | FR-INT-001/002 |
| 4.8 | Live board and supervisor view | FR-RPT-005 |
| 4.9 | Scale-out readiness: Redis adapter, BullMQ, event outbox, S3 storage (execute only if triggers in [14 §10](14-deployment.md) occur) | — |

## 5b. M5 — SaaS: Workspaces, Plans, Quotas, SePay, Platform Admin

Designs: [17](17-saas-multitenancy.md), [18](18-billing-plans-quotas.md), [19](19-sepay-payments.md), [20](20-platform-admin.md). Ordering: tenancy first (everything depends on it), then entitlements, then payments, then the admin console and support mode, then hardening. Task tracker epic: **EPIC-6**.

| # | Story | Req |
|---|-------|-----|
| 6.1 | Tenancy foundation: `TenantContext`, tenant-scoped repositories, Mongoose plugin, lint rules | FR-TEN-001/002 |
| 6.2 | Workspace and membership model, auth changes (global users, switch workspace, invitations) | FR-WSP-003/004/005 |
| 6.3 | Single-tenant → multi-tenant data migration with feature flag | FR-TEN-003 |
| 6.4 | Signup, onboarding and Free workspace creation, anti-abuse | FR-WSP-001/002/007 |
| 6.5 | Feature catalog, plans, prices, entitlement resolution and cache | FR-PLN-001…004, FR-QTA-001 |
| 6.6 | Quotas and buckets: gauges, meters, atomic consumption, rollover, warnings, enforcement points | FR-QTA-002…007 |
| 6.7 | Subscriptions and invoicing: checkout, proration, renewal, dunning, auto-downgrade to Free | FR-SUB-001…006, FR-INV-001/003 |
| 6.8 | SePay payments: webhook, matching, QR page, poller, reconciliation, simulator | FR-PAY-001…008 |
| 6.9 | Customer billing UI, workspace switcher, usage meters, public pricing page | FR-QTA-006, FR-INV-002 |
| 6.10 | Platform admin API: roles, guards, step-up auth, audit, settings | FR-PLT-001/007/008/009 |
| 6.11 | Platform admin console UI: dashboard, workspaces, plans, billing, users | FR-PLT-002…006 |
| 6.12 | Support mode and cross-workspace search | FR-SUP-001…005 |
| 6.13 | Tenant-aware realtime, storage, jobs, widget and email; lifecycle (suspend, export, purge) | FR-WSP-006, FR-TEN-001 |
| 6.14 | SaaS security review, isolation E2E, load test, legal pages, runbooks, launch checklist | NFR-TEN/BIL |

Exit: isolation suite green; Free signup → upgrade → SePay payment → plan active works end-to-end in staging with the simulator and in SePay test mode; reconciliation difference 0; platform admin matrix tests pass; E2E-09/10/11 pass.

## 5c. M6 — AI Knowledge and Auto-Reply (Context Hub)

Design: [21](21-ai-knowledge-contexthub.md). Requires M5 stories 6.1 (tenancy), 6.5 and 6.6 (entitlements, quotas). Task tracker epic: **EPIC-7**.

| # | Story | Req |
|---|-------|-----|
| 7.1 | Knowledge provider port, Context Hub client, connection and encrypted key | FR-AIK-001/002 |
| 7.2 | Knowledge management: documents, sync jobs, test query, UI | FR-AIK-003/004/005 |
| 7.3 | Auto-reply engine: policy, retrieval, generation, guardrails, handoff | FR-AIK-006…009, 013 |
| 7.4 | Plan entitlements and AI credits | FR-AIK-010, 014 |
| 7.5 | AI settings, agent suggestions UX and answer log | FR-AIK-006, 012 |
| 7.6 | Context Hub changes: provisioning API, per-key rate limit, delete document | FR-AIK-015 |
| 7.7 | Security, privacy, evaluation set, E2E-12, rollout | FR-AIK-011 |

Exit: a Business workspace connects a hub org, adds documents, and the bot answers with citations and hands off correctly; credits are metered; evaluation thresholds met; hub outage test passes.

## 5d. M7 — Omnichannel, CDP and Campaigns

Designs: [22](22-social-channels.md), [23](23-cdp-data-pipeline.md), [24](24-marketing-campaigns.md). Task tracker epics: EPIC-8 (channels), EPIC-9 (CDP), EPIC-10 (campaigns). Requires M5 (tenancy, plans, quotas); AI repair and replies reuse M6 credits.

| Epic | Stories | Req |
|------|---------|-----|
| EPIC-8 Social channels | 8.1 adapter port + platform research, 8.2 Facebook Page, 8.3 Zalo OA, 8.4 windows/templates/delivery, 8.5 plan gating + ops, 8.6 personal channels (Zalo then Facebook) | FR-CHN-* |
| EPIC-9 CDP | 9.1 dynamic fields, 9.2 import wizard, 9.3 Bronze/Silver, 9.4 rule normalisers, 9.5 AI repair + review queue, 9.6 Gold/identity/consent, 9.7 segments + customer UI, 9.8 quotas/privacy/perf | FR-CDP-* |
| EPIC-10 Campaigns | 10.1 templates + email editor, 10.2 provider + domains, 10.3 audience/preflight, 10.4 sending engine, 10.5 Zalo ZNS, 10.6 Facebook, 10.7 tracking/suppression/analytics, 10.8 billing/abuse/compliance | FR-CMP-* |

Order: 8.1 and 9.1–9.4 in parallel; 10.1–10.2 can start with 9.7; Zalo/Facebook sending (10.5, 10.6) only after 8.x and Meta/Zalo approvals.

## 6. Cross-cutting backlog (continuous)

- Observability: Sentry release tracking, dashboards for key metrics, alert tuning.
- Performance: query reviews with `explain`, index audits per release, bundle-size watch.
- Accessibility audits each milestone; usability sessions with real agents after M1 and M2.
- Dependency updates monthly; security review before every milestone release.
- Documentation updates with every PR; quarterly docs audit.

## 7. Risks and mitigations

| Risk | Impact | Mitigation |
|------|--------|-----------|
| Managed MongoDB is not a replica set | No transactions | Single-document atomic design (already default for assignment); verify in M0 |
| Concurrency bugs in assignment/counters | Wrong load, double assignment | Reserve → apply → release pattern, concurrency tests, reconciler job |
| Widget abuse/spam | Agent overload, cost | Rate limits, origin allow-list, honeypot, block list, optional CAPTCHA |
| Single instance outage | Chat downtime | Fast rollback, monitoring, documented scale-out path; accept 99.5 % target |
| Scope creep (omnichannel/AI) | Delay of MVP | Strict phase gates; extension points keep V3 work additive |
| Disk-based uploads fill the server | Outage | Quotas, alerts at 80 %, housekeeping, storage port ready for S3 |
| Timezone/business-hour bugs | Wrong SLA | Pure tested clock library, golden tests (T-SLA-*) |
| Vietnamese full-text search quality | Poor agent search | Start with basic search; evaluate Atlas Search/Meilisearch in V2 |
| Privacy compliance gaps | Legal exposure | Early legal review, retention + erasure tooling in M3, consent hook in widget |

## 8. Open questions (resolve before the related milestone)

| # | Question | Needed by |
|---|----------|-----------|
| Q1 | Is the managed MongoDB a replica set (transactions)? | M0 |
| Q2 | Which SMTP/email provider and sender domain? | M1 |
| Q3 | Single domain with paths or separate subdomains for app/api/widget? | M1 |
| Q4 | Initial user language set beyond vi/en? | M1 |
| Q5 | Will agents need a mobile app/PWA with push notifications? | M2 |
| Q6 | Which LLM provider (if any) for V3 classification and data-residency constraints? | M4 — **resolved: see D-024** |
| Q7 | Legal retention periods and who is the data-protection contact? | M3 — **resolved: see D-023** |
| Q8 | Do we plan to host multiple organizations (multi-tenant) later? (affects `organization_id`) | M2 — **resolved: yes, see D-016 (M5)** |
| Q9 | Final plan names, limits and VND prices (the matrix in [18 §6](18-billing-plans-quotas.md) is illustrative) | M5 |
| Q10 | VAT: are prices tax-inclusive, and who issues legal e-invoices (external accounting tool)? | M5 |
| Q11 | SePay specifics to confirm: webhook auth mode (API key vs HMAC), IP allow-list, QR parameters, transactions API, sandbox | M5 |
| Q12 | Receiving bank account(s) and legal entity that owns them; refund policy | M5 |
| Q13 | Is "bucket" the metered quota allowance as defined in [18 §1](18-billing-plans-quotas.md), or a storage bucket per workspace (or both)? | M5 |
| Q14 | Free-plan abuse policy: max Free workspaces per user, inactivity archive period | M5 |
| Q15 | Launch with bring-your-own hub org only, or build managed provisioning (needs hub changes) first? | M6 |
| Q16 | Sub-processor wording and customer-data terms for sending queries to Context Hub | M6 |
| Q17 | Is Context Hub licensed/hosted for commercial multi-tenant use, and what SLA and rate limits apply? | M6 |
| Q18 | LLM provider, model and cost per answer; how many credits per answer or long conversation | M6 |
| Q19 | Do we need a native retrieval fallback (Mongo vector search) for hub independence? | M6 |
| Q20 | Who owns the Meta app and Zalo app; App Review / business verification timeline | M7 |
| Q21 | Legal review of personal-channel add-on (terms, liability, data protection) | M7 |
| Q22 | Zalo OA package/cost model and who pays pass-through costs (ZNS, Meta marketing messages) | M7 |
| Q23 | Is Facebook personal account automation feasible and stable enough to ship? | M7 |
| Q24 | Expected CDP rows per workspace and per plan | M7 |
| Q25 | Default for rows AI cannot fix: review queue vs skip | M7 |
| Q26 | Legal basis and wording for importing third-party lists; who warrants consent | M7 |
| Q27 | Filterable index engine: Mongo-only vs search engine | M7 |
| Q28 | Email marketing provider (SES, SendGrid, Mailgun, Resend...) | M7 |
| Q29 | Legal review of marketing messaging and consent | M7 |
| Q30 | Prepaid wallet vs customer's own platform billing for pass-through costs | M7 |
| Q31 | Frequency-cap defaults per customer | M7 |
| Q32 | Add SMS as a fallback channel? | M7 |
