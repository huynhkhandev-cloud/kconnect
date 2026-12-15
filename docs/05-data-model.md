# 05 — Data Model (MongoDB)

All names follow [04-conventions.md](04-conventions.md): `snake_case`, plural collections, `_at` timestamps in UTC, `_id` is an `ObjectId`. Every collection has `created_at`, `updated_at`, `version` unless stated otherwise. Types below use TypeScript-like notation; `ObjectId` references are written as `ref → collection`.

## 1. Overview

```mermaid
erDiagram
    users ||--o{ team_members : "belongs to"
    teams ||--o{ team_members : has
    channels ||--o{ tickets : receives
    contacts ||--o{ tickets : opens
    teams ||--o{ tickets : owns
    users ||--o{ tickets : "assigned to"
    tickets ||--o{ ticket_messages : contains
    tickets ||--o{ ticket_activities : logs
    tickets }o--|| categories : "classified as"
    tickets }o--o{ tags : "labelled"
    tickets }o--|| sla_policies : "governed by"
    tickets ||--o| csat_responses : "rated by"
    ticket_messages ||--o{ attachments : has
    teams }o--|| business_hours : uses
    routing_rules }o--|| teams : targets
    automation_rules ||--o{ automation_runs : executes
    users ||--o{ notifications : receives
```

### Collection index

| Collection | Owner module | Purpose |
|------------|--------------|---------|
| `users` | users | Agents/managers/admins |
| `refresh_tokens` | auth | Rotating refresh-token families |
| `password_resets` | auth | One-time reset/invite tokens |
| `teams` | teams | Teams and assignment settings |
| `team_members` | teams | Membership join |
| `contacts` | contacts | Visitors and customers |
| `channels` | channels | Inboxes (web chat, email, …) |
| `tickets` | tickets | Support cases |
| `ticket_messages` | tickets | Messages and notes |
| `ticket_activities` | tickets | Timeline of changes |
| `counters` | tickets | Atomic sequences (ticket code) |
| `attachments` | files | Uploaded file metadata |
| `categories` | settings | Hierarchical classification |
| `tags` | settings | Labels |
| `custom_field_definitions` | settings | Admin-defined fields |
| `canned_responses` | settings | Reply templates |
| `business_hours` | settings | Schedules and holidays |
| `routing_rules` | routing | Condition → team/agent |
| `sla_policies` | sla | SLA targets |
| `automation_rules` | automation | Event/condition/action rules |
| `automation_runs` | automation | Execution log (TTL) |
| `notifications` | notifications | In-app notifications |
| `notification_preferences` | notifications | Per-user settings |
| `csat_responses` | reporting | Satisfaction ratings |
| `articles`, `article_categories` | knowledge-base | V3 |
| `audit_logs` | audit | Immutable audit trail |
| `app_settings` | settings | Global key/value settings (e.g. `routing.default_team_id`, `automation.max_runs_per_ticket`, retention periods) |
| `job_locks` | infrastructure | Single-runner locks for scheduled jobs |
| `domain_event_outbox` | infrastructure | Added before multi-instance (see architecture §5.1) |
| `api_tokens`, `webhook_endpoints`, `webhook_deliveries` | integrations | V3 |

> **SaaS (M5)**: when multi-tenancy is enabled ([17](17-saas-multitenancy.md)) every tenant-owned collection below gains a required `workspace_id` (first key of each index; uniqueness is per workspace), `users` becomes a global identity and its `role`, `availability` and load fields move to `workspace_members`. New collections (`workspaces`, `workspace_members`, `workspace_invitations`, `plans`, `features`, `plan_prices`, `add_on_packs`, `subscriptions`, `subscription_events`, `usage_buckets`, `usage_events`, `invoices`, `payments`, `payment_transactions`, `platform_settings`, `platform_audit_logs`, `announcements`) are specified in [17](17-saas-multitenancy.md), [18](18-billing-plans-quotas.md), [19](19-sepay-payments.md) and [20](20-platform-admin.md).

## 2. Identity & access

### 2.1 `users`

| Field | Type | Notes |
|-------|------|-------|
| `email` | string | Lowercased, unique among non-deleted |
| `password_hash` | string \| null | argon2id; null until invite is accepted |
| `full_name` | string | |
| `avatar_url` | string \| null | |
| `role` | `'admin' \| 'manager' \| 'agent'` | |
| `status` | `'invited' \| 'active' \| 'disabled'` | |
| `availability` | `'online' \| 'busy' \| 'offline'` | Presence; updated by sockets/heartbeat |
| `availability_changed_at` | Date | |
| `max_concurrent_tickets` | number | Default 5; 0 = no auto-assign |
| `open_ticket_count` | number | Maintained with `$inc`; healed by `load-reconciler` |
| `last_assigned_at` | Date \| null | Tie-breaker for `least_loaded` (idle longest wins) |
| `skills` | string[] | V3 skill routing |
| `languages` | string[] | ISO 639-1 |
| `locale` | `'vi' \| 'en'` | UI language |
| `time_zone` | string | IANA, e.g. `Asia/Ho_Chi_Minh` |
| `two_factor` | `{ is_enabled, secret_encrypted, recovery_code_hashes[] }` | V2 |
| `failed_login_count` | number | |
| `locked_until` | Date \| null | |
| `last_login_at` | Date \| null | |
| `last_seen_at` | Date \| null | |
| `deleted_at` | Date \| null | Soft delete |

Indexes: `uq_users_email` (unique, partial `{deleted_at: null}`), `idx_users_role_status`, `idx_users_availability_status` (for eligible-agent queries).

### 2.2 `refresh_tokens`

`user_id`, `family_id` (string), `token_hash` (sha256), `expires_at`, `used_at` (null until rotated), `revoked_at`, `user_agent`, `ip`.
Indexes: `uq_refresh_tokens_token_hash`, `idx_refresh_tokens_user_id`, TTL on `expires_at` (`expireAfterSeconds: 0`).
Reuse of a token with `used_at` set ⇒ revoke every token with the same `family_id`.

### 2.3 `password_resets`

`user_id`, `token_hash`, `type: 'reset' | 'invite'`, `expires_at`, `used_at`. TTL on `expires_at`; unique on `token_hash`.

## 3. Teams

### 3.1 `teams`

| Field | Type | Notes |
|-------|------|-------|
| `name` | string | Unique (case-insensitive collation) |
| `description` | string | |
| `assignment_strategy` | `'manual' \| 'round_robin' \| 'least_loaded' \| 'skill_based'` | |
| `is_sticky_assignment` | boolean | Return customer → previous agent if eligible |
| `no_agent_behavior` | `'queue' \| 'assign_anyway' \| 'fallback_team'` | |
| `fallback_team_id` | ObjectId \| null | ref → teams |
| `fallback_after_minutes` | number | Wait before re-routing to the fallback team (default 10) |
| `allow_after_hours_assignment` | boolean | Assign even when the team's business hours are closed |
| `agent_unavailable_policy` | `'keep' \| 'return_to_queue' \| 'redistribute'` | What happens to an agent's tickets when they go offline/disabled |
| `queue_notify_after_minutes` | number | After this wait the widget offers to leave an email (default 5) |
| `business_hours_id` | ObjectId \| null | ref → business_hours |
| `round_robin_cursor` | `{ last_user_id: ObjectId \| null, updated_at: Date }` | Used by round-robin strategy |
| `is_active` | boolean | |
| `deleted_at` | Date \| null | |

Indexes: `uq_teams_name`, `idx_teams_is_active`.

### 3.2 `team_members`

`team_id`, `user_id`, `role: 'member' | 'lead'`.
Indexes: `uq_team_members_team_id_user_id` (unique), `idx_team_members_user_id`.

## 4. Contacts & channels

### 4.1 `contacts`

| Field | Type | Notes |
|-------|------|-------|
| `external_id` | string \| null | ID in the host application |
| `name` | string \| null | |
| `email` | string \| null | Lowercased |
| `phone` | string \| null | E.164 when possible |
| `avatar_url` | string \| null | |
| `visitor_ids` | string[] | Browser-generated random IDs linked to this contact |
| `is_identity_verified` | boolean | HMAC verified (FR-CON-003) |
| `locale` | string \| null | |
| `custom_fields` | map | Keys from `custom_field_definitions` |
| `tag_ids` | ObjectId[] | |
| `notes` | string | Internal summary |
| `last_seen_at` | Date | |
| `last_context` | `{ page_url, referrer, user_agent, ip_hash, country, device_type }` | IP stored hashed or truncated |
| `ticket_count` | number | Denormalized |
| `last_agent_id` | ObjectId \| null | For sticky assignment |
| `is_blocked` | boolean | |
| `merged_into_contact_id` | ObjectId \| null | |
| `deleted_at` | Date \| null | |

Indexes: `idx_contacts_visitor_ids` (multikey), `uq_contacts_external_id` (unique partial, `external_id` exists), `idx_contacts_email`, text/search index on `name`, `email` (or external search later).

### 4.2 `channels`

| Field | Type | Notes |
|-------|------|-------|
| `name` | string | |
| `type` | `'web_chat' \| 'contact_form' \| 'email' \| 'zalo' \| 'facebook'` | |
| `public_token` | string | Random, used by the widget (`data-channel`) |
| `identity_secret_encrypted` | string | HMAC secret for identity verification |
| `allowed_origins` | string[] | Exact origins; `*` forbidden |
| `is_identity_verification_required` | boolean | Unsigned `identify` calls create unverified contacts (FR-CON-003) |
| `requires_consent` | boolean | Widget waits for the host's consent signal before creating a session |
| `default_team_id` | ObjectId \| null | |
| `business_hours_id` | ObjectId \| null | |
| `widget_settings` | `{ primary_color, greeting, offline_message, position, locale_default, show_agent_avatars, pre_chat_form: { is_enabled, fields[] } }` | |
| `config` | map | Adapter-specific (IMAP/SMTP settings encrypted, OA tokens encrypted) |
| `is_active` | boolean | |

Indexes: `uq_channels_public_token`, `idx_channels_type`.

## 5. Tickets

### 5.1 `tickets`

| Field | Type | Notes |
|-------|------|-------|
| `code` | string | `KC-000123`, unique, from `counters` |
| `subject` | string | Auto from first message (truncated) |
| `channel_id` | ObjectId | ref → channels |
| `channel_type` | string | Denormalized for filters |
| `contact_id` | ObjectId | ref → contacts |
| `status` | `'new' \| 'open' \| 'pending' \| 'resolved' \| 'closed'` | |
| `priority` | `'low' \| 'normal' \| 'high' \| 'urgent'` | |
| `category_id` | ObjectId \| null | |
| `tag_ids` | ObjectId[] | ≤ 20 |
| `team_id` | ObjectId \| null | |
| `assignee_id` | ObjectId \| null | |
| `assigned_at` | Date \| null | |
| `queued_at` | Date \| null | Set when waiting for an agent |
| `custom_fields` | map | |
| `source_meta` | `{ page_url, referrer, user_agent, ip_hash, country, device_type, language }` | |
| `last_message_at` | Date | Sort key for inbox |
| `last_message_preview` | string | ≤ 140 chars |
| `last_message_sender_type` | `'contact' \| 'agent' \| 'bot' \| 'system'` | |
| `last_customer_message_at` | Date \| null | |
| `message_count` | number | Public messages only |
| `unread_agent_count` | number | Customer messages not yet seen by assignee |
| `unread_contact_count` | number | |
| `first_response_at` | Date \| null | First public agent reply |
| `resolved_at` | Date \| null | |
| `closed_at` | Date \| null | |
| `sla` | `{ policy_id, first_response_due_at, resolution_due_at, status: 'none' \| 'ok' \| 'at_risk' \| 'breached' \| 'met', paused_at, paused_total_ms, next_check_at }` | See [08](08-routing-sla-automation.md) |
| `merged_into_ticket_id` | ObjectId \| null | |
| `related_ticket_id` | ObjectId \| null | Link to the closed ticket this one follows up on |
| `csat_response_id` | ObjectId \| null | |
| `follower_ids` | ObjectId[] | V3 |
| `deleted_at` | Date \| null | |

Indexes (design for the inbox and workers; verify with `explain`):

| Name | Keys | Purpose |
|------|------|---------|
| `uq_tickets_code` | `{code: 1}` unique | Lookup by code |
| `idx_tickets_assignee_id_status_last_message_at` | `{assignee_id:1, status:1, last_message_at:-1}` | "My tickets" |
| `idx_tickets_team_id_status_last_message_at` | `{team_id:1, status:1, last_message_at:-1}` | Team backlog |
| `idx_tickets_status_queued_at` | `{status:1, queued_at:1}` partial `{queued_at: {$exists:true}}` | Queue drainer (FIFO) |
| `idx_tickets_contact_id_created_at` | `{contact_id:1, created_at:-1}` | Contact history |
| `idx_tickets_sla_next_check_at` | `{'sla.next_check_at':1}` partial (open tickets) | SLA evaluator |
| `idx_tickets_category_id_created_at` | `{category_id:1, created_at:-1}` | Reports |
| `idx_tickets_tag_ids` | `{tag_ids:1}` | Tag filter |
| text/search | subject + preview | Basic search (V2); consider Atlas Search / Meilisearch later |

### 5.2 `ticket_messages`

| Field | Type | Notes |
|-------|------|-------|
| `ticket_id` | ObjectId | |
| `sender_type` | `'contact' \| 'agent' \| 'bot' \| 'system'` | |
| `sender_id` | ObjectId \| null | user or contact id |
| `type` | `'text' \| 'file' \| 'note' \| 'event'` | |
| `content` | string | Plain text / limited Markdown; max 10 000 chars |
| `content_html` | string \| null | Sanitized rendering for email replies, optional |
| `is_internal` | boolean | True for notes |
| `mention_user_ids` | ObjectId[] | |
| `attachment_ids` | ObjectId[] | |
| `client_message_id` | string \| null | Idempotency key from the client |
| `delivery_status` | `'sent' \| 'delivered' \| 'read' \| 'failed'` | |
| `delivered_at`, `read_at` | Date \| null | |
| `external_id` | string \| null | Email `Message-ID` etc. |
| `metadata` | map | Channel-specific |
| `edited_at`, `deleted_at` | Date \| null | |

Indexes: `idx_ticket_messages_ticket_id_created_at` (`{ticket_id:1, created_at:1}`), `uq_ticket_messages_ticket_id_client_message_id` (unique partial where `client_message_id` exists), `idx_ticket_messages_external_id` (sparse).

Messages are **never embedded** in tickets.

### 5.3 `ticket_activities`

`ticket_id`, `type` (`created`, `status_changed`, `priority_changed`, `assigned`, `transferred`, `category_changed`, `tag_added`, `tag_removed`, `sla_at_risk`, `sla_breached`, `merged`, `rule_applied`, `reopened`), `actor_type` (`user|contact|system|automation`), `actor_id`, `payload` (`{from, to, reason, …}`), `created_at` (no `updated_at`).
Index: `idx_ticket_activities_ticket_id_created_at`.

### 5.4 `counters`

`_id: 'ticket_code'`, `seq: number`. Increment with `findOneAndUpdate({_id}, {$inc:{seq:1}}, {upsert:true, new:true})`; code = `KC-` + zero-padded 6 digits (grows beyond 6 when needed).

### 5.5 `attachments`

`ticket_id`, `message_id`, `original_name`, `stored_name` (random UUID + extension), `mime_type` (detected), `size_bytes`, `storage_driver` (`local_disk`), `storage_path` (relative), `sha256`, `uploaded_by_type`, `uploaded_by_id`, `is_scanned`, `deleted_at`.
Indexes: `idx_attachments_ticket_id`, `idx_attachments_message_id`.

## 6. Classification & settings

| Collection | Key fields | Indexes |
|------------|------------|---------|
| `categories` | `name`, `slug`, `parent_id`, `depth` (≤ 3), `default_team_id`, `position`, `is_active` | `uq_categories_parent_id_slug`, `idx_categories_parent_id` |
| `tags` | `name`, `slug`, `color`, `is_active` | `uq_tags_slug` |
| `custom_field_definitions` | `entity: 'contact' \| 'ticket'`, `key` (snake_case), `label`, `type: 'text' \| 'number' \| 'select' \| 'multi_select' \| 'date' \| 'boolean'`, `options[]`, `is_required`, `is_required_on_resolve`, `position`, `is_active` | `uq_custom_field_definitions_entity_key` |
| `canned_responses` | `shortcut` (no spaces), `title`, `content` (with `{{variables}}`), `scope: 'global' \| 'team' \| 'personal'`, `team_id`, `owner_id`, `is_active` | `idx_canned_responses_scope_team_id`, `uq_canned_responses_scope_owner_shortcut` |
| `app_settings` | `key` (unique, dotted snake_case such as `routing.default_team_id`), `value` (validated per key by a Zod registry), `updated_by` | `uq_app_settings_key` |
| `business_hours` | `name`, `time_zone`, `weekly_schedule: [{day: 0-6, intervals: [{start: 'HH:mm', end: 'HH:mm'}]}]`, `holidays: [{date: 'YYYY-MM-DD', name}]`, `is_default` | `uq_business_hours_name` |

## 7. Routing, SLA, automation

### 7.1 `routing_rules`

`name`, `position` (evaluation order), `is_active`, `conditions: { match: 'all' | 'any', items: [{field, operator, value}] }`, `target: { team_id, assignee_id?: ObjectId, priority?: string, category_id?: ObjectId }`, `stop_on_match` (default true).
Index: `idx_routing_rules_is_active_position`.

### 7.2 `sla_policies`

`name`, `is_default`, `is_active`, `conditions` (optional, same shape as routing conditions), `targets: { low|normal|high|urgent: { first_response_minutes, resolution_minutes } }`, `business_hours_only` (boolean), `business_hours_id`, `at_risk_threshold_percent` (default 80), `pause_on_statuses: ['pending']`.
Index: `idx_sla_policies_is_active`.

### 7.3 `automation_rules` / `automation_runs`

`automation_rules`: `name`, `description`, `trigger` (event name), `conditions` (match/items), `actions: [{type, params, on_error: 'continue'|'stop'}]`, `position`, `is_active`, `run_count`, `last_run_at`.
`automation_runs`: `rule_id`, `ticket_id`, `trigger`, `status: 'success'|'partial'|'failed'|'skipped'`, `actions_result[]`, `depth`, `duration_ms`. TTL 30 days on `created_at`.
Indexes: `idx_automation_rules_trigger_is_active_position`, `idx_automation_runs_ticket_id_created_at`.

## 8. Notifications, reporting, audit

| Collection | Key fields | Indexes / TTL |
|------------|------------|---------------|
| `notifications` | `user_id`, `type` (`ticket_assigned`, `mention`, `new_message`, `sla_at_risk`, `sla_breached`, …), `ticket_id`, `payload`, `is_read`, `read_at` | `idx_notifications_user_id_is_read_created_at`; TTL 90 days |
| `notification_preferences` | `user_id`, `channels: { in_app, browser, email }` per `type` | `uq_notification_preferences_user_id` |
| `csat_responses` | `ticket_id`, `contact_id`, `agent_id`, `team_id`, `rating` (1–5), `comment`, `submitted_at` | `uq_csat_responses_ticket_id`, `idx_csat_responses_agent_id_submitted_at` |
| `audit_logs` | `actor_type`, `actor_id`, `action` (e.g. `user.role_changed`), `entity_type`, `entity_id`, `changes: {before, after}`, `ip`, `user_agent`, `request_id`, `created_at` (immutable) | `idx_audit_logs_entity_type_entity_id_created_at`, `idx_audit_logs_actor_id_created_at` |
| `job_locks` | `_id: job_name`, `locked_by`, `locked_until` | TTL optional |

## 9. Transactions, consistency and denormalization

1. **Replica set**: confirm that the managed MongoDB is a replica set (almost all managed services are). If it is standalone, avoid multi-document transactions and design each operation as an idempotent sequence of single-document atomic updates.
2. **Create ticket** (ticket + first message + counter) uses a transaction when available; otherwise: generate `code`, insert ticket, insert message, and tolerate/heal a ticket without message through the `client_message_id` idempotency key.
3. **Denormalized fields** (`last_message_*`, `message_count`, `unread_*`, `channel_type`, `users.open_ticket_count`, `contacts.ticket_count`, `tickets.sla.status`) are updated in the same use case that changes the source data, and healed by reconciliation jobs. Treat them as caches: the source of truth is `ticket_messages`/`tickets`.
4. **Assignment uses conditional atomic updates**, never read-then-write (see [08](08-routing-sla-automation.md) §3).
5. **Optimistic concurrency**: updates from the UI include the expected `version`; mismatch → `409 version_conflict`.
6. **Soft delete** (`deleted_at`) for users, teams, contacts, tickets, categories; all default queries filter `deleted_at: null` (enforced in repositories).
7. **Retention** (configurable): raw message content for closed tickets kept N months (default 24); `automation_runs` 30 days; `notifications` 90 days; anonymous contacts with no ticket for 90 days are purged; see [11-security.md](11-security.md) §8.

## 10. Migrations and indexes

- Schema evolution uses a migration tool (`migrate-mongo`) with files `YYYYMMDDHHmm-description.migration.ts` in `apps/api/migrations/`. Migrations are idempotent and run in CI against `mongodb-memory-server`.
- Mongoose `autoIndex` is **on in development, off in production**; indexes in production are created by migrations so builds can be controlled and monitored.
- Every new query pattern ships with its index and an `explain('executionStats')` check showing an index scan (no `COLLSCAN` on collections expected to exceed 10 000 documents).

## 11. Example documents

```json
// tickets
{
  "_id": "6571a1f2c3d4e5f607182930",
  "code": "KC-000123",
  "subject": "I cannot pay with my card",
  "channel_id": "6571a0aa…",
  "channel_type": "web_chat",
  "contact_id": "6571a0bb…",
  "status": "open",
  "priority": "high",
  "category_id": "6571a0cc…",
  "tag_ids": ["6571a0dd…"],
  "team_id": "6571a0ee…",
  "assignee_id": "6571a0ff…",
  "assigned_at": "2026-12-14T09:31:02.114Z",
  "custom_fields": { "order_number": "A-10293" },
  "source_meta": { "page_url": "https://shop.example.com/billing", "country": "VN", "device_type": "mobile" },
  "last_message_at": "2026-12-14T09:35:40.000Z",
  "last_message_preview": "Could you share the last 4 digits…",
  "last_message_sender_type": "agent",
  "message_count": 6,
  "unread_agent_count": 0,
  "first_response_at": "2026-12-14T09:32:10.000Z",
  "sla": {
    "policy_id": "6571a0a1…",
    "first_response_due_at": "2026-12-14T09:36:00.000Z",
    "resolution_due_at": "2026-12-14T13:31:00.000Z",
    "status": "ok",
    "paused_at": null,
    "paused_total_ms": 0,
    "next_check_at": "2026-12-14T09:36:00.000Z"
  },
  "created_at": "2026-12-14T09:31:00.000Z",
  "updated_at": "2026-12-14T09:35:40.000Z",
  "version": 4
}
```
