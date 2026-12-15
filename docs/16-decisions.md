# 16 — Decisions Log

Architecture Decision Records (ADR) in compact form. Add a new entry whenever a decision is hard to reverse, affects several modules, or deviates from [04-conventions.md](04-conventions.md). Do not rewrite history: supersede with a new entry.

Format: **Status** (`accepted` / `superseded by D-xxx` / `proposed`) · **Context** · **Decision** · **Consequences**.

---

## D-001 — Modular monolith with Clean/Hexagonal layering
- **Status**: accepted (2026-12-14)
- **Context**: Small team, fast MVP, but the product must be customizable and extensible (routing, channels, rules).
- **Decision**: One deployable NestJS API split into modules; core modules use `domain / application / infrastructure / presentation`; cross-module interaction through exported use cases and domain events.
- **Consequences**: Simple operations (one process), clear seams for later extraction; requires lint-enforced boundaries and discipline; some mapping boilerplate between Mongoose documents and domain entities.

## D-002 — Event-driven collaboration between modules
- **Status**: accepted
- **Context**: Routing, SLA, notifications, automation, realtime all react to ticket changes.
- **Decision**: In-process domain events (`@nestjs/event-emitter`) with idempotent listeners; add an outbox before multi-instance.
- **Consequences**: New behaviour = new listener; harder to trace flows (mitigated by event catalogue in [03 §5](03-architecture.md) and `request_id`/`chain_id` logging); in-memory events can be lost on crash until the outbox exists — critical flows (assignment) are therefore also covered by idempotent jobs (queue drainer, reconciler).

## D-003 — npm workspaces, no Docker for development
- **Status**: accepted
- **Context**: Team preference; MongoDB and Redis are managed cloud services.
- **Decision**: Monorepo with npm workspaces; no Docker requirement; Mongo/Redis via cloud URIs; tests use `mongodb-memory-server`.
- **Consequences**: Lower local overhead; developers need network access and IP allow-listing; E2E and CI avoid containers; production process management by PM2/systemd.

## D-004 — Single tenant, single instance for MVP
- **Status**: partially superseded by D-016 (tenancy); single-instance part still accepted
- **Context**: One organization, one server, simplicity first.
- **Decision**: No `organization_id` in MVP; one API instance (in-memory Socket.IO adapter, in-process scheduler, local-disk uploads).
- **Consequences**: Fastest delivery; multi-tenant would need a data migration (`organization_id` on every collection) — see open question Q8; scale-out path documented ([03 §8](03-architecture.md)) so single-instance assumptions are isolated behind ports (`StorageService`, `JobScheduler`).

## D-005 — Naming: snake_case for DB and JSON API; `name.type.ts` for files
- **Status**: accepted
- **Context**: Team conventions requested by the project owner.
- **Decision**: Collections plural snake_case, fields snake_case, JSON API snake_case, files `kebab-name.type.ts` (e.g. `users.service.ts`; no `module` word inserted), code identifiers camelCase/PascalCase.
- **Consequences**: Explicit mappers between domain (camelCase) and persistence/transport (snake_case); no blind key-converting interceptor because opaque maps (`custom_fields`, `metadata`) must keep their keys; schema/naming lint rules added.

## D-006 — Zod schemas in `packages/shared` as the contract
- **Status**: accepted
- **Context**: api, dashboard, widget must stay in sync.
- **Decision**: Request/response/event schemas defined once in Zod (snake_case), used for validation on the server and forms/types on clients; OpenAPI generated from them.
- **Consequences**: Single source of truth and fewer drift bugs; `packages/shared` must stay dependency-light and framework-free.

## D-007 — Atomic single-document updates for assignment; transactions optional
- **Status**: accepted
- **Context**: Correct load balancing under concurrency; managed MongoDB may or may not offer transactions.
- **Decision**: Use `findOneAndUpdate` with conditions and `$inc` for capacity reservation, conditional ticket updates, and a reserve → apply → release pattern; denormalized counters healed by a reconciler job. Use transactions only where available and valuable (ticket creation).
- **Consequences**: Correct without transactions; slightly more code than naive read-modify-write; requires concurrency tests ([13 §4.2](13-testing.md)).

## D-008 — Ticket is the single aggregate for conversations
- **Status**: accepted
- **Context**: Chat, email and forms all need ownership, status, SLA.
- **Decision**: One `tickets` aggregate (+ `ticket_messages`) for every channel instead of separate "conversation" and "ticket" concepts.
- **Consequences**: Simple mental model and reporting; live-chat specifics (typing, presence) live in realtime events, not the data model; closed tickets cannot be reopened (new linked ticket instead) to keep reporting clean.

## D-009 — Messages in their own collection
- **Status**: accepted
- **Context**: Unbounded growth, pagination, 16 MB document limit.
- **Decision**: `ticket_messages` is a separate collection indexed by `(ticket_id, created_at)`; tickets keep denormalized summary fields.
- **Consequences**: Efficient pagination and archiving; requires denormalized-field maintenance and a reconciler.

## D-010 — Authentication: JWT access + rotating opaque refresh tokens
- **Status**: accepted
- **Context**: Dashboard and sockets need stateless checks with revocability.
- **Decision**: 15-minute JWT access tokens; refresh tokens random, hashed in DB, rotated with family reuse detection; refresh token held in an `httpOnly` cookie via the Next.js BFF; widget uses separate scoped session tokens.
- **Consequences**: Revocation and reuse detection possible; requires BFF routes and DB lookups on refresh only.

## D-011 — Local-disk storage behind `StorageService`
- **Status**: accepted
- **Context**: Uploads go to the application server; single instance.
- **Decision**: `local_disk` driver outside the web root, served only through authorized endpoints; interface designed for S3/MinIO.
- **Consequences**: Simple and cheap; backups and disk monitoring are our responsibility; must migrate before multi-instance.

## D-012 — Scheduled jobs with `@nestjs/schedule` + DB locks (MVP)
- **Status**: accepted
- **Context**: SLA evaluation, queue draining, reconciliation need periodic execution; Redis is optional in MVP.
- **Decision**: Cron-style jobs behind a `JobScheduler` port with single-runner locks in `job_locks`; BullMQ adoption deferred.
- **Consequences**: No Redis dependency in MVP; jobs must be idempotent; migration to BullMQ is a port implementation swap.

## D-013 — Widget as an independent bundle with Shadow DOM
- **Status**: accepted
- **Context**: Embeds on arbitrary host sites; style/JS isolation and small size required.
- **Decision**: Framework-free TypeScript bundle (loader + lazy main), Shadow DOM, Socket.IO client, strict origin allow-list per channel.
- **Consequences**: Full control of size and isolation; UI built with small vanilla components (Preact permitted if it stays within the size budget); more manual a11y work.

## D-014 — Automation and routing as data-driven rule engines
- **Status**: accepted
- **Context**: Business users must change behaviour without deployments.
- **Decision**: Rules stored in MongoDB (trigger, conditions, actions) with registries of `ConditionEvaluator` and `ActionExecutor`; actions call the same use cases as the UI; loop protection by depth and run limits.
- **Consequences**: Extensible and auditable; needs good validation, simulation endpoints, and strong tests against loops and ReDoS.

## D-015 — Documentation language and location
- **Status**: accepted
- **Context**: Developers need a single English reference; run/setup guidance must not clutter the root README.
- **Decision**: English documentation in `docs/`; operational/setup details only in [12-development.md](12-development.md); root `README.md` limited to overview and a link here.
- **Consequences**: Docs reviewed with code; keep requirement IDs stable for traceability.

---

## Template

```markdown
## D-0XX — Title
- **Status**: proposed | accepted | superseded by D-0YY
- **Context**: What problem/forces led to this?
- **Decision**: What we chose (and what we rejected, briefly).
- **Consequences**: Benefits, costs, follow-ups.
```

## D-016 — Pooled multi-tenancy with `workspace_id` (SaaS)
- **Status**: accepted (2026-12-15); supersedes the single-tenant part of D-004
- **Context**: The product becomes a paid SaaS: many customer organizations, plans, quotas, payments.
- **Decision**: One database, shared collections, `workspace_id` on every tenant-owned document and as the first key of every compound index; tenant context via `AsyncLocalStorage` enforced by `TenantScopedRepository` and a Mongoose plugin; users are global identities with per-workspace memberships; platform collections carry no tenant.
- **Consequences**: Cheapest to operate on managed Mongo; isolation depends on code discipline, so a mandatory isolation test suite and lint rules are part of the definition of done; a dedicated-database tier remains possible later; see [17](17-saas-multitenancy.md).

## D-017 — Entitlements via a feature catalog; "bucket" = metered quota allowance
- **Status**: accepted (open question Q13)
- **Context**: Plans, limits, add-ons and per-workspace overrides must change without code releases.
- **Decision**: `features` catalog + `plans.entitlements` map; one `EntitlementService` is the only decision point (modules never compare plan codes); metered resources use `usage_buckets` consumed atomically with idempotency keys; gauges are counted from data.
- **Consequences**: New plans/limits are data changes; slightly more complex than hard-coded limits; needs cache invalidation and feature-matrix tests; see [18](18-billing-plans-quotas.md).

## D-018 — New workspaces start on a permanent Free plan; lapse falls back to Free
- **Status**: accepted (2026-12-15)
- **Context**: Product wants zero-friction signup; payments are manual bank transfers, so recurring auto-charge is impossible.
- **Decision**: Signup creates an `active` workspace on the default Free plan (no payment, no expiry). Paid subscriptions are prepaid periods; an unpaid renewal auto-downgrades to Free after a grace period, locking (never deleting) resources above Free limits. Suspension is only for abuse/disputes. A paid-plan trial is an optional later feature.
- **Consequences**: Better conversion and no punitive data loss; must implement "lock over-limit resources" and restoration carefully; Free abuse controls required (Q14).

## D-019 — Payments by SePay bank transfer with payment-code matching
- **Status**: accepted (SePay specifics to verify: Q11)
- **Context**: Vietnamese customers pay by bank transfer/VietQR; no card processor.
- **Decision**: Invoice-based checkout; unique payment code in the transfer content; SePay webhook (API-key auth, optional HMAC) stores every transaction idempotently by SePay id and matches by code; poller job reconciles missed webhooks; manual queue for unmatched; overpayments become credit balance.
- **Consequences**: No card data and low fees; confirmation depends on bank/SePay latency; reconciliation tooling is mandatory; renewals need user action (reminders); see [19](19-sepay-payments.md).

## D-020 — Platform admin via separate console plus audited support mode
- **Status**: accepted
- **Context**: Staff must manage every workspace and every existing feature.
- **Decision**: Platform roles (`super_admin`, `finance`, `support`) with a dedicated `/admin` console for platform concerns, and an impersonation-style **support mode** that reuses the normal dashboard with workspace-admin rights, read-only by default, time-boxed, audited in both logs and visible to workspace owners; secrets and private notes are never exposed.
- **Consequences**: No duplicated tenant screens in the console; strict controls (mandatory 2FA, step-up, audit) are part of the feature; see [20](20-platform-admin.md).

## D-021 — Knowledge retrieval behind a `KnowledgeProvider` port; Context Hub first, bring-your-own org
- **Status**: accepted (2026-12-15); managed provisioning and native fallback open (Q15, Q19)
- **Context**: Workspaces need their own knowledge for AI replies. Context Hub already provides multi-tenant ingestion and hybrid RAG, but org creation is human-only and rate limits are per source IP.
- **Decision**: Integrate through a port with a Context Hub adapter. MVP: each workspace connects its own hub org with a least-privilege `orgk_*` key (encrypted). Managed per-workspace provisioning requires hub-side changes and is a separate story.
- **Consequences**: Fast to ship and swappable; customers need a hub account in the MVP; hub availability, terms and rate limits become dependencies; see [21](21-ai-knowledge-contexthub.md).

## D-022 — Answer generation, guardrails and billing stay in KConnect
- **Status**: accepted
- **Context**: The hub org engine returns grounded context only.
- **Decision**: KConnect builds the prompt, calls the LLM, enforces guardrails and handoff, labels bot messages, and meters one `ai_credits` unit per answer.
- **Consequences**: Full control of quality, cost and compliance; KConnect needs an LLM provider and an evaluation set; credits must be consumed idempotently.

## D-023 — Privacy retention defaults and data-protection contact (resolves Q7)
- **Status**: accepted (2026-12-15)
- **Context**: Open question Q7 requires binding default retention periods and a designated data-protection contact aligned with Vietnam Decree 13/2023/ND-CP and GDPR before M3 closes.
- **Decision**: Adopt configurable defaults stored in `app_settings` and enforced daily by `PrivacyRetentionJob` (with TTL index backstops): closed ticket message/attachment PII redacted after `retention.tickets_months = 24` months (keeping aggregate ticket counters and SLA/CSAT metrics intact), anonymous contacts with zero tickets purged after `retention.anonymous_contacts_days = 90` days, notifications after `retention.notifications_days = 90` days, automation runs after `retention.automation_runs_days = 30` days, and audit logs retained for 24 months. The organization's Data Protection Officer / privacy contact is configured per deployment in `app_settings` key `privacy.dpo_contact_email` (included in data-subject export bundles) and defaults to the primary organization admin email until explicitly set by legal counsel.
- **Consequences**: Compliance defaults ship out of the box and can be adjusted per legal jurisdiction without code changes; admins must populate `privacy.dpo_contact_email` during production onboarding.

## D-024 — LLM classifier provider, PII redaction and data-residency guardrails (resolves Q6)
- **Status**: accepted (2026-12-15)
- **Context**: Open question Q6 asks which LLM provider and data-residency controls govern V3 ticket classification (`FR-CLS-006`).
- **Decision**: Implement `TicketClassifier` as a pluggable port with two adapters: (1) local zero-egress `keyword` classifier enabled by default, and (2) `llm` classifier gated behind `FEATURE_AI_CLASSIFIER=true` talking to any OpenAI-compatible Chat Completions endpoint (`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`). Deployments with strict Vietnam/EU data-residency obligations point `LLM_BASE_URL` to a regional zero-data-retention endpoint (e.g. Azure OpenAI Southeast Asia / EU, Google Vertex AI regional, or self-hosted vLLM). Before any outbound call, `redactPiiForLlm` strips emails, phone numbers, card/ID digit sequences, and URL query parameters and truncates text to 1,500 chars; contact identity fields are never sent. Classification defaults to `suggest_only`; admins may opt into `auto_apply` with a configurable confidence threshold (`ai.auto_apply_threshold`, default `0.85`). Per-minute (`LLM_MAX_CALLS_PER_MIN`) and daily (`LLM_MAX_CALLS_PER_DAY`) caps fall back gracefully to `keyword`.
- **Consequences**: Zero vendor lock-in, strict PII minimization, predictable cost ceilings, and safe degradation if the external LLM endpoint is unreachable or rate-limited.

## D-023 — Social channels behind a `ChannelAdapter` port; official APIs first
- **Status**: accepted (2026-12-15)
- **Context**: Facebook Page and Zalo OA have documented APIs but different windows, templates and costs.
- **Decision**: One port with `capabilities()` so the inbox, routing, SLA and AI stay channel-agnostic; Facebook Page and Zalo OA are the default channels on all plans that include them.
- **Consequences**: KConnect must own Meta and Zalo apps and pass reviews (Q20); window rules surface in the agent UI. See [22](22-social-channels.md).

## D-024 — Personal Zalo/Facebook channels as a paid, opt-in, high-risk add-on
- **Status**: accepted by the product owner (2026-12-15); legal review open (Q21)
- **Context**: No official API exists for personal accounts; automation violates platform terms and may get customer accounts (or KConnect infrastructure) blocked.
- **Decision**: Offer only on paid plans via feature flags, with versioned risk acceptance, isolation and kill switch, conversation-only use (no campaigns, no AI auto-reply initially), strict pacing, protected sessions. Zalo personal first; Facebook personal only after feasibility (Q23).
- **Consequences**: Disclaimers do not remove KConnect's own exposure (platform enforcement, data protection duties); needs monitoring and the ability to disable instantly.

## D-025 — Campaign email through a dedicated bulk provider; Cloudflare stays transactional
- **Status**: accepted; provider selection open (Q28)
- **Context**: Cloudflare Email Service documents itself as transactional with conservative, reputation-based limits.
- **Decision**: `CampaignMailProvider` port separate from `MailPort`; each workspace verifies its own sending domain.
- **Consequences**: Second email vendor, bounce/complaint webhooks, domain verification UX, warm-up policy.

## D-026 — CDP uses dynamic schema and a Bronze/Silver/Gold pipeline with rules-first AI repair
- **Status**: accepted
- **Context**: Imported data is raw and varied; customers define their own attributes.
- **Decision**: Per-workspace field definitions; raw rows never mutated; deterministic cleaning first, AI only for failures with the right to answer "cannot fix"; AI output re-validated; low confidence goes to a review queue; only quality-gated data reaches Gold and campaigns.
- **Consequences**: More storage and pipeline complexity; credit cost and privacy handling for LLM calls; clear lineage for every value. See [23](23-cdp-data-pipeline.md).

## D-027 — Dedicated subdomains for dashboard, API, and widget CDN (resolves Q3)
- **Status**: accepted (2026-12-15)
- **Context**: Open question Q3 requires a canonical domain layout for provisioning TLS certificates, nginx vhosts, CORS/cookie boundaries, and widget static assets across staging and production (`T5.1.1`).
- **Decision**: Use three dedicated subdomains per environment: `app.<domain>` for the Next.js Dashboard and public Help Center (`/help`), `api.<domain>` for the NestJS REST API and Socket.IO (`/socket.io/`), and `cdn.<domain>` (serving `/widget/v1/*`) for static hashed widget bundles with immutable caching. Staging mirrors this with `staging-app.<domain>`, `staging-api.<domain>`, and `staging-cdn.<domain>`.
- **Consequences**: Clean CSP and cookie scope isolation (`SameSite=Lax` BFF cookies stay on `app.<domain>`, widget CDN origin never carries dashboard cookies), trivial CDN fronting for widget assets, and straightforward certbot SAN or wildcard TLS certificates. Reflected in `ops/nginx/kconnect.conf` and `ops/env/*.env.example`.
