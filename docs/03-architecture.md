# 03 — Architecture

## 1. Principles

1. **Modular monolith first.** One deployable API, strongly separated modules. Any module can later become a service because it talks to others only through ports and events.
2. **Clean / Hexagonal layering** inside the core modules: the domain knows nothing about NestJS, Mongoose, Redis or HTTP.
3. **Event-driven inside the process.** Modules react to domain events instead of calling each other. Adding behaviour means adding a listener.
4. **Open for extension.** Variation points (assignment strategies, channel adapters, storage, rule conditions/actions) are interfaces with registries.
5. **Simple where simple is enough.** Supporting modules (tags, canned responses) may use a thinner structure; do not force every layer everywhere (YAGNI).
6. **Data as configuration.** Routing rules, SLA, automation, custom fields are stored as data and editable by admins.

7. **Tenant-aware by construction (SaaS, M5).** Nothing queries data without a tenant context; entitlements are decided only by `EntitlementService`; billing and platform-admin modules (`workspaces`, `billing`, `entitlements`, `payments`, `platform-admin`) follow the same layering and events ([17](17-saas-multitenancy.md)–[20](20-platform-admin.md)).

## 2. System context

```mermaid
flowchart LR
    V[Visitor browser<br/>widget] -- WebSocket + REST --> API
    A[Agent browser<br/>dashboard] -- WebSocket + REST --> API
    E[Email provider<br/>IMAP/SMTP] <--> API
    M[Messengers<br/>Zalo / Facebook V3] <--> API
    API[(KConnect API<br/>NestJS)] --> DB[(MongoDB)]
    API --> R[(Redis<br/>optional MVP)]
    API --> FS[(Server disk<br/>uploads)]
    API --> SMTP[Cloudflare Email Service]
    H[Host website] -. embeds .-> V
```

## 3. Containers and repository layout

npm workspaces monorepo (Turborepo MAY be added for task caching).

```
kconnect/
├── apps/
│   ├── api/                  # NestJS backend (REST + Socket.IO)
│   ├── dashboard/            # Next.js agent/admin app (App Router)
│   └── widget/               # Framework-free TS widget bundle (Shadow DOM)
├── packages/
│   ├── shared/               # Zod schemas, DTO types, enums, constants (snake_case contracts)
│   └── config/               # shared tsconfig, eslint, prettier presets
├── docs/                     # this documentation
├── package.json              # "workspaces": ["apps/*", "packages/*"]
├── package-lock.json
├── .nvmrc
└── turbo.json                # optional
```

### Technology stack

| Concern | Choice | Notes |
|---------|--------|-------|
| Language | TypeScript (strict) | One language across api, dashboard, widget, shared |
| API framework | NestJS | Modules, DI, guards, interceptors, Socket.IO gateway |
| Realtime | Socket.IO (`@nestjs/websockets`) | Single instance → default in-memory adapter; Redis adapter when scaling out |
| DB | MongoDB via Mongoose | Replica set expected; snake_case schemas |
| Validation | Zod (in `packages/shared`) via a `ZodValidationPipe` | Same schemas validate on FE and BE |
| Auth | JWT access + rotating refresh, `argon2` hashing | See [11-security.md](11-security.md) |
| Jobs | `@nestjs/schedule` (MVP); BullMQ + Redis when jobs get heavy or multi-instance | Behind a `JobScheduler` port |
| Events | `@nestjs/event-emitter` | In-process domain events; outbox pattern before going multi-instance |
| Logging | `nestjs-pino` | JSON logs with request correlation |
| Mail | `CloudflareMailAdapter` behind a `MailPort` | Cloudflare Email Service REST API (no extra dependency) |
| Files | Local disk behind `StorageService` | Swap to S3/MinIO without touching use cases |
| Dashboard | Next.js + TanStack Query + Zustand + `socket.io-client` | Server state in Query, UI state in Zustand, URL for filters |
| Widget | TypeScript + esbuild/Vite lib mode, Shadow DOM | No framework, tiny runtime |
| Tests | Jest (+ Supertest), `mongodb-memory-server`, Playwright (E2E) | No Docker needed |

## 4. Backend structure

```
apps/api/src/
├── main.ts
├── app.module.ts
├── common/                      # cross-cutting, no business rules
│   ├── config/                  # env schema + typed config
│   ├── errors/                  # AppError, error codes, filters
│   ├── http/                    # interceptors, pipes, decorators, response envelope
│   ├── logging/
│   ├── security/                # throttler, helmet, cors setup
│   └── utils/
├── infrastructure/              # technical adapters shared by modules
│   ├── database/                # Mongoose connection, migration runner
│   ├── mail/                    # mail.port.ts, smtp-mail.adapter.ts
│   ├── storage/                 # storage.port.ts, local-disk.storage.ts
│   └── scheduler/
└── modules/
    ├── auth/
    ├── users/
    ├── teams/
    ├── contacts/
    ├── channels/
    ├── tickets/                 # tickets + messages + activities
    ├── routing/
    ├── sla/
    ├── automation/
    ├── notifications/
    ├── settings/                # categories, tags, custom fields, canned responses, business hours
    ├── knowledge-base/          # V3
    ├── reporting/
    ├── files/                   # attachment metadata + upload/download use cases
    └── audit/
```

### 4.1 Inside a core module (4 layers)

```
modules/tickets/
├── domain/                      # pure TypeScript, no framework imports
│   ├── ticket.entity.ts
│   ├── ticket-message.entity.ts
│   ├── ticket-status.value-object.ts
│   ├── ticket.repository.ts            # interface (port)
│   ├── ticket-created.event.ts
│   └── ticket-assigned.event.ts
├── application/                 # use cases; orchestrate domain + ports
│   ├── create-ticket.use-case.ts
│   ├── assign-ticket.use-case.ts
│   ├── change-ticket-status.use-case.ts
│   ├── send-message.use-case.ts
│   ├── list-tickets.query.ts
│   └── dto/                     # command/query input & output types (camelCase)
├── infrastructure/              # adapters implementing ports
│   ├── schemas/ticket.schema.ts        # Mongoose schema (snake_case fields)
│   ├── ticket.mongo-repository.ts
│   └── ticket.mapper.ts                # schema document <-> domain entity
├── presentation/                # entry points
│   ├── tickets.controller.ts
│   ├── tickets.gateway.ts              # Socket.IO
│   ├── dto/                            # request/response (snake_case, from packages/shared)
│   └── tickets.presenter.ts            # domain -> API response
└── tickets.module.ts
```

**Dependency rule** (enforced by `eslint-plugin-boundaries` or `dependency-cruiser`):

```
presentation ──► application ──► domain ◄── infrastructure
```

- `domain` imports nothing from the other layers or from `@nestjs/*`, `mongoose`, `socket.io`.
- `application` depends on `domain` and on **ports** (interfaces). It never imports Mongoose.
- `infrastructure` implements ports and is wired in `tickets.module.ts` with DI tokens.
- `presentation` converts transport DTOs to application commands, calls use cases, converts results back.

Thin modules (e.g. `tags`) MAY collapse into `service + repository + schema + controller` while keeping the same dependency direction.

### 4.2 Module responsibilities and ownership

A collection is **owned by exactly one module**. Others read it only through that module's public API (exported use cases/queries) or events.

| Module | Responsibility | Owns collections | Publishes events | Consumes events |
|--------|----------------|------------------|------------------|-----------------|
| `auth` | Login, tokens, password reset, 2FA | `refresh_tokens`, `password_resets` | `user.logged_in` | — |
| `users` | Agents, roles, presence, capacity | `users` | `user.presence_changed`, `user.disabled` | `ticket.assigned/closed` (load counter) |
| `teams` | Teams, membership, team settings | `teams`, `team_members` | `team.updated` | — |
| `contacts` | Visitors/customers, identity, merge | `contacts` | `contact.identified`, `contact.merged` | — |
| `channels` | Channel config, adapters, widget session | `channels` | `channel.message_received` | `ticket.message_sent` (outbound) |
| `tickets` | Tickets, messages, activities, status machine | `tickets`, `ticket_messages`, `ticket_activities`, `counters` | `ticket.created`, `ticket.message_received`, `ticket.message_sent`, `ticket.status_changed`, `ticket.assigned`, `ticket.transferred`, `ticket.priority_changed` | `routing.team_selected`, `routing.agent_selected` |
| `routing` | Rules → team, strategies → agent, queue | `routing_rules` | `routing.team_selected`, `routing.agent_selected`, `routing.no_agent_available` | `ticket.created`, `user.presence_changed`, `ticket.closed` |
| `sla` | Policies, due dates, status, timers | `sla_policies` | `sla.at_risk`, `sla.breached`, `sla.met` | `ticket.created`, `ticket.status_changed`, `ticket.priority_changed`, `ticket.message_sent` |
| `automation` | Rule engine | `automation_rules`, `automation_runs` | `automation.action_executed` | any domain event |
| `notifications` | In-app, push, email dispatch | `notifications`, `notification_preferences` | — | `ticket.assigned`, `sla.*`, mentions, offline replies |
| `settings` | Categories, tags, custom fields, canned responses, business hours | `categories`, `tags`, `custom_field_definitions`, `canned_responses`, `business_hours` | `settings.changed` | — |
| `files` | Attachment metadata, upload/download | `attachments` | — | — |
| `reporting` | Read-only aggregations, CSAT | `csat_responses` | — | `ticket.status_changed` |
| `audit` | Immutable audit trail | `audit_logs` | — | security/config events |

### 4.3 Module dependency matrix (allowed direct calls)

A row may call the columns marked ✔ **through exported use cases/queries only**. Everything else MUST go through events.

| From \ To | users | teams | contacts | tickets | settings | files |
|-----------|:-----:|:-----:|:--------:|:-------:|:--------:|:-----:|
| `tickets` | ✔ (lookup) | ✔ (lookup) | ✔ | — | ✔ | ✔ |
| `routing` | ✔ | ✔ | ✔ | ✔ (assign command) | ✔ | — |
| `sla` | — | ✔ | — | ✔ (read) | ✔ (business hours) | — |
| `automation` | ✔ | ✔ | ✔ | ✔ (commands) | ✔ | — |
| `reporting` | ✔ | ✔ | ✔ | ✔ (read model) | ✔ | — |
| `channels` | — | — | ✔ | ✔ | ✔ | ✔ |

No cycles are allowed. `tickets` MUST NOT import `routing`; it only reacts to routing events.

## 5. Domain events

### 5.1 Contract

```ts
// domain/ticket-assigned.event.ts
export class TicketAssignedEvent {
  static readonly name = 'ticket.assigned';
  constructor(
    readonly ticketId: string,
    readonly assigneeId: string | null,
    readonly previousAssigneeId: string | null,
    readonly teamId: string | null,
    readonly actor: { type: 'user' | 'system' | 'automation'; id: string | null },
    readonly occurredAt: Date,
  ) {}
}
```

Rules:
- Event names are `snake_case` with dot namespace: `<aggregate>.<past_tense_verb>`.
- Events are immutable and contain ids and the minimum facts, not whole entities.
- Publish **after** the state change is persisted. Handlers MUST be idempotent.
- A failing listener MUST NOT roll back the publisher; errors are logged and, for critical listeners, retried by a job.
- Before going multi-instance, introduce an **outbox collection** (`domain_event_outbox`) written in the same transaction as the state change and dispatched by a relay job.

### 5.2 Catalogue (initial)

| Event | Emitted by | Typical listeners |
|-------|-----------|-------------------|
| `ticket.created` | tickets | routing, sla, automation, notifications, websocket |
| `ticket.message_received` | tickets | automation, sla (stop first-response clock when agent), notifications, websocket |
| `ticket.message_sent` | tickets | channels (deliver), sla, websocket |
| `ticket.status_changed` | tickets | sla, reporting, automation, websocket, users (load counters) |
| `ticket.assigned` / `ticket.transferred` | tickets | notifications, users (load counters), websocket, audit |
| `ticket.priority_changed` | tickets | sla, automation |
| `routing.team_selected` | routing | tickets (set `team_id`) |
| `routing.agent_selected` | routing | tickets (assign) |
| `routing.no_agent_available` | routing | tickets (queue), notifications |
| `sla.at_risk` / `sla.breached` / `sla.met` | sla | notifications, automation, tickets (denormalized `sla_status`) |
| `user.presence_changed` | users | routing (drain queue), websocket |
| `contact.identified` | contacts | tickets (link), websocket |

### 5.3 New message flow

```mermaid
sequenceDiagram
    participant W as Widget
    participant G as ChannelsGateway
    participant T as tickets (use case)
    participant DB as MongoDB
    participant R as routing
    participant S as sla
    participant N as notifications
    participant AG as Agent dashboard

    W->>G: message.send {text}
    G->>T: CreateTicket / SendMessage
    T->>DB: persist ticket + message
    T-->>W: ack {message_id}        %% persisted before ack
    T--)R: event ticket.created
    T--)S: event ticket.created
    R->>R: evaluate routing rules → team
    R--)T: routing.team_selected
    R->>R: strategy.pick(team) → agent (atomic)
    R--)T: routing.agent_selected
    T->>DB: set assignee (conditional update)
    T--)N: event ticket.assigned
    N--)AG: ticket.assigned + notification (WebSocket)
    S->>DB: set first_response_due_at
```

## 6. Extension points

Each point is an interface + a registry (`Map<key, implementation>` built from Nest providers tagged with a multi-token). Adding a new implementation = one class + one provider registration, no edits in callers.

| Extension point | Interface (port) | Built-in implementations | Selected by |
|-----------------|------------------|--------------------------|-------------|
| Assignment | `AssignmentStrategy { key; pick(ctx): Promise<AgentId \| null> }` | `manual`, `round_robin`, `least_loaded`, `skill_based` | `teams.assignment_strategy` |
| Channel | `ChannelAdapter { type; receive(raw); send(msg); verify(req) }` | `web_chat`, `email`, `contact_form`, `zalo`, `facebook` | `channels.type` |
| Storage | `StoragePort { put; get; delete; url }` | `local_disk`, (later `s3`) | env `STORAGE_DRIVER` |
| Mail | `MailPort { send }` | `smtp` | env |
| Rule condition | `ConditionEvaluator { field; operators; evaluate }` | ticket/contact/message fields | rule data |
| Rule action | `ActionExecutor { type; execute(ctx, params) }` | `set_field`, `add_tag`, `assign`, `notify`, `send_canned`, `webhook` | rule data |
| Classifier | `TicketClassifier { classify(ticket): Suggestion }` | `keyword`, (V3) `llm` | settings |
| Job scheduler | `JobScheduler { every; at; enqueue }` | `nest_schedule`, (later `bullmq`) | env |

## 7. Cross-cutting design

### 7.1 Request pipeline

`Request → helmet/CORS → rate limiter → request-id middleware → AuthGuard → RolesGuard/PolicyGuard → ZodValidationPipe → controller → use case → presenter → ResponseEnvelopeInterceptor → client`. Errors flow through a global `AppExceptionFilter` that maps `AppError` codes to the envelope in [06-api-reference.md](06-api-reference.md).

### 7.2 Errors

- Domain/application throw typed `AppError(code, message, details?)` (e.g. `ticket_not_found`, `invalid_status_transition`).
- Presentation maps codes to HTTP status; unknown errors become `500 internal_error` with a `request_id` and no internal details.
- Never swallow errors silently; log with context at the boundary that handles them.

### 7.3 Transactions and concurrency

- Use MongoDB multi-document transactions only for operations spanning collections that MUST be atomic (e.g. create ticket + first message + counter). Requires a replica set; verify with the DB provider.
- For assignment, use **single-document atomic updates** (`findOneAndUpdate` with conditions and `$inc`) so correctness does not depend on transactions. Details in [08](08-routing-sla-automation.md).
- Optimistic concurrency on tickets via `version` (`__v` mapped to `version`) for edits from several agents.

### 7.4 Configuration

- `@nestjs/config` with a Zod env schema validated at boot; missing/invalid variable → process exits with a clear message.
- No `process.env` outside `common/config`.

### 7.5 Caching

- No cache in MVP. Candidates later: business hours, SLA policies, team config (in-memory with event-based invalidation on `settings.changed`).

### 7.6 Background jobs (MVP)

| Job | Interval | Purpose |
|-----|----------|---------|
| `sla-evaluator` | every 60 s | Move tickets to `at_risk`/`breached`, emit events (query by `sla_next_check_at`) |
| `queue-drainer` | every 15 s + on presence/ticket events | Assign queued tickets when capacity frees |
| `presence-reaper` | every 30 s | Mark agents offline after missed heartbeats |
| `auto-closer` | hourly | Close `resolved` tickets older than N days |
| `load-reconciler` | every 10 min | Recompute `users.open_ticket_count` from tickets to heal drift |
| `email-poller` (V2) | 30–60 s | Fetch inbound mail |
| `notification-digest` | 1 min | Send debounced emails |

Jobs MUST be idempotent and use a lock document (`job_locks`) so an accidental second instance does not double-run them.

## 8. Scale-out path (when one instance is not enough)

1. Add Redis adapter to Socket.IO; sticky sessions at the load balancer.
2. Move jobs to BullMQ; keep `JobScheduler` port.
3. Introduce the event outbox + relay (or message broker) so events survive restarts and cross instances.
4. Switch `StorageService` to S3/MinIO (shared storage).
5. Extract hot modules (e.g. `channels` realtime gateway) as separate deployables; the module boundaries already match.

## 9. Frontend architecture (summary)

- **Dashboard**: Next.js App Router, feature folders (`features/tickets`, `features/teams`, …), TanStack Query for server state, Zustand for UI/socket state, URL as the source of truth for filters. Details in [10-dashboard.md](10-dashboard.md).
- **Widget**: independent bundle served from the API/static host; talks to `/widget` Socket.IO namespace and `/api/v1/widget/*`. Details in [09-widget-sdk.md](09-widget-sdk.md).
- **Shared package**: Zod schemas and TypeScript types for every request/response/event payload (snake_case).
