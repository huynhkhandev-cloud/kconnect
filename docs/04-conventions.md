# 04 — Conventions

These rules are mandatory. CI (lint, type-check, tests) enforces what can be automated. Exceptions require a note in the PR and an entry in [16-decisions.md](16-decisions.md) if they become permanent.

## 1. Tooling

| Topic | Rule |
|-------|------|
| Package manager | **npm only** (npm workspaces). Do not use pnpm or yarn; do not commit other lockfiles |
| Install | `npm ci` in CI and for reproducible local installs; `npm install <pkg> -w apps/api` to add a dependency to one workspace |
| Node version | Pinned in `.nvmrc` and `engines` of the root `package.json`; use the current LTS |
| Language | TypeScript with `strict: true`, `noUncheckedIndexedAccess: true`, no implicit `any` |
| Formatting | Prettier (single config in `packages/config`), run on save and in CI (`npm run format:check`) |
| Linting | ESLint with TypeScript, import-order, boundaries and file-name rules (see §9) |
| Docker | Not required; do not add Docker-only workflows to the main dev path |

Root scripts every workspace MUST expose: `build`, `lint`, `typecheck`, `test`, `dev` (where applicable).

## 2. Naming

### 2.1 Files and folders — `name.type.ts`

- Format: `<kebab-case-name>.<type>.<ext>`.
- The folder already gives the module name, so **do not** repeat it as `module` in the file name: `users.service.ts`, not `users.module.service.ts`.
- Multi-word names use kebab-case: `ticket-assignment.service.ts`.
- Folders are kebab-case and plural for collections of things (`ticket-messages/`), singular for layers (`domain/`, `application/`).

| Type suffix | Example |
|-------------|---------|
| `.module.ts` | `tickets.module.ts` |
| `.controller.ts` | `tickets.controller.ts` |
| `.gateway.ts` | `tickets.gateway.ts` |
| `.service.ts` | `business-hours.service.ts` |
| `.use-case.ts` | `assign-ticket.use-case.ts` |
| `.query.ts` | `list-tickets.query.ts` |
| `.entity.ts` | `ticket.entity.ts` |
| `.value-object.ts` | `ticket-status.value-object.ts` |
| `.repository.ts` | `ticket.repository.ts` (interface) |
| `.mongo-repository.ts` | `ticket.mongo-repository.ts` (implementation) |
| `.schema.ts` | `ticket.schema.ts` (Mongoose) |
| `.mapper.ts` | `ticket.mapper.ts` |
| `.presenter.ts` | `ticket.presenter.ts` |
| `.dto.ts` | `create-ticket.dto.ts` |
| `.event.ts` | `ticket-created.event.ts` |
| `.listener.ts` | `ticket-created.listener.ts` |
| `.strategy.ts` | `round-robin.strategy.ts` |
| `.adapter.ts` | `smtp-mail.adapter.ts` |
| `.port.ts` | `storage.port.ts` |
| `.guard.ts` / `.pipe.ts` / `.interceptor.ts` / `.filter.ts` / `.decorator.ts` | `roles.guard.ts` |
| `.job.ts` | `sla-evaluator.job.ts` |
| `.config.ts` / `.constants.ts` / `.types.ts` / `.util.ts` | `env.config.ts` |
| `.spec.ts` | `assign-ticket.use-case.spec.ts` (unit/integration, next to the file) |
| `.e2e-spec.ts` | `tickets.e2e-spec.ts` (in `apps/api/test/`) |

React/Next.js (dashboard) files: components in PascalCase files (`TicketList.tsx`), hooks `useXxx.ts`, route files follow Next.js conventions (`page.tsx`, `layout.tsx`), everything else kebab-case with a type suffix (`tickets.api.ts`, `tickets.store.ts`, `ticket-filters.schema.ts`).

### 2.2 Code identifiers

| Kind | Style | Example |
|------|-------|---------|
| Variable, function, method | `camelCase` | `assignTicket`, `firstResponseDueAt` |
| Boolean | `is`/`has`/`should`/`can` prefix | `isInternal`, `hasAttachments` |
| Class, interface, type, enum, component | `PascalCase` | `AssignTicketUseCase`, `TicketRepository` |
| Interface for ports | No `I` prefix; suffix by role | `TicketRepository`, `StoragePort` |
| Constants | `UPPER_SNAKE_CASE` | `MAX_ATTACHMENT_SIZE_BYTES` |
| Enum members / string unions | `snake_case` string values (they travel to DB and API) | `'waiting_on_customer'` |
| Generics | `T`, `TEntity` | — |
| DI tokens | `UPPER_SNAKE_CASE` Symbol or string | `TICKET_REPOSITORY` |
| Private fields | no underscore prefix; use `private`/`#` | — |

Avoid magic numbers: name every threshold, delay and limit.

### 2.3 Database (MongoDB)

| Item | Rule | Example |
|------|------|---------|
| Collection | `snake_case`, plural | `ticket_messages`, `team_members` |
| Field | `snake_case` | `assigned_at`, `first_response_due_at` |
| Primary key | `_id` as `ObjectId` | — |
| Foreign key | `<entity>_id` (array: `<entity>_ids`) | `team_id`, `tag_ids` |
| Boolean | `is_` / `has_` prefix | `is_internal`, `has_attachments` |
| Timestamps | `_at` suffix, `Date` in UTC | `created_at`, `resolved_at` |
| Counters | `_count` suffix | `open_ticket_count` |
| Enums | `snake_case` strings | `status: 'waiting_on_customer'` (never numbers) |
| Soft delete | `deleted_at` (null = active) | — |
| Index | `idx_<collection>_<fields>`; unique: `uq_<collection>_<fields>` | `idx_tickets_team_id_status_created_at` |
| Embedded objects | `snake_case` keys | `source_meta.page_url` |

Every collection has `created_at` and `updated_at` (Mongoose option `timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' }`). Set `versionKey: 'version'`.

**Opaque maps** (`custom_fields`, `metadata`, `config`) hold user- or integration-defined keys. Their keys are stored as provided (validated to `^[a-z][a-z0-9_]{0,63}$` for `custom_fields`) and are **never** auto-converted.

### 2.4 API (JSON)

- All JSON field names are `snake_case` in requests, responses, WebSocket payloads and webhooks.
- Resource paths are kebab-case plural nouns, with child resources nested under their aggregate: `/api/v1/tickets/{id}/messages`, `/api/v1/canned-responses`.
- Query parameters are `snake_case`: `?status=open&assignee_id=…&sort=-created_at`.
- Enumerated values are `snake_case` strings.
- Timestamps are ISO-8601 UTC strings (`2026-12-14T09:30:00.000Z`).
- IDs are strings (ObjectId hex) — never leak `_id`; expose as `id`.
- Do **not** use a blind recursive key-converting interceptor, because it would corrupt opaque maps. Convert explicitly in presenters/mappers (see §4).

### 2.5 Events, rooms, env vars, error codes

| Item | Style | Example |
|------|-------|---------|
| Domain event / socket event | `<aggregate>.<past_verb>`, `snake_case` after the dot | `ticket.status_changed` |
| Socket room | `<scope>:<id>` | `ticket:6571…`, `team:…`, `user:…` |
| Environment variable | `UPPER_SNAKE_CASE`, grouped by prefix | `MONGODB_URI`, `JWT_ACCESS_TTL_SECONDS` |
| Error code | `snake_case` | `invalid_status_transition` |
| Permission | `<resource>:<action>` | `tickets:assign` |
| Feature flag | `FEATURE_<NAME>` env or `settings` doc | `FEATURE_EMAIL_CHANNEL` |

## 3. Layering rules (recap from [03-architecture.md](03-architecture.md))

1. `domain` has zero framework imports.
2. `application` never imports Mongoose, Express, Socket.IO.
3. Controllers/gateways contain no business logic: parse → call use case → present.
4. Repositories return **domain entities**, not Mongoose documents.
5. A module imports another module only through its `index.ts` public API (exported use cases/queries/DTO types). Deep imports (`../other-module/domain/...`) fail lint.
6. Cross-module side effects go through domain events.

## 4. Mapping and DTO flow

```
HTTP JSON (snake_case)
   │  Zod schema from packages/shared  (validates + types)
   ▼
presentation/dto → mapper → application command (camelCase)
   ▼
use case → domain entity (camelCase)
   ▼
infrastructure mapper → Mongoose document (snake_case)
```

- Zod schemas for transport are defined once in `packages/shared` using snake_case keys and imported by api, dashboard and widget.
- Each module has explicit mapper functions (`toCommand`, `toResponse`, `toDomain`, `toDocument`). Mappers are pure and unit-tested.
- Never return a Mongoose document or a domain entity directly from a controller.

## 5. Validation and errors

- Validate **every** input at the boundary (HTTP body/query/params, socket payloads, env, webhooks, files) with Zod. Reject unknown keys (`.strict()`).
- Domain invariants are enforced inside entities (`ticket.changeStatus(next)` throws `AppError('invalid_status_transition')`).
- Use `AppError(code, message, details?)`; error codes are listed in [06-api-reference.md](06-api-reference.md) §3. Never throw plain strings.
- Messages shown to end users are generic; details go to logs with `request_id`.

## 6. Immutability and style

- Prefer immutable updates: return new objects/arrays (`{ ...a, b }`), avoid mutating inputs. Entities may expose methods that return a new instance or mutate private state internally — be consistent per entity, and never mutate DTOs/commands.
- Early returns over deep nesting (max 4 levels).
- Functions < 50 lines, files < 400 lines typical (800 hard cap), one main export per file.
- No `console.log`; use the injected logger. No commented-out code. No `TODO` without a ticket id (`TODO(KC-123)`).
- Prefer `async/await`; handle every promise; no floating promises (`@typescript-eslint/no-floating-promises`).
- Dates: store/transmit UTC; convert to a time zone only for display or business-hours computation (use a tested library such as `luxon`/`date-fns-tz`).

## 7. Git workflow

### Branches

`<type>/<ticket-or-req-id>-<short-kebab-description>` — e.g. `feat/FR-RTE-004-round-robin`, `fix/KC-212-duplicate-ticket-code`.

Long-lived: `main` (always releasable). Short-lived feature branches, rebase or squash-merge; no direct pushes to `main`.

### Commits (Conventional Commits)

```
<type>: <description>

<optional body: what and why>
```

Types: `feat`, `fix`, `refactor`, `docs`, `test`, `chore`, `perf`, `ci`. Imperative, ≤ 72 chars in the subject. Reference requirement IDs in the body (`Refs: FR-RTE-004`).

### Pull requests

1. Small and focused (aim < 400 changed lines excluding generated files).
2. Description: summary, requirement IDs, screenshots for UI, test plan checklist.
3. CI green (lint, typecheck, tests, build) before review is requested.
4. At least one approval; security-sensitive areas (auth, uploads, permissions, queries built from user input) require a reviewer who has read [11-security.md](11-security.md).
5. Squash-merge with a conventional commit title.

## 8. Definition of Done

- [ ] Meets acceptance criteria of the referenced requirement IDs
- [ ] Unit tests for domain/application logic; integration test for each new endpoint/gateway event; ≥ 80 % coverage on touched modules
- [ ] Input validated; permissions enforced and tested (allowed and denied)
- [ ] No secrets, no PII in logs, no `console.log`
- [ ] Indexes added/updated for new query patterns (explain plan checked) and migration written if needed
- [ ] API reference / data model docs updated in the same PR
- [ ] Error paths handled with typed errors and meaningful user messages
- [ ] Lint, typecheck, build pass; accessibility checked for UI changes

## 9. Lint enforcement (suggested rules)

- `eslint-plugin-boundaries` or `dependency-cruiser`: enforce layer direction and module public APIs.
- `eslint-plugin-check-file`: enforce `kebab-case.type.ts` file names and kebab-case folders.
- `@typescript-eslint/*` strict set; `no-console`; `import/no-cycle`.
- A custom/CI check that fails if a Mongoose schema declares a camelCase field (regex on `@Prop`/schema definitions) or a collection name that is not `snake_case` plural.

## 10. Documentation

- Public classes/ports have a short doc comment explaining *why*, not *what*.
- Update the relevant file in `docs/` whenever behaviour, contracts or data model change; link requirement IDs.
- Record significant technical decisions in [16-decisions.md](16-decisions.md) (context → decision → consequences).
- Run/setup instructions live only in [12-development.md](12-development.md), not in the root README.
