# KConnect Documentation

KConnect is a customer-care platform: live chat widget, multi-channel inbox, ticketing, classification, team management and automatic assignment. This folder is the single source of truth for the development team.

> Status: **Design / pre-implementation**. Documents describe the target system. Anything not yet built is marked with a phase (`MVP`, `V2`, `V3`) in [Requirements](02-requirements.md) and [Roadmap](15-roadmap.md).

## Reading order

| # | Document | Read it when you need to... | Audience |
|---|----------|-----------------------------|----------|
| 01 | [Product Overview](01-product-overview.md) | Understand the vision, personas, glossary and user journeys | Everyone |
| 02 | [Requirements](02-requirements.md) | Know exactly what to build, with IDs and acceptance criteria | Everyone |
| 03 | [Architecture](03-architecture.md) | Understand modules, layers, events and extension points | Backend, Tech lead |
| 04 | [Conventions](04-conventions.md) | Name files, collections, API fields, branches, commits | Everyone |
| 05 | [Data Model](05-data-model.md) | Create schemas, indexes and migrations | Backend |
| 06 | [API Reference](06-api-reference.md) | Implement or consume REST endpoints | Backend, Frontend |
| 07 | [Realtime Events](07-realtime-events.md) | Implement WebSocket gateways and clients | Backend, Frontend |
| 08 | [Routing, SLA & Automation](08-routing-sla-automation.md) | Implement assignment, SLA timers, rule engine | Backend |
| 09 | [Widget SDK](09-widget-sdk.md) | Build or integrate the embeddable chat widget | Frontend, Integrators |
| 10 | [Dashboard (Agent App)](10-dashboard.md) | Build the Next.js agent/admin application | Frontend |
| 11 | [Security](11-security.md) | Apply security controls and review checklists | Everyone |
| 12 | [Development Guide](12-development.md) | Set up the environment and run the project | Everyone |
| 13 | [Testing Strategy](13-testing.md) | Write and run tests, meet coverage gates | Everyone |
| 14 | [Deployment](14-deployment.md) | Deploy, operate, back up and monitor | DevOps, Backend |
| 15 | [Roadmap & Backlog](15-roadmap.md) | Plan work, see phases and task breakdown | PM, Tech lead |
| 16 | [Decisions Log](16-decisions.md) | Learn why a choice was made (ADR style) | Everyone |
| 17 | [SaaS: Workspaces & Multi-Tenancy](17-saas-multitenancy.md) | Isolate tenants, workspace lifecycle, memberships, migration | Backend, Tech lead |
| 18 | [Billing: Plans, Features, Quotas & Buckets](18-billing-plans-quotas.md) | Implement plans, entitlements, quotas, subscriptions, invoices | Backend, Frontend, PM |
| 19 | [Payments with SePay](19-sepay-payments.md) | Implement VietQR checkout, webhook, matching, reconciliation | Backend, DevOps |
| 20 | [Platform Admin Console](20-platform-admin.md) | Build the staff console and support mode | Backend, Frontend |
| 21 | [AI Knowledge & Auto-Reply (Context Hub)](21-ai-knowledge-contexthub.md) | Build workspace knowledge, AI suggestions/auto-reply, credits | Backend, Frontend, PM |
| 22 | [Social Channels (Facebook, Zalo)](22-social-channels.md) | Build Messenger/Zalo OA channels and personal-channel add-on | Backend, Frontend, PM |
| 23 | [CDP & Import Pipeline](23-cdp-data-pipeline.md) | Build dynamic customer schema, Excel import, Bronze/Silver/Gold, AI repair | Backend, Frontend, Data |
| 24 | [Marketing Campaigns](24-marketing-campaigns.md) | Build email editor, audiences and multichannel sending | Backend, Frontend, PM |

## Suggested paths by role

- **Backend developer**: 01 → 02 → 03 → 04 → 05 → 06/07 → 08 → 11 → 12 → 13.
- **Frontend developer**: 01 → 02 → 04 → 06/07 → 09 → 10 → 12 → 13.
- **Tech lead / reviewer**: 03 → 04 → 11 → 16.
- **DevOps**: 12 → 14 → 11.
- **SaaS work (M5)**: 17 → 18 → 19 → 20 → 11 → 13.
- **AI knowledge work (M6)**: 21 → 18 → 17 → 11.
- **Omnichannel, CDP and campaigns (M7)**: 22 → 23 → 24 → 18 → 11.

## Locked project decisions (summary)

| Topic | Decision |
|-------|----------|
| Backend | NestJS (TypeScript), modular monolith, Clean/Hexagonal layering |
| Frontend | Next.js (agent dashboard), separate framework-free widget bundle |
| Database | MongoDB (managed cloud, owned by the team) |
| Cache / queue | Redis (managed cloud, owned by the team); optional in MVP |
| Package manager | **npm** workspaces (no pnpm/yarn) |
| Containers | **No Docker** required for development |
| DB naming | `snake_case`, plural collections (`ticket_messages`, `created_at`) |
| API JSON naming | `snake_case` |
| File naming | `name.type.ts` in kebab-case (`users.service.ts`, `create-ticket.dto.ts`) |
| Deployment | Single instance (file uploads on server disk behind `StorageService`) |
| Tenancy (SaaS, M5) | Pooled multi-tenancy: `workspace_id` on every tenant document; users are global with per-workspace memberships ([D-016](16-decisions.md)) |
| Plans (SaaS, M5) | New workspace = permanent **Free** plan; paid plans prepaid; lapse falls back to Free ([D-018](16-decisions.md)) |
| Payments (SaaS, M5) | SePay VietQR bank transfer, invoice payment codes, webhook + poller ([D-019](16-decisions.md)) |
| Platform admin | `super_admin` / `finance` / `support`, console + audited support mode ([D-020](16-decisions.md)) |
| Language | Code, comments, docs and commits in **English** |

Full rationale is in [Decisions Log](16-decisions.md).

## Document conventions

- Documents are Markdown, English, one topic per file, numbered for ordering.
- Requirement IDs look like `FR-TKT-012` (functional) and `NFR-PERF-003` (non-functional). Reference them in commits and PRs.
- Diagrams use [Mermaid](https://mermaid.js.org/) so they render on GitHub/GitLab and stay diff-able.
- Keywords **MUST**, **SHOULD**, **MAY** follow [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119).
- When code and docs disagree, fix whichever is wrong in the same PR. Docs changes follow the same review process as code.
- Do not put run/setup instructions in the repository root `README.md`; they live in [12-development.md](12-development.md).
