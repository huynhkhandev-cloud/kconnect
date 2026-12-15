# 18 — Billing: Plans, Features, Quotas & Buckets

Defines how a workspace's subscription decides **what it may use** (features), **how much** (limits and quotas) and **what it pays**. Tenancy rules are in [17-saas-multitenancy.md](17-saas-multitenancy.md); the payment channel (SePay bank transfer) is in [19-sepay-payments.md](19-sepay-payments.md); operator tools are in [20-platform-admin.md](20-platform-admin.md).

All money is **VND, integer** (no decimals), stored as `amount` in the smallest unit (đồng). Dates are UTC; billing periods are calendar-agnostic (`period_start` + interval).

## 1. Concepts

| Concept | Definition |
|---------|-----------|
| **Feature** | A catalog entry that can be granted by a plan: a boolean flag, a count limit, a size limit or a metered quota. |
| **Plan** | A named bundle of entitlements (`feature_key → value`) with one or more prices. |
| **Price** | `(plan, interval, amount)`; intervals `month` and `year` (year = 10× month by default, configurable). |
| **Subscription** | A workspace's current plan + billing state (one active per workspace). |
| **Entitlements** | The resolved, effective set of feature values for a workspace = plan values + active add-ons + admin overrides. |
| **Bucket** | A metered allowance of one resource (e.g. `tickets`, `ai_credits`, `email_sends`) with a grant amount, usage and expiry. Plans grant a **period bucket** that resets each billing period; **top-up buckets** (add-on packs or admin grants) add extra units with their own expiry. |
| **Gauge** | A resource measured as a current count/size (agents, channels, storage) and compared with a limit; it does not reset. |

> Interpretation note (D-017): "bucket" is implemented as the metered quota allowance above. Storage isolation per workspace (upload prefix / S3 bucket mapping) is covered in [17 §7](17-saas-multitenancy.md). If product intends a different meaning, only this document and `usage_buckets` change.

## 2. Feature catalog (initial)

Keys are stable `snake_case`; new features are additive (`features` collection, seeded by migration).

| Key | Type | Unit / values | Enforced at | Notes |
|-----|------|---------------|-------------|-------|
| `seats` | gauge | agents (active members) | invite/accept/enable member | Counts `workspace_members.status=active` |
| `teams` | gauge | count | create team | |
| `web_chat_channels` | gauge | count | create channel | |
| `allowed_origins_per_channel` | gauge | count | channel update | |
| `email_channel` | flag | bool | create email channel | V2 feature |
| `social_channels` | flag | bool | create Zalo/Facebook channel | V3 |
| `routing_rules` | gauge | count | create rule | `0` = manual only |
| `assignment_strategies` | flag-set | `["manual","round_robin","least_loaded","skill_based"]` | team update | |
| `sla_policies` | gauge | count | create policy | `0` = SLA off |
| `automation_rules` | gauge | count | create rule | |
| `custom_fields` | gauge | count | create definition | |
| `canned_responses` | gauge | count | create | |
| `knowledge_base` | flag | bool | KB module | V3 |
| `reports_level` | enum | `none`/`basic`/`advanced` | report routes | |
| `csat` | flag | bool | CSAT dispatch | |
| `api_access` | flag | bool | API tokens + webhooks | V3 |
| `audit_log_retention_days` | size | days | audit viewer + purge job | |
| `ticket_retention_days` | size | days | retention job | `0` = unlimited |
| `storage_mb` | gauge | MB | upload | Sum of `attachments.size` |
| `max_upload_mb` | size | MB | upload | Per file |
| `tickets_per_month` | **meter** | tickets created | create ticket (any channel) | Bucket `tickets` |
| `email_sends_per_month` | **meter** | outbound emails | mail dispatcher | Bucket `email_sends` |
| `ai_credits_per_month` | **meter** | credits | classifier, AI answers/suggestions ([21](21-ai-knowledge-contexthub.md)) | Bucket `ai_credits` |
| `ai_knowledge` | flag | bool | AI Knowledge settings, hub connection | M6 |
| `ai_suggest_replies` | flag | bool | draft replies for agents | M6 |
| `ai_auto_reply` | flag | bool | bot answers customers | M6 |
| `ai_knowledge_docs` | gauge | count | create knowledge document | M6 |
| `channel_facebook_page` | flag | bool | connect Facebook Page | M7 |
| `channel_zalo_oa` | flag | bool | connect Zalo OA | M7 |
| `social_channel_accounts` | gauge | count | connect official account | M7 |
| `channel_zalo_personal` / `channel_facebook_personal` | flag | bool | personal channels (high risk add-on) | M7 |
| `personal_channel_accounts` | gauge | count | connect personal account | M7 |
| `cdp` | flag | bool | CDP, import, segments | M7 |
| `cdp_records` | gauge | count | create customer | M7 |
| `cdp_custom_fields` / `cdp_filterable_fields` | gauge | count | create field definition | M7 |
| `import_rows_per_month` | **meter** | rows | import run | Bucket `import_rows` |
| `cdp_ai_cleaning` | flag | bool | AI repair of invalid values | Uses `ai_credits` |
| `campaigns` | flag | bool | campaign module | M7 |
| `campaign_emails_per_month` | **meter** | emails | campaign sender | Bucket `campaign_emails` |
| `campaign_zalo_per_month` / `campaign_facebook_per_month` | **meter** | messages | campaign sender | Plus pass-through cost |
| `sending_domains` | gauge | count | verify domain | M7 |
| `remove_branding` | flag | bool | widget config | Hides "Powered by KConnect" |
| `two_factor_enforcement` | flag | bool | auth policy | |
| `priority_support` | flag | bool | informational | Shown on plans page |

Value conventions in `plans.entitlements`: `true/false` (flag), integer (`gauge`/`size`/`meter`), `-1` = unlimited, array/string for sets/enums.

## 3. Data model

### `features` (platform)
`{ _id, key (unique), type: 'flag'|'gauge'|'size'|'meter'|'enum'|'set', unit?, description, is_public (shown on pricing), sort, created_at, updated_at, version }`

### `plans` (platform)
```ts
{ _id, code (unique, e.g. 'starter'), name, description, status: 'draft'|'active'|'archived',
  visibility: 'public'|'private',      // private plans are assignable only by platform admins
  trial_days: number, is_default_plan: boolean,   // exactly one plan: assigned at signup and on lapse (code 'free', price 0)
  sort,
  entitlements: Record<feature_key, boolean|number|string|string[]>,
  version, created_at, updated_at }
```
Archived plans stay valid for existing subscribers ("grandfathered"); they cannot be newly selected. **Changing an active plan's entitlements** creates a new `plan.version`; subscriptions keep `plan_version` and move only by an explicit admin "migrate subscribers" action (default: new values apply to *new* subscriptions; limit reductions never apply retroactively without notice).

### `plan_prices` (platform)
`{ plan_id, interval: 'month'|'year', currency: 'VND', amount, is_active, created_at }` — unique `(plan_id, interval)` while active; old prices are deactivated, never edited (invoices reference `price_id`).

### `add_on_packs` (platform)
`{ code, name, bucket_key: 'tickets'|'email_sends'|'ai_credits', quantity, price_amount, validity_days (e.g. 90), is_active }`

### `subscriptions` (tenant)
```ts
{ _id, workspace_id, plan_id, plan_version, price_id, interval,
  status: 'active'|'trialing'|'past_due'|'suspended',
  current_period_start, current_period_end?,   // null on the Free plan (no period)
  trial_ends_at?, cancel_at_period_end: boolean, cancelled_at?,
  pending_change?: { plan_id, price_id, interval, effective_at },   // scheduled downgrade/interval change
  entitlement_overrides: Record<feature_key, value>,                // platform-admin grants (audited, optional expires_at)
  override_expires_at?: Date,
  last_invoice_id?, grace_ends_at?, dunning_step: number,
  created_at, updated_at, version }
```
Unique `(workspace_id)` for non-cancelled history = one live row; history in `subscription_events` (append-only: `activated`, `renewed`, `upgraded`, `downgraded_scheduled`, `payment_failed`, `suspended`, `reactivated`, `cancelled`, `override_set`).

### `usage_buckets` (tenant)
```ts
{ _id, workspace_id, bucket_key, source: 'plan'|'addon'|'grant',
  source_ref?: ObjectId,               // add_on order / admin grant id
  granted: number, used: number,       // used never exceeds granted for hard limits
  period_start?, period_end?,          // plan buckets: current period
  expires_at?: Date,                   // add-on/grant expiry; null = never
  created_at, updated_at, version }
```
Indexes: `{workspace_id, bucket_key, expires_at}`; unique `{workspace_id, bucket_key, source:'plan', period_start}` (one plan bucket per period).

### `usage_events` (tenant, TTL 120 days)
Append-only ledger for audit and disputes: `{ workspace_id, bucket_key, amount, bucket_id, idempotency_key (unique per workspace), ref_type, ref_id, created_at }`.

### `invoices`, `payments`
Defined in [19](19-sepay-payments.md) §4.

## 4. Subscription lifecycle

```mermaid
sequenceDiagram
    participant U as Workspace owner
    participant API as KConnect API
    participant S as SePay
    U->>API: Select plan + interval (checkout)
    API->>API: Create invoice (status open, payment_code)
    API-->>U: Invoice + VietQR (amount, content=payment_code)
    U->>S: Bank transfer
    S->>API: Webhook (transaction)
    API->>API: Match invoice, record payment
    API->>API: Activate/renew subscription, grant buckets
    API-->>U: Realtime + email: "Subscription active"
```

| Operation | Rule |
|-----------|------|
| **Signup → Free** | Every new workspace gets the plan flagged `is_default_plan` (code `free`, price 0) with subscription `status='active'`, no period end, no invoice. Free is permanent; its limits are enforced like any plan. Upgrading is the only way to more capacity. |
| **Optional paid trial** (P1) | A workspace on Free may start **one** time-boxed trial of a paid plan (`trial_days`, default 14, no payment needed): `status='trialing'`, entitlements of the trial target plan, reminders at D−3 and D0. At end without payment it returns to Free (same lock-not-delete rules as [17 §5](17-saas-multitenancy.md)). One trial per workspace. |
| **First purchase / renewal** | Invoice for the next period is created `renewal_invoice_lead_days` (default 7) before `current_period_end`; payment extends the period from `max(now, current_period_end)` by the interval. |
| **Upgrade** (higher price or interval upgrade) | Immediate. Proration invoice: `credit = unused_days / period_days × old_price`, `charge = new_price`, `amount_due = max(0, charge − credit)` rounded up to 1,000 VND. Period restarts at payment time with the new plan. |
| **Downgrade** | Scheduled to period end (`pending_change`). Pre-check: current gauges must fit the new plan; if not, response lists blockers (`seats 12 > 5`) and the owner must reduce first. No refund. |
| **Cancel** | `cancel_at_period_end=true`; paid plan stays until the end, then the workspace returns to Free (`subscription_events: cancelled`). Resubscribing any time restores locked resources. |
| **Interval change** (month ↔ year) | Treated like upgrade (month→year) or scheduled change (year→month). |
| **Past due / grace** | `grace_days` default 7 after `current_period_end`; status `past_due` (full paid-plan use). Then **auto-downgrade to Free**: the paid subscription ends (`subscription_events: downgraded_to_free`), over-limit resources are locked not deleted ([17 §5](17-saas-multitenancy.md)). Dunning emails at D−7, D−3, D−1, D+1, D+3, D+7. |
| **Reactivation** | Payment of the outstanding or a new invoice → paid plan active immediately (period starts at payment time if the old period fully lapsed); locked resources are restored automatically. |
| **Refunds / credits** | Manual by platform admin: record a credit note (`invoices.kind='credit_note'`) and optionally a manual bank refund recorded as `payments.direction='out'`; never automatic. |
| **Coupons** (P2) | `coupons` with percent/fixed discount, `max_redemptions`, `valid_until`, plan restriction; applied at invoice creation, immutable afterwards. |

Rounding, tax: prices are **tax-inclusive** by default (`app_settings.vat_mode = inclusive|exclusive`, `vat_rate` default 8/10 % configurable). VAT e-invoice issuance is **out of scope**; invoices are internal receipts with company details (`billing_profile`) so finance can issue legal e-invoices externally. Open question Q10.

## 5. Entitlement resolution

```
effective(feature) = override(subscription, not expired)
                  ?? add-on contributions (meters only)
                  ?? plan.entitlements[feature]
                  ?? feature.default (usually false / 0)
```
During `suspended` the effective plan is the **`restricted` pseudo-plan** (read-only; all creation limits 0) while historical data remains visible. Lapsed paid subscriptions resolve to the Free plan, never to `restricted`.

### 5.1 `EntitlementService` (application port)

```ts
interface EntitlementService {
  get(workspaceId): Promise<Entitlements>;                       // cached, ≤60 s, invalidated by events
  assertFeature(key): void;                                      // throws FeatureNotInPlan (402)
  assertWithinLimit(key, { delta = 1 }): Promise<void>;          // gauges, counts current value from DB
  consume(bucket, amount, { idempotencyKey, refType, refId }): Promise<ConsumeResult>;
  refund(bucket, amount, { idempotencyKey }): Promise<void>;     // e.g. ticket creation rolled back
  usage(): Promise<UsageSummary>;                                // for dashboard & API
}
```

Decorators for controllers/use cases: `@RequiresFeature('email_channel')`, `@EnforceLimit('teams')`, `@ConsumesQuota('tickets')`. Use cases call the service explicitly where a decorator is awkward (e.g. inbound email, socket events). **No module calls plan names or compares plan codes**: only feature keys.

### 5.2 Atomic consumption of buckets

Meters are consumed with atomic conditional updates (no read-modify-write):

1. Candidate buckets: `{ workspace_id, bucket_key, $expr: { $lt: ['$used', '$granted'] }, $or: [ {expires_at: null}, {expires_at: {$gt: now}} ], period_end: {$or: [null, > now]} }`, sorted: **plan bucket first**, then add-ons/grants by earliest `expires_at`.
2. `findOneAndUpdate(candidate, { $inc: { used: amount } })` guarded by `$expr: { $lte: [{ $add: ['$used', amount] }, '$granted'] }`. If the first bucket cannot satisfy the amount, split across buckets (loop, each step atomic) and record each in `usage_events`.
3. If nothing satisfies → `QuotaExceeded` (HTTP 402 `quota_exceeded`).
4. `idempotency_key` unique per workspace in `usage_events` makes retries safe (duplicate key = already consumed → success).
5. **Soft meters** (feature flag `overage_policy: 'allow_and_flag'`) never block: they record usage over the grant and surface it in the dashboard (used for AI credits in trial, for example). Default is `block`.
6. Reset: a scheduled job (`PeriodRolloverJob`, every 5 min, locked) creates the next period's plan bucket when a paid period starts; unused plan units **do not roll over**; unexpired top-ups remain.
7. Reconciler: nightly recomputes gauges and compares `usage_buckets.used` with `usage_events` sum; logs drift, never silently changes billing data.

### 5.3 Enforcement points (initial)

| Resource | Where | Behaviour on limit |
|----------|-------|--------------------|
| Seats | `AcceptInvitationUseCase`, `EnableMemberUseCase`, `CreateMemberUseCase` | `402 limit_reached` with `{ feature:'seats', limit, current }` |
| Teams / channels / rules / fields | Create use cases | same |
| Tickets per month | `CreateTicketUseCase` (all channels) | Widget shows the offline form and the ticket is **not** created; admins get a `quota.exhausted` notification; email inbound is parked in a quarantine queue for 7 days |
| Email sends | Mail dispatcher | Marked `skipped_quota`, retried after top-up |
| Storage | Upload endpoint | `413`-like `402 limit_reached storage_mb` |
| Feature flags | Controllers with `@RequiresFeature` | `402 feature_not_in_plan` with `required_plan_hint` |

Warnings: `quota.warning` at 80 % and `quota.exhausted` at 100 % (in-app + email to owner/admins, once per period per level).

### 5.4 API error shape

```json
{ "error": { "code": "quota_exceeded", "message": "Monthly ticket quota used up",
  "details": { "feature": "tickets_per_month", "limit": 1000, "used": 1000, "resets_at": "2027-01-05T00:00:00Z",
               "upgrade_url": "/settings/billing/plans" } },
  "request_id": "…" }
```
Codes: `feature_not_in_plan`, `limit_reached`, `quota_exceeded`, `workspace_suspended`, `subscription_required`.

## 6. Example plan matrix (illustrative — final numbers set by product)

| Feature | **Free** (default at signup) | Starter | Business | Enterprise |
|---------|:-:|:-:|:-:|:-:|
| Price / month (VND) | 0 | 299,000 | 899,000 | custom (private) |
| Seats | 2 | 5 | 15 | custom |
| Web chat channels | 1 | 1 | 5 | custom |
| Tickets / month | 100 | 500 | 3,000 | custom |
| Email channel | ❌ | ❌ | ✅ | ✅ |
| Routing rules / SLA / automation | 0 / 0 / 0 (manual assignment) | 3 / 1 / 0 | ✅ | ✅ |
| Reports | none | basic | advanced | advanced |
| API + webhooks | ❌ | ❌ | ✅ | ✅ |
| Storage | 500 MB | 2 GB | 20 GB | custom |
| Retention | 30 d | 180 d | 2 y | custom |
| Remove branding | ❌ | ❌ | ✅ | ✅ |

Top-up examples: "+1,000 tickets" (90 days), "+5,000 AI credits" (90 days).

## 7. Customer-facing billing UI (dashboard)

`Settings → Billing`: current plan card, usage meters (progress + reset date), plan comparison/checkout, invoices table (download PDF receipt), payment instructions with VietQR, billing profile form, cancel/resubscribe, add-on packs. Owner and `admin` only; `manager`/`agent` see usage banners but not billing. Specification in [10-dashboard.md](10-dashboard.md) §Billing.

## 8. Events (domain)

`subscription.trial_started`, `subscription.activated`, `subscription.renewed`, `subscription.upgraded`, `subscription.downgrade_scheduled`, `subscription.past_due`, `subscription.cancel_scheduled`, `subscription.cancelled`, `workspace.suspended`, `workspace.reactivated`, `quota.warning`, `quota.exhausted`, `invoice.created`, `invoice.paid`, `invoice.overdue`, `entitlements.changed` (invalidates cache and pushes a realtime `entitlements.updated` to agents).

## 9. Testing requirements

- Pure functions with golden tests: proration, period extension, grace dates, rounding, unlimited (`-1`) handling.
- Concurrency: 50 parallel `consume` against `granted=10` → exactly 10 succeed (T-BIL-01); split across plan + top-up; idempotent retry (T-BIL-02).
- State machine tests for every transition in [17 §5](17-saas-multitenancy.md) with a fake clock.
- Downgrade blocker test (gauges exceed new plan).
- Entitlement cache invalidation on `entitlements.changed`.
- Feature-matrix test: every `@RequiresFeature` route returns `402` on a plan without the feature and passes with it.

## 10. Requirement IDs

`FR-PLN-*`, `FR-SUB-*`, `FR-QTA-*`, `FR-INV-*` in [02-requirements.md](02-requirements.md) §1.13.
