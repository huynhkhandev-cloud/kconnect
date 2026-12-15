# 20 — Platform Admin Console

The platform admin console is how KConnect staff operate the SaaS: manage workspaces, plans, subscriptions, payments, users and global settings, and **step into any workspace to manage every existing feature** (tickets, teams, channels, routing, SLA, automation, settings…) on the customer's behalf. It is separate from the per-workspace Settings area ([10-dashboard.md](10-dashboard.md)).

Related: tenancy [17](17-saas-multitenancy.md), billing [18](18-billing-plans-quotas.md), payments [19](19-sepay-payments.md), security [11](11-security.md).

## 1. Platform roles

Stored as `users.platform_role`; independent of workspace roles. A user may be both a platform admin and a normal workspace member.

| Role | Intent |
|------|--------|
| `super_admin` | Full control of the platform, including support mode with write access, plan/price changes, settings and deleting workspaces. At least 2 accounts recommended; last one cannot be demoted. |
| `finance` | Invoices, payments, reconciliation, refunds, plans' price view. No access to tenant content (tickets/messages). |
| `support` | Read workspace overview, usage, members; support mode **read-only by default**, write only with a time-boxed elevation approved by the system policy; no billing writes. |

### Permission matrix

| Capability | super_admin | finance | support |
|------------|:-:|:-:|:-:|
| View platform dashboard & workspaces list | ✅ | ✅ | ✅ |
| Workspace actions: suspend/unsuspend, extend trial, change owner | ✅ | ❌ | ❌ |
| Change a workspace's plan / overrides / grant bucket | ✅ | ✅ (billing only) | ❌ |
| Plans, features, prices, add-on packs CRUD | ✅ | view | view |
| Invoices & payments: view | ✅ | ✅ | view (own-case) |
| Manual match / void / mark-paid / credit note / refund record | ✅ | ✅ | ❌ |
| Global users: search, disable, force logout, reset 2FA | ✅ | ❌ | ✅ (no 2FA reset) |
| Platform settings, announcements, kill switches | ✅ | ❌ | ❌ |
| Support mode (enter a workspace) — read | ✅ | ❌ | ✅ |
| Support mode — write (elevated) | ✅ | ❌ | ✅ with elevation |
| Schedule workspace deletion / purge | ✅ | ❌ | ❌ |
| Platform audit log | ✅ | own scope | own actions |

## 2. Access and hardening

- Separate route prefix `/admin/*` (API) and `/admin` (dashboard) guarded by `PlatformGuard` (checks `pr` claim **and** re-reads `users.platform_role`; the token claim alone is not trusted).
- **2FA is mandatory** for every platform role (FR-AUTH-007 enforced), shorter sessions (access 10 min, refresh 8 h, no "remember me"), optional IP allow-list (`PLATFORM_ADMIN_IP_ALLOWLIST`).
- Platform sessions can never be created through the public signup or invitation flows; roles are granted by a CLI/seed command (`npm run admin:grant -- --email … --role super_admin`) or by another `super_admin`, always audited.
- Step-up re-authentication (password + TOTP within the last 5 minutes) before destructive actions: delete/purge workspace, change owner, refund record, change platform settings, grant `super_admin`.
- Rate limits and anomaly alerts on `/admin/*` (many workspace switches, bulk exports).
- Every admin read of tenant content in support mode is logged (workspace, resource type, count) — not only writes.

## 3. Feature areas

### 3.1 Platform dashboard
KPIs: workspaces by plan and status (free/paid/trialing/past_due/suspended), new signups (7/30 d), **Free→paid conversion**, **MRR** (active monthly + yearly/12), ARR, churn (cancelled this month), overdue invoices (count, amount), unmatched payments, top workspaces by usage, quota exhaustions, queue/job health, API error rate. Computed from `subscriptions`, `invoices`, `usage_buckets` and cached (5 min); export CSV.

### 3.2 Workspaces
- List/search (name, slug, owner email, status, plan, created, last activity, usage %), saved filters, CSV export.
- Detail tabs: Overview · Members · Subscription & invoices · Usage & quotas · Channels/Teams snapshot · Audit (tenant + platform) · Danger zone.
- Actions: suspend/unsuspend (reason required, owner notified), extend trial (days, reason), change plan (immediate, no invoice or with invoice), set/clear **entitlement overrides** (with expiry), **grant bucket units** (reason, expiry), change owner, resend owner invitation, export workspace data (zip, async), schedule deletion / cancel deletion.
- Safety: every action asks for a reason (stored in audit), previews its effect ("will suspend widget for 3 channels"), and is reversible unless noted.

### 3.3 Plans, features, prices, add-ons
CRUD with draft → active → archived, plan comparison matrix editor, per-feature value editor with validation by feature type ([18 §2](18-billing-plans-quotas.md)), version history with diff, "migrate subscribers" action with dry run (list of affected workspaces and any that would exceed new limits), price creation (old price deactivated), add-on packs and coupons (P2). Publishing validates that exactly one `is_default_plan` (Free) exists, the `restricted` pseudo-plan exists, and every feature key has a value. The Free plan cannot be archived while it is the default.

### 3.4 Subscriptions, invoices and payments
Subscriptions table with state, next renewal, dunning step; invoice detail with lines, payments, linked bank transaction(s); the **transactions inbox** and **unmatched queue** from [19 §7](19-sepay-payments.md); manual mark-paid, void, regenerate code, credit note, refund record; daily reconciliation report; dunning controls (pause dunning for a workspace, resend reminder).

### 3.5 Global users
Search across workspaces by email/name/id; view memberships and last login; disable/enable identity (all sessions revoked), force logout, trigger password reset email, reset 2FA (super_admin only, step-up), see invitations. Platform staff cannot read password hashes, refresh tokens, TOTP secrets or identity secrets — those fields never leave the API.

### 3.6 Platform settings and communication
`platform_settings` (typed, versioned, audited): signup mode (`open` / `invite_only` / `closed`), default signup plan (Free), optional paid-trial plan and days, max Free workspaces per user, grace days, renewal lead days, reserved slugs, disposable-email block list toggle, VAT mode/rate, receiving bank account display text, support email, maintenance mode (banner + read-only toggle), **global kill switches** (e.g. `FEATURE_EMAIL_CHANNEL`, `FEATURE_SIGNUP`, `FEATURE_SEPAY_CHECKOUT`). Announcements: banner messages targeted to all or by plan/status with start/end dates.

### 3.7 Audit
`platform_audit_logs` (append-only, no update/delete API, retention ≥ 24 months): `actor_user_id`, `platform_role`, `action`, `target_type/id`, `workspace_id?`, `reason`, `before/after` (secrets redacted), `ip`, `user_agent`, `request_id`, `impersonation_session_id?`. Viewer with filters and CSV export (super_admin); finance/support see their own scope.

## 4. Support mode (managing all existing features)

Support mode lets platform staff use the **normal dashboard of a customer workspace** with the permissions of that workspace's `admin`, so every current feature (inbox, tickets, teams, channels, routing, SLA, automation, canned responses, reports, settings) is manageable without duplicating screens in the console.

1. From workspace detail → **Enter support mode** → pick a reason (required text + optional ticket reference) and mode (`read_only` default, `elevated` for writes; `support` role needs a second confirmation and elevation expires in 30 min, `super_admin` 60 min).
2. API issues a support token: `sub` = staff user, `wid` = target workspace, `wrole = 'admin'` (or `'viewer'` in read-only), `impersonated_by`, `sm` (support-mode session id), short expiry (≤ 60 min, no refresh, extendable by re-confirming).
3. Dashboard shows a persistent top banner ("Support mode — Workspace X — read-only/elevated — ends in 42:10 — Exit") and tints the UI; all outgoing messages sent from the inbox are blocked in `read_only`, and in `elevated` are signed as "KConnect Support" (never as an agent identity), unless explicitly permitted by workspace setting `allow_support_to_reply`.
4. Allowed: everything a workspace admin can do **except** the blocked list: view/rotate secrets (identity secret, API tokens, SMTP/IMAP passwords, webhook secrets), change owner, delete workspace, change billing profile/payment actions on behalf of the customer, read private personal notes of agents (`visibility=private`).
5. Audit: each request in support mode writes a platform audit entry and tenant `audit_logs` entry with `actor_type='platform'`, visible to the workspace owner under Settings → Audit ("KConnect support accessed your workspace" with reason, time, actions).
6. Policy: workspace owners can see a notification at session start (setting `notify_owner_on_support_access`, default **on** for `elevated`, off for `read_only` metadata views); enterprise workspaces can require owner approval before elevated access (`support_access_requires_approval`).
7. Sockets: support mode joins the workspace rooms with a `support` flag; presence of staff is never counted as an agent for routing/availability.

### 4.1 Cross-workspace read helpers (no impersonation needed)
`GET /admin/search?q=` resolves ticket codes (`KC-102345`), contact emails, channel tokens and invoice/payment codes to their workspace (minimal fields only: workspace, resource id, status) so staff can jump into support mode quickly. Content (messages) is **never** returned by this endpoint.

## 5. API surface (summary; full shapes follow [06-api-reference.md](06-api-reference.md))

| Area | Endpoints |
|------|-----------|
| Dashboard | `GET /admin/dashboard/summary` |
| Workspaces | `GET /admin/workspaces`, `GET /admin/workspaces/{id}`, `POST /admin/workspaces/{id}/suspend|unsuspend|extend-trial|change-plan|change-owner|schedule-deletion|cancel-deletion|export`, `PUT /admin/workspaces/{id}/overrides`, `POST /admin/workspaces/{id}/grants` |
| Support mode | `POST /admin/workspaces/{id}/support-sessions`, `DELETE /admin/support-sessions/{id}`, `POST /admin/support-sessions/{id}/extend` |
| Plans | `GET/POST /admin/features`, `GET/POST/PUT /admin/plans`, `POST /admin/plans/{id}/publish|archive|migrate-subscribers`, `POST /admin/plans/{id}/prices`, `GET/POST/PUT /admin/add-on-packs` |
| Billing | `GET /admin/subscriptions`, `GET /admin/invoices`, `POST /admin/invoices/{id}/void|regenerate-code|mark-paid|credit-note`, `GET /admin/payment-transactions`, `POST /admin/payment-transactions/{id}/assign|ignore|credit`, `GET /admin/reconciliation/daily` |
| Users | `GET /admin/users`, `POST /admin/users/{id}/disable|enable|force-logout|reset-password|reset-2fa` |
| Settings | `GET/PUT /admin/platform-settings`, `GET/POST/PUT/DELETE /admin/announcements` |
| Audit | `GET /admin/audit-logs`, `GET /admin/audit-logs/export` |
| Search | `GET /admin/search` |

All state-changing admin endpoints require a `reason` field (≥ 10 chars) and the optional `Idempotency-Key` header; bulk endpoints cap at 100 items.

## 6. Dashboard (Next.js) structure

```
/admin
  /dashboard                 KPIs
  /workspaces                list → /[id] (tabs)
  /plans                     catalog, matrix editor, versions
  /billing/subscriptions
  /billing/invoices
  /billing/transactions      inbox + unmatched queue
  /billing/reconciliation
  /users
  /settings                  platform settings, kill switches
  /announcements
  /audit
```
Design: dense, table-first, keyboard friendly; destructive actions use a confirm dialog with typed slug; environment badge (staging/production) always visible; light/dark parity; accessible tables (sortable headers announced, focus management in dialogs). Components reuse the design system tokens from `apps/dashboard`.

## 7. Testing

- Permission matrix test: every `/admin/*` route × each platform role × non-platform user (expects 404 for non-staff to avoid disclosure, 403 for staff lacking the permission).
- Support-mode tests: read-only blocks writes; blocked-secret fields never serialized; token expiry; audit entries exist in both logs; staff never counted as an online agent.
- Step-up auth required for the destructive list.
- Plan-migration dry run correctness; override expiry job.
- Snapshot of platform KPIs against a seeded dataset (MRR/ARR/churn formulas).

## 8. Requirement IDs

`FR-ADM-*` (extends existing), `FR-SUP-*`, `FR-PLT-*` in [02-requirements.md](02-requirements.md) §1.13.
