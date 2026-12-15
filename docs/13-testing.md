# 13 — Testing Strategy

Goals: confidence to refactor, fast feedback, and executable specifications for the requirements in [02-requirements.md](02-requirements.md). Minimum **80 % coverage** overall and on the `domain` + `application` layers of every module. No Docker is needed to run any test.

## 1. Test pyramid

| Level | Scope | Tools | Speed | Share |
|-------|-------|-------|-------|-------|
| Unit | Domain entities, value objects, use cases (with in-memory fakes), mappers, pure utils (SLA clock, condition evaluators, strategies' selection logic) | Jest | ms | ~60 % |
| Integration | Repositories against a real MongoDB engine, module wiring, REST endpoints, gateways | Jest + Supertest + `mongodb-memory-server` (replica-set mode) + `socket.io-client` | 100 ms–s | ~30 % |
| E2E | Browser flows across dashboard, widget and API | Playwright | s | ~10 % |
| Non-functional | Load, security, accessibility, visual | k6/Artillery, ZAP baseline, axe, Playwright screenshots | on demand/CI nightly | — |

## 2. TDD workflow (mandatory for non-trivial logic)

1. **RED**: write a failing test named after the requirement (`describe('FR-RTE-001 claim ticket', …)`).
2. Run it and confirm it fails for the right reason.
3. **GREEN**: smallest implementation that passes.
4. **REFACTOR**: clean up with tests green.
5. Check coverage; add edge cases.

Skip strict TDD only for trivial config/documentation changes.

## 3. Conventions

- Test files sit next to the code: `assign-ticket.use-case.spec.ts`; API e2e tests in `apps/api/test/*.e2e-spec.ts`.
- Structure with **Arrange–Act–Assert**; one behaviour per test; descriptive names (`returns null when no agent is eligible`).
- No shared mutable state between tests; each integration suite uses its own database name and cleans up.
- Time-dependent logic uses an injected `Clock` port and `jest.useFakeTimers()`; never depend on wall-clock time or time zone of the CI machine (tests set the zone explicitly).
- Randomness and IDs are injectable (`IdGenerator`, `Random`).
- Fakes over mocks for ports (`InMemoryTicketRepository`, `FakeMailPort`, `FakeStoragePort`); mock only at true system boundaries.
- Test data via factories/builders (`aTicket().withPriority('high').build()`), never hand-written giant fixtures.
- Test the **public behaviour**, not private methods or implementation details.
- Do not fix a failing test by weakening it unless the test is wrong; investigate the implementation first.

## 4. Backend specifics

### 4.1 Unit tests

| Area | Must cover |
|------|-----------|
| `tickets` | Status transitions (every allowed/forbidden edge), priority change, merge rules, message rules (internal notes, idempotent `client_message_id`), code generation format |
| `routing` | Condition evaluator (each operator/field), rule ordering/`stop_on_match`, eligibility filter, each strategy's selection with fakes (round-robin fairness, least-loaded tie break, sticky), queue behaviour decisions |
| `sla` | Clock computations (see T-SLA-* in [08](08-routing-sla-automation.md)), status machine, pause/resume |
| `automation` | Trigger matching, loop protection, action error semantics, idempotency |
| `auth` | Token rotation and reuse detection, lockout, invite/reset expiry |
| Policies | Every permission in the matrix for allowed and denied roles (table-driven tests) |

### 4.2 Integration tests

- **MongoDB**: `mongodb-memory-server` started as a **replica set** (`MongoMemoryReplSet`) so transactions are testable. Each suite creates a fresh database, applies migrations/indexes, and drops it afterwards.
- **Repositories**: verify mapping (snake_case ↔ domain), soft-delete filtering, visibility scoping, index usage for hot queries (`explain` assertion: no `COLLSCAN` on large-collection queries).
- **Concurrency tests** (critical): run N parallel `assign`/`claim`/`reserve` calls with `Promise.all` and assert counters and single-winner invariants (T-RTE-01/02).
- **HTTP**: Supertest against a Nest testing module with real guards/pipes/filters: envelope shape, validation errors, 401/403/404/409 paths, pagination, filters, rate limit headers.
- **WebSocket**: spin up the app on an ephemeral port, connect with `socket.io-client` as agent and widget, assert event delivery, acks, room isolation (agent B must not receive events for tickets they cannot view), reconnect gap recovery.
- **Uploads**: allowed types, magic-byte mismatch, size limit, path traversal attempts, access control on download.
- **Jobs**: call the job handler directly with a fake clock; run it twice to prove idempotency.
- **Migrations**: run all migrations on an empty DB and on a snapshot of the previous schema.

### 4.3 Contract tests

- Zod schemas in `packages/shared` are the contract. A test iterates over fixtures per endpoint/event to ensure the API response parses with the shared response schema (catches drift).
- The OpenAPI document is generated in CI and diffed against the committed snapshot to detect accidental breaking changes.

## 5. Frontend specifics

| Layer | Approach |
|-------|----------|
| Utilities/hooks/schemas | Jest (same runner as the API; Vitest is acceptable for the widget/dashboard if chosen once and recorded in [16-decisions.md](16-decisions.md)) |
| Components | Testing Library (queries by role/label); composer (slash commands, mentions, attachments), filter bar, condition builder |
| Data layer | MSW for REST + a fake socket server to test cache updates (`setQueryData`) |
| Widget | Unit tests for session/state/outbox; DOM tests with `happy-dom`/JSDOM inside a Shadow DOM; bundle-size check in CI (fail > 50 KB gzipped) |
| E2E | Playwright (see §6) |

## 6. E2E scenarios (Playwright, against a test environment with a dedicated database)

| ID | Scenario |
|----|----------|
| E2E-01 | Visitor opens widget, sends a message → agent sees ticket in Unassigned, claims it, replies → visitor sees reply with typing indicator and read receipt |
| E2E-02 | Agent writes an internal note with `@mention` → mentioned colleague gets a notification; visitor never sees the note |
| E2E-03 | Offline: widget shows offline form outside business hours → ticket created with confirmation email (captured by a fake SMTP) |
| E2E-04 | Auto-assignment (V2): two agents online, 4 tickets → balanced assignment per strategy |
| E2E-05 | Transfer to another team with handover note; previous agent's capacity released |
| E2E-06 | Resolve → CSAT prompt → rating stored; customer reply reopens |
| E2E-07 | SLA risk visible: ticket with short target turns `at_risk` and notifies the lead (fake clock endpoint enabled only in test env) |
| E2E-08 | Role checks: agent cannot open Settings or other teams' tickets (UI and direct API) |
| E2E-09 | Uploads: allowed image/PDF succeed, disallowed type rejected |
| E2E-10 | Session expiry: access token expires mid-use → silent refresh; refresh reuse → logout |

Rules: deterministic waits (`expect.poll`, web-first assertions), no fixed `sleep`; each test seeds its own data through the API or a test-only seeding endpoint (disabled in production).

## 7. Visual, accessibility, performance, cross-browser

- **Visual regression**: Playwright screenshots of key screens (inbox, conversation, settings forms, widget open/closed/offline, reports) at 320, 768, 1024, 1440 px, in light and dark themes.
- **Accessibility**: `@axe-core/playwright` on every key screen (no serious/critical violations); keyboard-only run of the core inbox flow; verify reduced-motion behaviour and contrast.
- **Performance**: Lighthouse CI on the dashboard login + inbox (targets in [10 §3.5](10-dashboard.md)); widget bundle budget check; API load test with k6 for the baseline (50 agents, 500 widget sessions, 20 msg/s) tracking p95 latencies and error rate; soak test (1 h) watching memory and socket counts.
- **Cross-browser**: widget and dashboard on Chromium, Firefox, WebKit (Playwright projects); mobile emulation for the widget.

## 8. Security testing

- Unit/integration tests for authz (see §4.1) and IDOR (access another team's ticket/file → 404).
- Negative tests: NoSQL operator injection (`{"$ne": null}` in login/filters), prototype-pollution keys, oversized payloads, malformed ObjectIds, path traversal in file ids, SSRF URLs in webhooks, ReDoS patterns in rule regexes.
- CI: `npm audit --audit-level=high`, secret scanning, ESLint security plugin; periodically OWASP ZAP baseline scan against staging.

### 8.1 SaaS tests (M5)

Tenant isolation suite, entitlement/bucket concurrency tests (T-BIL-01/02), billing state machine with a fake clock, SePay webhook auth/idempotency/matching tests (T-PAY-01…09), platform-admin permission matrix and support-mode tests, and E2E-09 (Free signup → upgrade → simulated SePay payment → plan active), E2E-10 (quota exhausted → upgrade prompt → top-up), E2E-11 (staff support mode, audit visible to owner). Details in [17 §9](17-saas-multitenancy.md), [18 §9](18-billing-plans-quotas.md), [19 §9](19-sepay-payments.md), [20 §7](20-platform-admin.md).

## 9. CI pipeline (suggested stages)

1. Install (`npm ci`) → cache `~/.npm`.
2. Static: `format:check`, `lint` (includes boundaries and naming rules), `typecheck`.
3. Unit + integration tests with coverage gate (≥ 80 %); upload coverage report.
4. Build all workspaces; widget size budget; OpenAPI snapshot diff.
5. E2E (Playwright) on PRs touching UI/API contracts, and nightly on `main`.
6. Security: audit, secret scan; nightly ZAP/Lighthouse jobs.

A PR is mergeable only when stages 1–4 pass; stage 5 is required for changes labelled `ui` or `contract`.

## 10. Test data and environments

| Environment | Database | Notes |
|-------------|----------|-------|
| Unit | none | Fakes only |
| Integration/CI | `mongodb-memory-server` replica set | Created per suite |
| E2E | dedicated cloud DB `kconnect_e2e` (wiped per run) or in-memory server started by the test runner | Never point E2E at dev/staging/prod data |
| Local dev | `kconnect_dev` | Seeds from `npm run seed` |

Test credentials and keys are generated per run or come from the seed script; they are never committed and never reused in other environments.

## 11. Definition of "tested"

A requirement is covered when: unit tests exercise its domain rules, an integration test exercises its endpoint/event including permission denial and validation errors, and (for user-facing flows) an E2E scenario or documented manual test exists. The traceability is by requirement ID in test names ([02 §3](02-requirements.md)).
