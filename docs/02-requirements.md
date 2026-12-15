# 02 — Requirements

Priority and phase mapping: **P0 = MVP**, **P1 = V2**, **P2 = V3**. Each requirement has an ID that MUST be referenced from tasks, commits and tests.

## 1. Functional requirements

### 1.1 Authentication & session (AUTH)

| ID | Requirement | Phase | Acceptance criteria |
|----|-------------|-------|---------------------|
| FR-AUTH-001 | Agents log in with email + password | P0 | Valid credentials return access + refresh tokens; invalid return `401 invalid_credentials` without revealing which field was wrong |
| FR-AUTH-002 | Short-lived access token, rotating refresh token | P0 | Access 15 min; refresh 7 days, single use; reuse of a rotated refresh token revokes the whole token family |
| FR-AUTH-003 | Logout and "log out everywhere" | P0 | Refresh tokens are revoked server-side |
| FR-AUTH-004 | Invite agent by email, set password via one-time link | P0 | Link expires in 48 h, single use |
| FR-AUTH-005 | Password reset by email | P0 | Generic response regardless of email existence |
| FR-AUTH-006 | Brute-force protection | P0 | 5 failed logins / 15 min per account+IP → temporary lock + audit entry |
| FR-AUTH-007 | Two-factor authentication (TOTP) | P1 | Optional per user, mandatory switch per role |

### 1.2 Users, roles, teams (USR / TEAM)

| ID | Requirement | Phase | Acceptance criteria |
|----|-------------|-------|---------------------|
| FR-USR-001 | Roles: `admin`, `manager`, `agent` | P0 | Permission matrix in [11-security.md](11-security.md) enforced by guards |
| FR-USR-002 | Admin CRUD users (create/invite, edit, disable, never hard-delete) | P0 | Disabled user cannot log in; their tickets remain and can be reassigned |
| FR-USR-003 | Agent presence: `online`, `busy`, `offline` | P0 | Changed manually; `offline` automatically after socket disconnect + grace period (60 s) |
| FR-USR-004 | Per-agent `max_concurrent_tickets` | P1 | Auto-assignment never exceeds it |
| FR-USR-005 | Agent skills and languages | P2 | Used by skill-based strategy |
| FR-TEAM-001 | Admin CRUD teams; an agent can belong to many teams | P0 | `team_members` unique on `(team_id, user_id)` |
| FR-TEAM-002 | Team member roles: `member`, `lead` | P0 | Lead sees team backlog and can reassign inside the team |
| FR-TEAM-003 | Team has assignment mode: `manual`, `round_robin`, `least_loaded`, `skill_based` | P0 (manual) / P1 / P2 | Switching mode takes effect on the next ticket |
| FR-TEAM-004 | Team has business hours and a fallback behaviour when nobody is online | P1 | Options: leave in queue, assign anyway, move to fallback team |

### 1.3 Channels & contacts (CHN / CON)

| ID | Requirement | Phase | Acceptance criteria |
|----|-------------|-------|---------------------|
| FR-CHN-001 | Admin creates a `web_chat` channel with allowed origins, branding and greeting | P0 | Widget refuses to initialize from a non-whitelisted origin |
| FR-CHN-002 | Offline contact form when no agent is available | P0 | Creates a ticket and sends a confirmation email |
| FR-CHN-003 | Email channel (IMAP/SMTP or provider webhook) with threading | P1 | Replies attach to the correct ticket using `Message-ID`/`In-Reply-To`/ticket code |
| FR-CHN-004 | Zalo OA / Facebook Messenger adapters | P2 | Implement the `ChannelAdapter` port without core changes |
| FR-CON-001 | Anonymous visitor is recognized by `visitor_id` across visits | P0 | Conversation history restored on return within retention window |
| FR-CON-002 | Identify visitor with `external_id`, `name`, `email`, custom attributes through JS API | P0 | Contact is merged by `external_id` or verified email |
| FR-CON-003 | Identity verification via HMAC to prevent impersonation | P1 | Unsigned identify calls create *unverified* contacts that cannot access history of verified ones |
| FR-CON-004 | Contact profile: details, tags, custom fields, ticket history, notes | P0 | Visible in agent sidebar of the ticket |
| FR-CON-005 | Contact merge and block | P1 | Merge re-points tickets; blocked contact's messages are rejected |
| FR-CON-006 | Capture context: page URL, referrer, user agent, country (from IP), device | P0 | Stored in `tickets.source_meta` and contact `last_*` fields |

### 1.4 Tickets & messages (TKT)

| ID | Requirement | Phase | Acceptance criteria |
|----|-------------|-------|---------------------|
| FR-TKT-001 | First visitor message creates a ticket with a human-readable code (`KC-000123`) | P0 | Code unique, monotonic, generated atomically |
| FR-TKT-002 | Status workflow `new → open → pending → resolved → closed` and reopen | P0 | Allowed transitions enforced in domain; invalid → `409 invalid_status_transition` |
| FR-TKT-003 | Priority `low`, `normal`, `high`, `urgent` | P0 | Changing priority emits an event and may recalculate SLA |
| FR-TKT-004 | Real-time messages with typing indicator and delivery/read status | P0 | See [07-realtime-events.md](07-realtime-events.md) |
| FR-TKT-005 | Internal notes invisible to the customer, with `@mention` | P0 | `is_internal=true` messages never sent to widget/email; mention creates a notification |
| FR-TKT-006 | Attachments (images, PDF, office, zip) with limits | P0 | Max 10 MB/file, 5 files/message, allowlist by MIME **and** magic bytes |
| FR-TKT-007 | Canned responses with `/shortcut`, scopes: global, team, personal | P0 | Variables such as `{{contact.name}}`, `{{agent.name}}` are substituted |
| FR-TKT-008 | Ticket list with filters (status, priority, assignee, team, channel, category, tag, SLA, date), search, saved views | P0 (filters) / P1 (saved views) | Cursor pagination, p95 < 300 ms for 100k tickets |
| FR-TKT-009 | Full-text search over subject, contact and message content | P1 | Vietnamese diacritics-insensitive matching |
| FR-TKT-010 | Merge duplicate tickets and split a message into a new ticket | P1 | Merged ticket keeps history and redirects |
| FR-TKT-011 | Activity timeline (assignments, status changes, tag edits, SLA events) | P0 | Stored in `ticket_activities`, shown with messages |
| FR-TKT-012 | Auto-reopen when the customer replies to a `resolved` ticket; `closed` requires a new ticket | P0 | Configurable auto-close after N days of `resolved` |
| FR-TKT-013 | Bulk actions (assign, status, tag, priority) | P1 | Max 100 tickets per call, partial-success report |
| FR-TKT-014 | Customer chat history is restored in the widget | P0 | Last 50 messages, scroll back with cursor |
| FR-TKT-015 | Ticket follow/watch list | P2 | Followers get notifications |

### 1.5 Classification (CLS)

| ID | Requirement | Phase | Acceptance criteria |
|----|-------------|-------|---------------------|
| FR-CLS-001 | Hierarchical categories (max depth 3) managed by admin | P1 | One category per ticket; each can define a default team |
| FR-CLS-002 | Tags (manual) with color, usable in filters/rules | P1 | Max 20 tags per ticket |
| FR-CLS-003 | Pre-chat form topic selection sets category automatically | P1 | Mapping topic → category configured per channel |
| FR-CLS-004 | Custom field definitions for contacts and tickets (text, number, select, multi-select, date, boolean) | P1 | Validated on write; required fields enforced on resolve |
| FR-CLS-005 | Auto-classification by keywords/URL | P1 | Implemented as automation rule actions |
| FR-CLS-006 | AI suggestion for category, priority, sentiment, language | P2 | Suggestion only (agent accepts) unless admin enables auto-apply |

### 1.6 Routing & assignment (RTE)

| ID | Requirement | Phase | Acceptance criteria |
|----|-------------|-------|---------------------|
| FR-RTE-001 | Manual assign / claim from queue | P0 | Claim is atomic: only one agent wins a race |
| FR-RTE-002 | Transfer to another agent/team with handover note | P0 | Activity + system message recorded |
| FR-RTE-003 | Routing rules evaluated in order; first match wins; default team fallback | P1 | Conditions on channel, page URL, category, contact attributes, language, time |
| FR-RTE-004 | Round-robin strategy among eligible agents | P1 | Eligible = online, member of team, below capacity |
| FR-RTE-005 | Least-loaded strategy | P1 | Based on `open_ticket_count` maintained atomically |
| FR-RTE-006 | Sticky assignment (return customer goes to previous agent if eligible) | P1 | Configurable per team |
| FR-RTE-007 | Skill/language-based strategy | P2 | Requires FR-USR-005 |
| FR-RTE-008 | Queue behaviour when nobody is eligible; re-try when an agent becomes available | P1 | Unassigned tickets are assigned FIFO when capacity frees |
| FR-RTE-009 | Reassign on agent going offline or being disabled | P1 | Option: keep, return to queue, redistribute |
| FR-RTE-010 | Escalation (priority bump, notify lead, move to team) on SLA events | P2 | Built on automation rules |

### 1.7 SLA & business hours (SLA)

| ID | Requirement | Phase | Acceptance criteria |
|----|-------------|-------|---------------------|
| FR-SLA-001 | Business hours with time zone, weekly schedule, holidays | P1 (basic P0) | Used by SLA and widget online/offline state |
| FR-SLA-002 | SLA policies with first-response and resolution targets per priority | P1 | Due dates stored as `first_response_due_at`, `resolution_due_at` |
| FR-SLA-003 | SLA clock pauses in `pending` (waiting on customer) | P1 | Pause/resume tracked in `sla_paused_at` and accumulated pause |
| FR-SLA-004 | SLA status `ok`, `at_risk`, `breached`, `met` | P1 | Evaluated by a job every minute |
| FR-SLA-005 | Notifications on at-risk and breach | P1 | Lead + assignee, in-app and email |

### 1.8 Automation (AUT)

| ID | Requirement | Phase | Acceptance criteria |
|----|-------------|-------|---------------------|
| FR-AUT-001 | Rule = trigger event + conditions (all/any) + ordered actions | P1 | Stored as data, editable in UI |
| FR-AUT-002 | Triggers: ticket created, message received, status/priority/assignee changed, SLA at risk/breached, idle for N minutes | P1 | See [08](08-routing-sla-automation.md) |
| FR-AUT-003 | Actions: set field, add/remove tag, assign, change team, send canned reply, notify, call webhook | P1 | Failed action is logged and does not stop later actions unless configured |
| FR-AUT-004 | Loop protection | P1 | Max chain depth 5 and per-ticket rule run limit |
| FR-AUT-005 | Proactive chat triggers (time on page, URL match) | P2 | Evaluated in the widget; server validates |
| FR-AUT-006 | Auto-close inactive tickets | P1 | Configurable days |

### 1.9 Notifications (NTF)

| ID | Requirement | Phase | Acceptance criteria |
|----|-------------|-------|---------------------|
| FR-NTF-001 | In-app notifications (assigned to me, mention, new message in my ticket, SLA) | P0 | Real time + unread counter |
| FR-NTF-002 | Browser notification + sound for new chats | P0 | User can disable per type |
| FR-NTF-003 | Email notifications for offline agents and customers | P0 | Debounced (max 1 per ticket per 5 min) |
| FR-NTF-004 | Notification preferences per user | P1 | By type and channel |

### 1.10 Knowledge base (KB)

| ID | Requirement | Phase | Acceptance criteria |
|----|-------------|-------|---------------------|
| FR-KB-001 | Articles with categories, draft/published, search | P2 | Public site rendered by Next.js (SEO) |
| FR-KB-002 | Agent can insert article link in reply; widget suggests articles | P2 | — |

### 1.11 Reporting (RPT)

| ID | Requirement | Phase | Acceptance criteria |
|----|-------------|-------|---------------------|
| FR-RPT-001 | Overview: tickets created/resolved, backlog, by channel/team/agent | P1 | Date range filter, CSV export |
| FR-RPT-002 | First-response time, resolution time, SLA attainment | P1 | Median and p90 |
| FR-RPT-003 | Agent performance and workload | P1 | Visible to managers/admins only |
| FR-RPT-004 | CSAT collection and report | P1 | 1–5 stars + optional comment after resolve |
| FR-RPT-005 | Live board (queue, presence, at-risk tickets) | P2 | Updates via WebSocket |

### 1.12 Administration & integration (ADM / INT)

| ID | Requirement | Phase | Acceptance criteria |
|----|-------------|-------|---------------------|
| FR-ADM-001 | Settings UI for channels, teams, categories, tags, canned responses, business hours, SLA, rules, custom fields | P0 basics → P1 full | Role `admin` only |
| FR-ADM-002 | Audit log of security-relevant and configuration changes | P0 | Immutable, filterable by actor/entity/date |
| FR-ADM-003 | Data export and deletion for a contact (privacy request) | P1 | Completed within one operation, logged |
| FR-INT-001 | Public REST API with API tokens (scoped) | P2 | Same endpoints as dashboard where safe |
| FR-INT-002 | Outbound webhooks (ticket and message events) with HMAC signature and retries | P2 | Exponential backoff, delivery log |
| FR-INT-003 | Widget JS API (`identify`, `open`, `close`, `setAttributes`, events) | P0 | See [09](09-widget-sdk.md) |

### 1.13 SaaS: tenancy, plans, billing, platform admin (TEN / WSP / PLN / SUB / QTA / INV / PAY / PLT / SUP)

Phase **P3 = SaaS (M5)**; designs in [17](17-saas-multitenancy.md)–[20](20-platform-admin.md). Existing requirements stay valid per workspace.

| ID | Requirement | Phase | Acceptance criteria |
|----|-------------|-------|---------------------|
| FR-TEN-001 | Every tenant-owned document carries `workspace_id`; repositories enforce the tenant context | P3 | Cross-tenant read/update/delete impossible via repositories, aggregates and sockets; missing context throws |
| FR-TEN-002 | Tenant isolation test suite (repository contract, route table, socket) | P3 | Runs in CI; any new route/collection without coverage fails the build |
| FR-TEN-003 | Migration of the single-tenant data set to a default workspace, reversible behind a flag | P3 | Backfill idempotent and resumable; indexes rebuilt with `workspace_id` prefix |
| FR-WSP-001 | Self-serve signup creates a user and a workspace on the **Free plan** | P3 | Workspace is `active` on Free with no payment; default team/channel seeded; email verification required before inviting or going public |
| FR-WSP-002 | Workspace slug and name rules, reserved slugs, uniqueness | P3 | Duplicate/reserved slug rejected with a clear error |
| FR-WSP-003 | Workspace roles `owner`, `admin`, `manager`, `agent` via memberships | P3 | One owner; role changes audited |
| FR-WSP-004 | Invite members by email with seat check | P3 | Invitation fails with `limit_reached` when seats are exhausted |
| FR-WSP-005 | A user may belong to several workspaces and switch between them | P3 | Switch issues a new token bound to the workspace; the switcher lists only active memberships |
| FR-WSP-006 | Ownership transfer, workspace data export, workspace deletion with 30-day purge | P3 | Typed-slug confirmation; export is a downloadable archive; purge job idempotent |
| FR-WSP-007 | Workspace settings: name, locale, time zone, billing profile | P3 | Changes audited |
| FR-PLN-001 | Feature catalog (flag, gauge, size, meter, enum, set) | P3 | New features addable by migration without code changes in billing |
| FR-PLN-002 | Plans with entitlements, versions, draft/active/archived, public/private | P3 | Archived plans keep existing subscribers; version diff visible |
| FR-PLN-003 | Prices per interval (VND, integer) with history | P3 | Prices are never edited, only superseded |
| FR-PLN-004 | Exactly one default plan (**Free**) assigned at signup and on lapse | P3 | Publishing without a default plan is rejected |
| FR-PLN-005 | Add-on packs (top-up buckets) | P3 | Purchase adds a bucket with expiry |
| FR-PLN-006 | Coupons | P4 | Percent/fixed, limits, validity |
| FR-SUB-001 | Checkout creates an invoice with a SePay payment code and QR | P3 | Plan/interval/price snapshot stored on the invoice |
| FR-SUB-002 | Immediate upgrade with prorated invoice | P3 | Golden tests for proration and rounding |
| FR-SUB-003 | Scheduled downgrade with pre-check of current usage | P3 | Blockers listed; no refund |
| FR-SUB-004 | Renewal invoices ahead of period end and dunning reminders | P3 | D-7…D+7 schedule, idempotent job |
| FR-SUB-005 | Lapse falls back to Free; over-limit resources are locked, never deleted; re-upgrade restores | P3 | No data loss; owner gets a summary and a 7-day choice window |
| FR-SUB-006 | Cancel at period end and resubscribe | P3 | State machine tests |
| FR-SUB-007 | Optional one-time paid-plan trial | P4 | Returns to Free at the end |
| FR-SUB-008 | Platform-admin entitlement overrides and bucket grants (reason, expiry) | P3 | Audited; expire automatically |
| FR-QTA-001 | `EntitlementService` is the only place that decides access/limits | P3 | No plan-code comparisons in modules (lint rule) |
| FR-QTA-002 | Gauge limits enforced on create/invite/upload | P3 | `402 limit_reached` with current/limit |
| FR-QTA-003 | Meter buckets consumed atomically with idempotency | P3 | 50 parallel consumes on 10 units → exactly 10 succeed |
| FR-QTA-004 | Period rollover job; unused plan units do not roll over | P3 | Next plan bucket created at period start |
| FR-QTA-005 | Quota warnings at 80 % and 100 % | P3 | Once per period per level; in-app + email |
| FR-QTA-006 | Usage API and dashboard meters | P3 | Shows used, limit, reset date |
| FR-QTA-007 | Feature-flag routes return `402 feature_not_in_plan` | P3 | Feature-matrix test covers all decorated routes |
| FR-INV-001 | Invoices with unique numbers, line items, VAT mode, billing snapshot | P3 | Immutable once paid; credit notes for corrections |
| FR-INV-002 | Receipt PDF download | P3 | Contains company, tax code, lines, payment reference |
| FR-INV-003 | Workspace credit balance (overpayments, admin credits) | P3 | Applied automatically to the next invoice |
| FR-PAY-001 | SePay VietQR payment page with copyable details and live status | P3 | Turns paid within 60 s of webhook receipt |
| FR-PAY-002 | Authenticated webhook (API key, optional HMAC + timestamp) with replay protection | P3 | Invalid auth → 401; no secrets in logs |
| FR-PAY-003 | Idempotent transaction storage and matching by payment code | P3 | Same SePay id 10× → one payment |
| FR-PAY-004 | Partial, over, late and wrong-account payments handled | P3 | Behaviour table in [19 §5.3](19-sepay-payments.md) tested |
| FR-PAY-005 | Poller reconciliation for missed webhooks | P3 | Missed transaction recovered within 10 min |
| FR-PAY-006 | Unmatched transactions queue and manual assignment | P3 | Reason required, audited |
| FR-PAY-007 | Daily reconciliation report and alerts | P3 | Bank total vs paid invoices |
| FR-PAY-008 | Sandbox configuration and local webhook simulator | P3 | E2E-09 uses the simulator |
| FR-PLT-001 | Platform roles `super_admin`, `finance`, `support` with a permission matrix | P3 | Matrix test across all `/admin/*` routes |
| FR-PLT-002 | Platform dashboard (MRR, conversions, overdue, usage) | P3 | Numbers verified against a seeded dataset |
| FR-PLT-003 | Workspace management (list, detail, suspend, plan change, owner change, export, delete) | P3 | Reason required; effect preview |
| FR-PLT-004 | Plans/features/prices/add-ons management with dry-run migration | P3 | Affected workspaces listed before applying |
| FR-PLT-005 | Billing administration (subscriptions, invoices, transactions) | P3 | Void, mark paid, credit note, regenerate code |
| FR-PLT-006 | Global user management | P3 | Disable, force logout, reset password/2FA (step-up) |
| FR-PLT-007 | Platform settings, kill switches, announcements, maintenance mode | P3 | Versioned and audited |
| FR-PLT-008 | Platform audit log (append-only) | P3 | Every admin action recorded with reason |
| FR-PLT-009 | Mandatory 2FA, short sessions, step-up auth for destructive actions | P3 | Enforced by guard tests |
| FR-SUP-001 | Support mode sessions into any workspace to manage all existing features | P3 | Banner, time-boxed, `read_only` default |
| FR-SUP-002 | Elevated write mode with reason and expiry | P3 | Writes audited in platform and tenant logs |
| FR-SUP-003 | Secrets and private notes never exposed in support mode | P3 | Serializer tests |
| FR-SUP-004 | Workspace owner sees support access history and notifications | P3 | Settings → Audit entries with reason |
| FR-SUP-005 | Cross-workspace search returns locations only | P3 | No message content returned |

### 1.14 AI knowledge and auto-reply (AIK)

Phase **P4 = M6**; design in [21](21-ai-knowledge-contexthub.md). Depends on SaaS entitlements ([18](18-billing-plans-quotas.md)).

| ID | Requirement | Phase | Acceptance criteria |
|----|-------------|-------|---------------------|
| FR-AIK-001 | `KnowledgeProvider` port with a Context Hub adapter | P4 | No hub types outside `infrastructure/context-hub`; adapter contract tests pass |
| FR-AIK-002 | Workspace owner connects a hub org (org id + `orgk_*` key); key encrypted, never returned | P4 | Dry-run query validates the key; only `key_last4` is readable |
| FR-AIK-003 | Workspace admins manage knowledge documents (text/markdown, file upload) | P4 | Document counted against `ai_knowledge_docs`; sync status visible |
| FR-AIK-004 | Documents sync idempotently to the hub and can be re-synced | P4 | Same document twice = one hub document; drift repaired nightly |
| FR-AIK-005 | "Try it" test query shows retrieved sources and a generated answer | P4 | Consumes credits; shows citations |
| FR-AIK-006 | Modes `off`, `suggest`, `auto`, `auto_outside_hours` per workspace and channel | P4 | Policy matrix tests; mode forced down when the plan lacks the feature |
| FR-AIK-007 | Auto-reply grounded on retrieved context with citations; otherwise handoff | P4 | Answer without a citation is never sent |
| FR-AIK-008 | Handoff to human with routing and an internal note | P4 | Ticket assigned via routing rules; note lists question and sources |
| FR-AIK-009 | Bot messages are labelled and capped per ticket | P4 | `sender_type='bot'`; cap enforced |
| FR-AIK-010 | Each answer/suggestion consumes one `ai_credits` unit atomically and idempotently | P4 | Retries do not double-charge; exhaustion triggers handoff and admin notice |
| FR-AIK-011 | Customer text is PII-redacted before leaving KConnect; outputs pass secret/PII guard | P4 | Redaction and guardrail tests |
| FR-AIK-012 | Answer log with outcome, citations, credits, latency | P4 | Visible to managers; retention applies |
| FR-AIK-013 | Hub outage degrades to normal routing without blocking chat | P4 | Circuit breaker test |
| FR-AIK-014 | Plan gating: `ai_knowledge`, `ai_suggest_replies`, `ai_auto_reply`, `ai_knowledge_docs`, `ai_credits_per_month` | P4 | Feature-matrix test covers `/ai/*` routes |
| FR-AIK-015 | Managed provisioning of hub orgs per workspace | P4 | Requires hub changes (S7.6) |

### 1.15 Social channels (CHN)

Design in [22](22-social-channels.md).

| ID | Requirement | Phase | Acceptance criteria |
|----|-------------|-------|---------------------|
| FR-CHN-001 | `ChannelAdapter` port with capabilities, health and delivery receipts | P5 | Inbox/routing code has no channel-specific branches |
| FR-CHN-002 | Connect Facebook Pages via OAuth; receive and send Messenger messages | P5 | Signed webhooks, dedupe, token encrypted |
| FR-CHN-003 | Connect Zalo OA via OAuth; receive and send OA messages; refresh tokens | P5 | Token refresh and expiry alerts tested |
| FR-CHN-004 | Reply window enforcement (24 h Messenger, `HUMAN_AGENT` 7 days, Zalo 48 h) | P5 | Composer blocked outside window with template hint |
| FR-CHN-005 | Social identities map to customers | P5 | Unknown sender creates customer; merge via CDP |
| FR-CHN-006 | Delivery status, retries, dead-letter list, per-account rate limits | P5 | Failure simulation tests |
| FR-CHN-007 | Personal Zalo channel as paid add-on with risk acceptance, kill switch, pacing, no campaigns, no AI auto-reply | P5 | Consent stored with version; kill switch test |
| FR-CHN-008 | Personal Facebook channel only after feasibility approval | P5 | Decision record before build |
| FR-CHN-009 | Plan gating and account gauges for social channels | P5 | Feature-matrix test |
| FR-CHN-010 | Meta data-deletion and deauthorize callbacks | P5 | Callback e2e test |

### 1.16 Customer data platform (CDP)

Design in [23](23-cdp-data-pipeline.md).

| ID | Requirement | Phase | Acceptance criteria |
|----|-------------|-------|---------------------|
| FR-CDP-001 | Dynamic per-workspace field definitions (types, identifier/PII/filterable flags) | P5 | CRUD, soft delete, limits by plan |
| FR-CDP-002 | Import xlsx/xls/csv with sheet selection, header row, column mapping, create-field-on-the-fly | P5 | Wizard e2e; saved mapping templates |
| FR-CDP-003 | Dry run, background run, progress, cancel, batch rollback | P5 | Rollback restores previous state |
| FR-CDP-004 | Bronze/Silver/Gold layers with lineage per value | P5 | Original value always retrievable |
| FR-CDP-005 | Deterministic normalisation (phone E.164 VN, email, dates, numbers, names, spelled digits) | P5 | Table-driven test corpus |
| FR-CDP-006 | AI repair for values rules cannot fix; may return null; output re-validated | P5 | Hallucinated output rejected in tests |
| FR-CDP-007 | Review queue for low-confidence/invalid rows; error report download | P5 | Approve/edit/reject flows |
| FR-CDP-008 | Identity resolution with merge proposals and reversible merge | P5 | Unmerge within 30 days |
| FR-CDP-009 | Consent records per channel and purpose with evidence | P5 | Campaigns respect consent |
| FR-CDP-010 | Segments (dynamic/static) with preview counts | P5 | Filter on filterable fields only |
| FR-CDP-011 | Data subject export/delete across layers | P5 | Verified across Bronze/Silver/Gold |
| FR-CDP-012 | Plan limits: records, custom fields, filterable fields, import rows, AI cleaning credits | P5 | Quota tests |

### 1.17 Marketing campaigns (CMP)

Design in [24](24-marketing-campaigns.md).

| ID | Requirement | Phase | Acceptance criteria |
|----|-------------|-------|---------------------|
| FR-CMP-001 | Campaign CRUD with steps, schedule, status machine | P5 | State transition tests |
| FR-CMP-002 | Block-based email editor with HTML export, brand kit, variables, preview, test send | P5 | Snapshot tests of compiled HTML |
| FR-CMP-003 | Audience from CDP segments with per-channel eligibility and skip reasons | P5 | Eligibility matrix tests |
| FR-CMP-004 | Preflight report with counts, cost estimate and confirmation | P5 | Required before send |
| FR-CMP-005 | Email sending via campaign provider with workspace sending domain verification | P5 | DNS verification flow |
| FR-CMP-006 | Zalo ZNS template management and sending within quota/hours | P5 | Quiet-hour and quota tests |
| FR-CMP-007 | Facebook sending only to eligible recipients under platform rules | P5 | Window/eligibility tests |
| FR-CMP-008 | Unsubscribe, suppression, bounce and complaint handling updates consent | P5 | Next campaign skips them |
| FR-CMP-009 | Rate limits, pause/resume/cancel, auto-pause on bad rates, idempotent resend | P5 | Crash-resume test |
| FR-CMP-010 | Analytics per campaign/step/link and CSV export | P5 | Metrics match event fixtures |
| FR-CMP-011 | Quotas, wallet or pass-through cost control | P5 | Block when insufficient |
| FR-CMP-012 | Abuse monitoring and platform suspension controls | P5 | Admin suspend test |

## 2. Non-functional requirements

### 2.1 Performance (PERF)

| ID | Requirement |
|----|-------------|
| NFR-PERF-001 | Message round trip (visitor → agent screen) p95 < 500 ms inside the same region under normal load |
| NFR-PERF-002 | REST read endpoints p95 < 300 ms, write endpoints p95 < 500 ms at the baseline load below |
| NFR-PERF-003 | Widget bundle < 50 KB gzipped (initial script < 10 KB, rest lazy-loaded); no CLS on host page |
| NFR-PERF-004 | Dashboard: LCP < 2.5 s, INP < 200 ms on a mid-range laptop |
| NFR-PERF-005 | Baseline capacity for one instance: 50 agents, 500 concurrent widget sessions, 20 messages/s peak |

### 2.2 Reliability & availability (REL)

| ID | Requirement |
|----|-------------|
| NFR-REL-001 | Target availability 99.5 % monthly for a single-instance deployment |
| NFR-REL-002 | No message loss: a message acknowledged to the sender (`ack`) MUST already be persisted |
| NFR-REL-003 | Widget and dashboard reconnect automatically with backoff and re-sync missed messages by cursor |
| NFR-REL-004 | Jobs (SLA, email) are idempotent and safe to re-run after a restart |
| NFR-REL-005 | Daily database backup, restore tested at least quarterly; uploads directory backed up |

### 2.3 Security & privacy (SEC)

See [11-security.md](11-security.md). Highlights: OWASP ASVS L2 as the target baseline, no secrets in repo, least-privilege roles, input validation at every boundary, rate limiting, audit log, PII minimization and retention policy.

### 2.4 Maintainability (MNT)

| ID | Requirement |
|----|-------------|
| NFR-MNT-001 | Unit/integration test coverage ≥ 80 % lines on `domain` and `application` layers; overall ≥ 80 % |
| NFR-MNT-002 | Module boundaries enforced by lint (no cross-module deep imports) |
| NFR-MNT-003 | Files ≤ 400 lines typical, 800 max; functions < 50 lines; nesting ≤ 4 |
| NFR-MNT-004 | Every config/rule/strategy extension point has an interface and at least one test double |
| NFR-MNT-005 | Conventions in [04-conventions.md](04-conventions.md) enforced by ESLint/CI |

### 2.5 Observability (OBS)

| ID | Requirement |
|----|-------------|
| NFR-OBS-001 | Structured JSON logs (pino) with `request_id`, `user_id`, `ticket_id` where available; no PII or secrets in logs |
| NFR-OBS-002 | `/health` (liveness) and `/ready` (Mongo/Redis reachable) endpoints |
| NFR-OBS-003 | Basic metrics: request rate/latency, socket connections, job durations, queue length (Prometheus format MAY be added) |
| NFR-OBS-004 | Error tracking (Sentry or equivalent) for api, dashboard and widget |

### 2.6 Usability, accessibility, i18n (UX)

| ID | Requirement |
|----|-------------|
| NFR-UX-001 | Dashboard keyboard-navigable; WCAG 2.1 AA contrast; respects `prefers-reduced-motion` |
| NFR-UX-002 | Widget is operable by keyboard and screen reader (ARIA live region for new messages) |
| NFR-UX-003 | UI strings externalized; `vi` and `en` shipped; dates/numbers localized and stored in UTC |
| NFR-UX-004 | Responsive dashboard from 320 px; breakpoints tested: 320, 768, 1024, 1440 |

### 2.8 SaaS (TEN / BIL)

| ID | Requirement |
|----|-------------|
| NFR-TEN-001 | Zero cross-tenant data exposure: isolation suite green on every release; p99 added latency of the tenant layer < 2 ms |
| NFR-TEN-002 | Workspace purge completes within 24 h of `purge_after` and leaves no tenant documents or files |
| NFR-BIL-001 | A confirmed bank transfer activates the plan within 60 s of the webhook; webhook response < 500 ms p95 |
| NFR-BIL-002 | No double activation, double credit or lost payment under retries and concurrency; daily reconciliation difference = 0 |
| NFR-BIL-003 | All money values are integer VND; no floating-point arithmetic in billing code |

### 2.7 Compatibility (CMP)

| ID | Requirement |
|----|-------------|
| NFR-CMP-001 | Widget: last 2 versions of Chrome, Firefox, Safari, Edge; iOS Safari 15+; Android Chrome |
| NFR-CMP-002 | Widget MUST NOT leak styles to or from the host page (Shadow DOM) |
| NFR-CMP-003 | Node.js LTS (see `.nvmrc`), MongoDB ≥ 6.0, Redis ≥ 6.2 |

## 3. Traceability

Each task in [15-roadmap.md](15-roadmap.md) lists the requirement IDs it satisfies. Each test names the requirement ID in its `describe` block, for example `describe('FR-RTE-001 claim ticket', ...)`.
