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
- **Status**: accepted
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
