# 06 — API Reference (REST)

Base URL: `/api/v1`. JSON only (except file upload/download). All field names are `snake_case` ([04 §2.4](04-conventions.md)). The API is the contract between `apps/api`, `apps/dashboard`, `apps/widget` and integrators; Zod schemas in `packages/shared` are the machine-readable source — this document is the human-readable one. Real-time events are in [07-realtime-events.md](07-realtime-events.md).

## 1. Conventions

### 1.1 Authentication

| Audience | Mechanism |
|----------|-----------|
| Agents / admins | `Authorization: Bearer <access_token>` (JWT, 15 min). Refresh via `POST /auth/refresh` |
| Widget visitors | `X-Widget-Session: <session_token>` obtained from `POST /widget/sessions` (scoped to one contact + channel) |
| Integrations (V3) | `Authorization: Bearer kc_live_…` API token with scopes |
| Public endpoints | `/auth/login`, `/auth/refresh`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/accept-invite`, `/widget/sessions`, `/health`, `/ready` |

### 1.2 Response envelope

Success:
```json
{ "success": true, "data": { }, "error": null, "meta": { "request_id": "01HZ…" } }
```
List (page-based, for settings/admin lists):
```json
{ "success": true, "data": [ ], "error": null,
  "meta": { "request_id": "…", "page": 1, "limit": 20, "total": 134 } }
```
List (cursor-based, for tickets, messages, notifications, audit):
```json
{ "success": true, "data": [ ], "error": null,
  "meta": { "request_id": "…", "limit": 25, "next_cursor": "eyJ…", "has_more": true } }
```
Error:
```json
{ "success": false, "data": null,
  "error": { "code": "validation_failed", "message": "Invalid request",
             "details": [ { "field": "priority", "issue": "must be one of low, normal, high, urgent" } ] },
  "meta": { "request_id": "…" } }
```

### 1.3 Pagination, sorting, filtering

- `limit` (default 25, max 100), `cursor` (opaque) or `page` (1-based) depending on the endpoint.
- `sort=-created_at` (prefix `-` = descending); allowed sort fields are listed per endpoint.
- Multi-value filters are comma-separated: `status=new,open`.
- Date filters: `created_from`, `created_to` (ISO-8601, UTC).
- Unknown query parameters → `400 validation_failed`.

### 1.4 Idempotency and concurrency

- `POST /tickets/{id}/messages` accepts `client_message_id` (UUID); a repeat returns the original message (`200`) instead of creating a duplicate.
- Mutating ticket endpoints accept `expected_version`; mismatch → `409 version_conflict`.
- Optional `Idempotency-Key` header on bulk operations.

### 1.5 Rate limits

Defaults (per IP, `429 rate_limited` with `Retry-After`): login 10/min; widget session 30/min; message send 60/min per session; general authenticated 600/min per user. Tunable via env.

### 1.6 Permissions legend

`A` admin · `M` manager (admin implied) · `G` agent (manager/admin implied) · `V` widget visitor · `—` public. Row-level scoping (e.g. agents only see their teams' tickets unless granted) is defined in [11-security.md](11-security.md) §3.

## 2. Endpoints

### 2.1 Auth

| Method & path | Perm | Description |
|---------------|:----:|-------------|
| `POST /auth/login` | — | Body `{email, password}` → `{access_token, refresh_token, expires_in, user}` |
| `POST /auth/refresh` | — | Body `{refresh_token}` → new pair (rotation) |
| `POST /auth/logout` | G | Revoke the current refresh token |
| `POST /auth/logout-all` | G | Revoke all of the user's tokens |
| `POST /auth/forgot-password` | — | Body `{email}`; always `202` |
| `POST /auth/reset-password` | — | Body `{token, new_password}` |
| `POST /auth/accept-invite` | — | Body `{token, password, full_name?}` |
| `GET /auth/me` | G | Current user + permissions |
| `POST /auth/2fa/setup`, `/2fa/verify`, `/2fa/disable` | G | V2 |

### 2.2 Users

| Method & path | Perm | Description |
|---------------|:----:|-------------|
| `GET /users` | M | Filters: `role`, `status`, `availability`, `team_id`, `q`; page-based |
| `POST /users` | A | Create + send invite. Body `{email, full_name, role, team_ids?}` |
| `GET /users/{id}` | G | Agents may read basic profiles of colleagues |
| `PATCH /users/{id}` | A (or self for profile fields) | `full_name, role, status, max_concurrent_tickets, skills, languages, locale, time_zone` |
| `POST /users/{id}/disable` / `/enable` | A | Disabling triggers reassignment policy |
| `PUT /users/me/availability` | G | Body `{availability: 'online'|'busy'|'offline'}` |
| `GET /users/me/notification-preferences`, `PUT …` | G | V2 |

### 2.3 Teams

| Method & path | Perm | Description |
|---------------|:----:|-------------|
| `GET /teams` | G | List teams (agents: own teams unless `scope=all` and allowed) |
| `POST /teams` | A | Body `{name, description, assignment_strategy, business_hours_id, …}` |
| `GET /teams/{id}` · `PATCH /teams/{id}` · `DELETE /teams/{id}` | A (read: G) | Soft delete; blocked if open tickets exist unless `reassign_to_team_id` is provided |
| `GET /teams/{id}/members` | G | |
| `PUT /teams/{id}/members` | A/M(lead) | Replace set: `[{user_id, role}]` |
| `POST /teams/{id}/members` · `DELETE /teams/{id}/members/{user_id}` | A | |
| `GET /teams/{id}/stats` | M | Queue length, online agents, load |

### 2.4 Contacts

| Method & path | Perm | Description |
|---------------|:----:|-------------|
| `GET /contacts` | G | Filters: `q`, `email`, `external_id`, `tag_ids`; page-based |
| `POST /contacts` | G | Manual creation |
| `GET /contacts/{id}` | G | Includes recent tickets summary |
| `PATCH /contacts/{id}` | G | `name, email, phone, custom_fields, tag_ids, notes, is_blocked` |
| `POST /contacts/{id}/merge` | M | Body `{source_contact_id}` (V2) |
| `GET /contacts/{id}/tickets` | G | Cursor-based |
| `POST /contacts/{id}/export` · `DELETE /contacts/{id}/personal-data` | A | Privacy requests (V2) |

### 2.5 Channels

| Method & path | Perm | Description |
|---------------|:----:|-------------|
| `GET /channels` · `POST /channels` · `GET/PATCH/DELETE /channels/{id}` | A | `allowed_origins`, widget settings, adapter config (secrets write-only, never returned) |
| `POST /channels/{id}/rotate-token` | A | New `public_token` |
| `POST /channels/{id}/rotate-identity-secret` | A | Returns the secret **once** |
| `GET /channels/{id}/embed-snippet` | A | Returns the `<script>` snippet |
| `POST /channels/{id}/test` | A | Verify email/adapter connectivity (V2) |

### 2.6 Tickets

| Method & path | Perm | Description |
|---------------|:----:|-------------|
| `GET /tickets` | G | Cursor-based. Filters: `status`, `priority`, `assignee_id` (`me`, `none`), `team_id`, `channel_id`, `category_id`, `tag_ids`, `contact_id`, `sla_status`, `q`, `created_from/to`, `view` (`mine`, `unassigned`, `team`, `all`). Sort: `last_message_at`, `created_at`, `priority`, `sla.first_response_due_at` |
| `POST /tickets` | G | Agent-created ticket: `{contact_id, channel_id, subject, message, team_id?, assignee_id?, priority?}` |
| `GET /tickets/{id}` | G | Includes contact summary, SLA, tags, category (messages are fetched separately) |
| `PATCH /tickets/{id}` | G | `subject, priority, category_id, tag_ids, custom_fields, expected_version` |
| `POST /tickets/{id}/status` | G | `{status, reason?}` — validated against the state machine |
| `POST /tickets/{id}/assign` | G | `{assignee_id}`; `null` unassigns. Agents may assign to self; assigning others needs lead/manager |
| `POST /tickets/{id}/claim` | G | Atomic self-assign if unassigned; `409 already_assigned` otherwise |
| `POST /tickets/{id}/transfer` | G | `{team_id?, assignee_id?, note}` — at least one target |
| `POST /tickets/{id}/merge` | M | `{target_ticket_id}` (V2) |
| `POST /tickets/{id}/read` | G | Mark customer messages as seen: `{up_to_message_id}` |
| `GET /tickets/{id}/messages` | G | Cursor-based, ascending; `include_internal=true` default for agents |
| `POST /tickets/{id}/messages` | G | `{type: 'text'|'note', content, attachment_ids?, mention_user_ids?, client_message_id}` |
| `GET /tickets/{id}/activities` | G | Timeline |
| `POST /tickets/bulk` | G | `{ticket_ids[≤100], action: 'assign'|'status'|'priority'|'add_tag'|'remove_tag', params}` (V2) |
| `GET /tickets/counts` | G | Counts per view/status for sidebar badges |
| `POST /tickets/{id}/csat-request` | G | Re-send CSAT prompt (V2) |

State machine (enforced in `Ticket.changeStatus`):

| From → To | Allowed | Notes |
|-----------|---------|-------|
| `new → open` | yes | On first agent reply or assignment accepted |
| `new/open → pending` | yes | Waiting on customer; pauses SLA |
| `pending → open` | yes | On customer reply (automatic) |
| `open/pending → resolved` | yes | Requires `is_required_on_resolve` fields |
| `resolved → open` | yes | Reopen (automatic on customer reply) |
| `resolved → closed` | yes | Manual or auto-closer |
| `closed → *` | no | Create a new ticket linked via `related_ticket_id` |

### 2.7 Settings

| Resource | Endpoints | Perm |
|----------|-----------|:----:|
| Categories | `GET/POST /categories`, `GET/PATCH/DELETE /categories/{id}`, `PUT /categories/reorder` | read G · write A |
| Tags | `GET/POST /tags`, `PATCH/DELETE /tags/{id}` | read G · write M |
| Custom fields | `GET/POST /custom-fields`, `PATCH/DELETE /custom-fields/{id}` (`?entity=ticket|contact`) | read G · write A |
| Canned responses | `GET/POST /canned-responses`, `PATCH/DELETE /canned-responses/{id}` (`?scope=…&q=…`) | scope rules: personal → owner; team → lead; global → A |
| Business hours | `GET/POST /business-hours`, `PATCH/DELETE /business-hours/{id}` | read G · write A |
| SLA policies | `GET/POST /sla-policies`, `PATCH/DELETE /sla-policies/{id}` | read M · write A |
| Routing rules | `GET/POST /routing-rules`, `PATCH/DELETE /routing-rules/{id}`, `PUT /routing-rules/reorder`, `POST /routing-rules/simulate` | A |
| Automation rules | `GET/POST /automation-rules`, `PATCH/DELETE /automation-rules/{id}`, `GET /automation-rules/{id}/runs`, `POST /automation-rules/{id}/test` | A |

`POST /routing-rules/simulate` takes a sample ticket/contact payload and returns the matching rule, target team and the agent that would be chosen, without side effects — essential for admins.

### 2.8 Files

| Method & path | Perm | Description |
|---------------|:----:|-------------|
| `POST /files` | G / V | `multipart/form-data` (`file`), returns `{id, original_name, mime_type, size_bytes}`; unattached files are purged after 24 h |
| `GET /files/{id}` | G / V | Streams the file after permission check (agent with ticket access, or visitor owning the ticket). Headers: `Content-Disposition`, `X-Content-Type-Options: nosniff` |
| `DELETE /files/{id}` | G | Only while unattached or by manager |

### 2.9 Notifications

| Method & path | Perm | Description |
|---------------|:----:|-------------|
| `GET /notifications` | G | Cursor-based, `is_read` filter |
| `POST /notifications/read` | G | `{ids[]}` or `{all: true}` |
| `GET /notifications/unread-count` | G | |

### 2.10 Reporting (V2)

| Method & path | Perm | Description |
|---------------|:----:|-------------|
| `GET /reports/overview` | M | `from,to,team_id?,channel_id?` → totals, per-day series |
| `GET /reports/response-times` | M | median/p90 first response and resolution |
| `GET /reports/sla` | M | Attainment by priority/team |
| `GET /reports/agents` | M | Per-agent volume, response, CSAT, load |
| `GET /reports/csat` | M | Distribution and comments |
| `GET /reports/export` | M | `?report=…&format=csv` |
| `GET /live/board` | M | Active ticket totals, presence, workload and ticket summaries. Filter with `view=active\|queue\|at_risk\|breached`, `page` and `limit` (default 30, maximum 100). |
| `POST /live/tickets/{id}/assign` | M | Reassign with `{assignee_id, expected_version}`. Use the current user ID for take-over. Records `ticket.supervisor_assigned` and returns 409 on a stale version. |

### 2.11 Audit

`GET /audit-logs` (A): cursor-based; filters `actor_id`, `entity_type`, `entity_id`, `action`, `from`, `to`.

### 2.12 Widget (visitor-facing)

Public-ish API used only by the widget; authenticated by the channel `public_token` and, after session start, by `X-Widget-Session`. CORS: only `channels.allowed_origins`.

| Method & path | Description |
|---------------|-------------|
| `POST /widget/sessions` | Body `{channel_token, visitor_id, identity?: {external_id, email, name, hash, attributes}, page: {url, referrer, title}, language}` → `{session_token, contact: {id, name}, channel: {widget_settings, is_online}, ticket: {id, status}|null, unread_count}` |
| `PATCH /widget/contact` | Update name/email/attributes (validated against custom fields) |
| `GET /widget/tickets/current` | Active ticket (or last) with messages cursor |
| `GET /widget/tickets/current/messages` | Cursor-based history |
| `POST /widget/tickets/current/messages` | Send text/attachments (also available through socket); creates ticket if none |
| `POST /widget/tickets/current/read` | Mark agent messages as read |
| `POST /widget/offline-messages` | Offline form: `{name, email, message}` |
| `POST /widget/csat` | `{ticket_id, rating, comment?}` |
| `POST /widget/files` | Upload attachment (same limits) |

### 2.13 System

| Path | Description |
|------|-------------|
| `GET /health` | Liveness: `{status:'ok'}` |
| `GET /ready` | Readiness: checks MongoDB (and Redis if enabled) |
| `GET /version` | Build info |

### 2.14 Integrations (FR-INT-001, FR-INT-002)

Admins manage integrations in Settings → API Tokens & Webhooks. Use an admin session for the following routes.

| Path | Operation |
|------|-----------|
| `GET /integrations/api-tokens` | List prefixes, scopes, last use, expiry and revocation |
| `POST /integrations/api-tokens` | Supply `name`, `scopes` and optional `expires_in_days` (1–365). Save `plain_token` from this response. |
| `DELETE /integrations/api-tokens/{id}` | Revoke a token immediately |
| `GET /integrations/webhooks` | List endpoints and subscriptions |
| `POST /integrations/webhooks` | Supply `name`, public HTTPS `url`, `events` and optional `is_active`. Save the returned `signing_secret`. |
| `PATCH /integrations/webhooks/{id}` | Update endpoint settings or pause delivery |
| `DELETE /integrations/webhooks/{id}` | Remove an endpoint |
| `POST /integrations/webhooks/{id}/test` | Send one signed test ping |
| `GET /integrations/webhooks/{id}/deliveries` | Latest 50 deliveries, attempts, HTTP status and next retry. Logs expire after 30 days. |

Integrators send `Authorization: Bearer kc_live_…`. Each token shares one `RATE_LIMIT_GENERAL_PER_MIN` allowance across routes. Read scopes are `tickets:read`, `contacts:read`, `reports:read` and `kb:read`. Contact ticket history needs both contact and ticket read scopes. `tickets:write` and `contacts:write` authorize individual mutations. Bulk actions, merges and administration require dashboard authentication.

Subscribe to `ticket.created`, `ticket.updated`, `ticket.assigned`, `ticket.status_changed`, `message.created` (public messages), `sla.at_risk` or `sla.breached`. Verify `X-KConnect-Signature` against `sha256=` followed by the lowercase hex HMAC-SHA256 of the exact request bytes using the signing secret. Deduplicate by `X-KConnect-Delivery-Id`. Acknowledge with 2xx within 8 seconds. Failed deliveries retry after 30, 120, 480 and 1,920 seconds at the next scheduler poll.

## 3. Error codes

| HTTP | `error.code` | Meaning |
|------|--------------|---------|
| 400 | `validation_failed` | Body/query/param failed schema validation (see `details`) |
| 400 | `invalid_file_type`, `file_too_large`, `too_many_files` | Upload rules |
| 401 | `unauthenticated`, `token_expired`, `invalid_credentials`, `refresh_token_reused` | Authentication |
| 403 | `forbidden`, `account_disabled`, `account_locked`, `origin_not_allowed`, `identity_verification_failed` | Authorization / policy |
| 404 | `not_found`, `ticket_not_found`, `contact_not_found`, … | Resource missing (also used to hide existence when the caller has no access) |
| 409 | `version_conflict`, `already_assigned`, `invalid_status_transition`, `duplicate_resource`, `has_open_tickets` | State conflicts |
| 413 | `payload_too_large` | Body limit |
| 422 | `business_rule_violated` | Valid shape but rejected by domain rule (details in `message`) |
| 429 | `rate_limited` | Throttled |
| 500 | `internal_error` | Unexpected; only `request_id` is exposed |
| 503 | `service_unavailable` | Dependency down (readiness failing) |

## 4. Example flows

### 4.1 Agent login and list "my open tickets"

```http
POST /api/v1/auth/login
{ "email": "agent@example.com", "password": "…" }

200 { "success": true, "data": { "access_token": "…", "refresh_token": "…", "expires_in": 900,
      "user": { "id": "…", "full_name": "Linh", "role": "agent" } }, "error": null, "meta": { "request_id": "…" } }

GET /api/v1/tickets?view=mine&status=new,open&sort=-last_message_at&limit=25
Authorization: Bearer …
```

### 4.2 Reply to a ticket

```http
POST /api/v1/tickets/6571a1f2c3d4e5f607182930/messages
{ "type": "text", "content": "Hi! Could you share the last 4 digits?", "client_message_id": "7d2c0a4e-…" }

201 { "success": true, "data": { "id": "…", "ticket_id": "…", "sender_type": "agent", "content": "…",
      "delivery_status": "sent", "created_at": "2026-12-14T09:32:10.000Z" }, "error": null, "meta": { … } }
```

### 4.3 Transfer with handover note

```http
POST /api/v1/tickets/6571…/transfer
{ "team_id": "6571a0ee…", "note": "Needs billing access to refund", "expected_version": 4 }
```

## 5. Versioning and compatibility

- URL versioning (`/api/v1`). Backward-compatible changes (new optional fields/endpoints) do not bump the version; removing/renaming fields or changing semantics does.
- Deprecations are announced in the changelog and via the `Deprecation` response header for at least one release.
- OpenAPI 3.1 spec is generated from the Zod schemas (e.g. `zod-to-openapi`) and served at `/api/docs` in non-production environments; it is the authoritative machine-readable contract.
