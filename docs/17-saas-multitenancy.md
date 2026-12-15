# 17 — SaaS: Workspaces & Multi-Tenancy

This document turns KConnect from a single-organization system into a multi-tenant SaaS. It supersedes [D-004](16-decisions.md) (see D-016). Billing, plans and quotas are in [18-billing-plans-quotas.md](18-billing-plans-quotas.md); payments in [19-sepay-payments.md](19-sepay-payments.md); the platform admin console in [20-platform-admin.md](20-platform-admin.md).

## 1. Vocabulary

| Term | Meaning |
|------|---------|
| **Workspace** | A customer organization (tenant). Owns channels, teams, tickets, contacts, rules, settings, uploads and one subscription. |
| **Member** | A user's membership in a workspace with a workspace role (`owner`, `admin`, `manager`, `agent`). |
| **Platform admin** | KConnect staff with `users.platform_role = "super_admin"`. Manages every workspace, plan and payment. Not a workspace role. |
| **Platform scope** | Collections/endpoints that are not tenant-owned (plans, platform settings, payment transactions). |
| **Tenant scope** | Everything else; every document carries `workspace_id`. |

> Not to be confused with the *project-management* workspace used by our task tracker.

## 2. Tenancy model (decision D-016)

**Pooled model**: one MongoDB database, one set of collections, `workspace_id` on every tenant-owned document. Rejected: database-per-tenant (operational cost on managed Mongo, migrations ×N) and collection-per-tenant (index/connection explosion). A premium "dedicated database" tier stays possible later because all access goes through repositories that receive a tenant context.

Rules:

1. Every tenant-owned collection has `workspace_id: ObjectId` (required, indexed as the **first** key of every compound index).
2. Tenant context is resolved once per request/socket/job and held in `AsyncLocalStorage` (`TenantContext`). Code never passes `workspace_id` from client input.
3. Repositories extend `TenantScopedRepository`; it injects `workspace_id` into every filter, update and insert and refuses calls without a context (throws `tenant_context_missing`). A Mongoose plugin enforces the same for direct model use and aggregations (`$match` is prepended).
4. Cross-tenant access is only possible through explicit `PlatformScope.run(reason, fn)` used by the admin console, always audited.
5. Uniqueness is per workspace: `(workspace_id, email-in-members)`, `(workspace_id, code)` for ticket codes, `(workspace_id, slug)` for teams/tags, etc. Only `workspaces.slug` and `users.email` are globally unique.
6. Counters (`ticket_code` sequence), job locks, Redis keys and socket rooms are namespaced by workspace.

### 2.1 Tenant-owned vs platform collections

| Scope | Collections |
|-------|-------------|
| Tenant (`workspace_id` required) | `teams`, `team_members`, `contacts`, `channels`, `tickets`, `ticket_messages`, `ticket_activities`, `attachments`, `categories`, `tags`, `custom_field_definitions`, `routing_rules`, `automation_rules`, `automation_runs`, `sla_policies`, `business_hours`, `canned_responses`, `notifications`, `audit_logs`, `csat_responses`, `saved_views`, `api_tokens`, `webhook_endpoints`, `articles`, `app_settings` (per workspace), `usage_counters`, `invoices`, `subscriptions`, `workspace_members`, `workspace_invitations` |
| Platform (no `workspace_id`) | `users` (global identity), `workspaces`, `plans`, `plan_features`, `plan_prices`, `add_on_packs`, `coupons`, `payment_transactions`, `platform_settings`, `platform_audit_logs`, `job_locks`, `refresh_tokens` (carry `workspace_id` of the active session) |

`users` becomes a global identity (email + password + profile). Role and presence are per membership.

## 3. Data model additions

### `workspaces`
```ts
{
  _id, name, slug,                       // slug: globally unique, [a-z0-9-]{3,40}, reserved words blocked
  status: 'active'|'trialing'|'past_due'|'suspended'|'deleted',   // new workspaces start 'active' on the Free plan
  owner_user_id: ref → users,
  plan_id: ref → plans, subscription_id: ref → subscriptions,   // denormalized current state
  locale: 'vi'|'en', time_zone: string,
  billing_profile: { company_name?, tax_code?, address?, invoice_email? },
  storage_prefix: string,                // uploads/<workspace_id>/…
  suspended_reason?: string, suspended_at?, deleted_at?, purge_after?,
  settings_version: number,
  created_at, updated_at, version
}
```
Indexes: `{slug:1}` unique; `{status:1, updated_at:-1}`; `{owner_user_id:1}`.

### `workspace_members`
```ts
{ _id, workspace_id, user_id, role: 'owner'|'admin'|'manager'|'agent',
  status: 'active'|'disabled', presence, max_concurrent_tickets, skills[], languages[],
  open_ticket_count, last_assigned_at, created_at, updated_at, version }
```
Unique `(workspace_id, user_id)`. Presence/load/skills move here from `users` (they are per workspace). Exactly one `owner` per workspace; ownership transfer is an explicit flow.

### `workspace_invitations`
`{ workspace_id, email, role, token_hash, expires_at, invited_by, accepted_at? }` — unique `(workspace_id, email)` while pending; expires in 48 h.

### `users` changes
Add `platform_role?: 'super_admin'|'support'`, `default_workspace_id?`; remove `role`, `presence`, load fields (moved to `workspace_members`). Existing columns `team_members.user_id` keep pointing to `users`, plus `workspace_id`.

## 4. Authentication and context resolution

- Login authenticates the **user**, then returns the list of workspaces (`GET /me/workspaces`). The access token carries `sub`, `wid` (active workspace id), `wrole`, and `pr` (platform role) only when set.
- **Switching workspace** = `POST /auth/switch-workspace {workspace_id}` → new access token (and refresh family bound to that workspace). The dashboard exposes a workspace switcher.
- `TenantGuard` runs after `JwtAuthGuard`: loads the membership, rejects `disabled` members, rejects workspaces in `deleted`; `suspended` workspaces only allow read-only billing/export routes (see §6).
- Super admin acting inside a workspace uses **support mode** ([20](20-platform-admin.md) §4): token has `wid` plus `impersonated_by`; every write is audited with both identities.
- Sockets: `/agent` handshake verifies the token, joins rooms `ws:<wid>:user:<id>`, `ws:<wid>:team:<id>`, `ws:<wid>:ticket:<id>`. `/widget` resolves the workspace from the **channel public token**, never from client-supplied ids.
- Widget/public endpoints resolve tenant from `channels.public_token` (unique across platform) and apply the workspace's entitlements (e.g. suspended workspace → widget shows offline form disabled message).

## 5. Lifecycle

Every new workspace starts on the **Free plan** (D-018): `status = active`, no payment, no expiry. Paid plans are reached by an upgrade payment. A lapsed paid subscription **falls back to Free** instead of being suspended; `suspended` is reserved for abuse, chargeback-style disputes and admin action.

```mermaid
stateDiagram-v2
    [*] --> active_free: signup (Free plan)
    active_free --> active_paid: first payment confirmed (upgrade)
    active_free --> trialing: optional paid-plan trial (P1)
    trialing --> active_paid: payment confirmed
    trialing --> active_free: trial ended unpaid
    active_paid --> past_due: renewal invoice overdue
    past_due --> active_paid: payment confirmed
    past_due --> active_free: grace period ended (auto-downgrade)
    active_paid --> cancel_scheduled: owner cancels
    cancel_scheduled --> active_free: period end
    active_free --> suspended: admin/abuse action
    active_paid --> suspended: admin/abuse action
    suspended --> active_free: admin unsuspends (plan re-evaluated)
    active_free --> deleted: owner/admin deletes (after purge_after)
    deleted --> [*]
```

`workspaces.status` values: `active` (Free or paid; the plan is in `plan_id`), `trialing` (optional paid-plan trial), `past_due`, `suspended`, `deleted`.

| Transition | Behaviour |
|------------|-----------|
| Signup | Self-serve: email, password, workspace name → creates user, workspace (`active`, **Free plan**), owner membership, default team and web-chat channel, seed settings. Email verification required before inviting others or enabling the widget on a public origin. Anti-abuse: disposable-email block list, one Free workspace limit per user (configurable, default 3), rate limits per IP. |
| Upgrade | Owner picks a paid plan → invoice + SePay QR ([19](19-sepay-payments.md)); on payment the plan switches immediately and the paid period starts. |
| Past due | Paid period ended without payment: banner for owner/admins, email reminders (D-7, D-3, D-1, D+1, D+3, D+7). Product keeps working with the paid plan during the grace period (default 7 days). |
| Auto-downgrade to Free | After grace, the subscription ends and the workspace is on Free. **Nothing is deleted.** Resources over the Free limits are *locked, not removed*: extra members are set `disabled_by_plan` (oldest-created kept, owner always kept), extra channels/teams/rules become inactive (read-only), over-quota storage blocks new uploads. Upgrading again restores them automatically. The owner gets a "what changed" summary and can choose which members/channels to keep within 7 days before the lock is applied. |
| Cancel | `cancel_at_period_end` → same downgrade at period end. |
| Suspended | Used for abuse/dispute only, set by a platform admin with reason: agents can log in and see a notice; widget answers offline; inbound email paused (queued up to 7 days); read-only export and billing remain; **no data deletion**. |
| Deleted | Owner (typing the slug) or platform admin schedules deletion; after `purge_after` (30 days) the purge job removes tenant data, uploads and counters in batches and writes a `platform_audit_logs` entry. Irreversible. Inactive Free workspaces (no login for 12 months) get warning emails then are archived, never silently deleted. |

## 6. Enforcement matrix by workspace status

| Capability | active (Free or paid) | trialing | past_due | suspended |
|------------|:-:|:-:|:-:|:-:|
| Widget online chat | ✅ (within plan) | ✅ | ✅ | ❌ (offline notice) |
| Agents use inbox | ✅ | ✅ | ✅ | read-only |
| Create tickets via API/email | ✅ (within quota) | ✅ | ✅ | ❌ |
| Invite members | ✅ (within seats) | ✅ | ❌ | ❌ |
| Billing pages, invoices, pay | ✅ | ✅ | ✅ | ✅ |
| Data export | ✅ | ✅ | ✅ | ✅ |

Plan limits (Free included) are applied by the `EntitlementService` ([18](18-billing-plans-quotas.md)); workspace status only gates the states above. Implemented by `WorkspaceStatusGuard` + `EntitlementService`, never by scattered `if` checks.

## 7. Storage, uploads and "buckets"

Uploads are namespaced `UPLOAD_DIR/<workspace_id>/<yyyy>/<mm>/<uuid>`; the authorized download endpoint checks the file's `workspace_id` against the caller. `StorageService` takes the tenant from context and tracks `storage_bytes` in the workspace's usage counters (see "bucket" semantics in [18 §3](18-billing-plans-quotas.md)). When we move to S3/MinIO ([14 §10](14-deployment.md)) the key prefix is `ws/<workspace_id>/…` and an optional bucket-per-tier mapping can be configured per plan.

## 8. Migration from the single-tenant MVP

1. Create `workspaces` document "default" (slug from `DEFAULT_WORKSPACE_SLUG`), status `active`, plan `internal`.
2. Backfill `workspace_id` on every tenant collection (batched `updateMany`, idempotent, resumable) and create `workspace_members` from existing `users.role/presence/load`.
3. Replace indexes with `workspace_id`-prefixed versions (create new → verify with `explain` → drop old).
4. Deploy code that requires tenant context behind `FEATURE_MULTI_TENANT=false` (single default workspace resolved implicitly) → flip to `true` after verification.
5. Rollback: flag off + keep old indexes until the next release.
Migration scripts live in `apps/api/migrations/` and are covered by tests using the in-memory replica set.

## 9. Isolation testing (mandatory)

- **Contract test** per repository: with workspace A context, documents of B are never returned/updated/deleted, including `aggregate`, `bulkWrite`, `countDocuments`.
- **Table-driven API test** hits every route with a token of workspace A against ids of workspace B → expects `404` (never `403`, to avoid id enumeration).
- Socket test: agent of A never receives events of B; widget token of channel A cannot join B rooms.
- Lint rule: no `Model` import outside `infrastructure/persistence`; no raw `connection.collection()`.
- Fuzz: random `workspace_id` in body/query is ignored.

## 10. Requirement IDs

See `FR-TEN-*`, `FR-WSP-*` in [02-requirements.md](02-requirements.md) §1.13 and the SaaS milestone in [15-roadmap.md](15-roadmap.md) (M5).
