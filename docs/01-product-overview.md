# 01 — Product Overview

## 1. Vision

KConnect lets a company talk to its customers where they are (website chat first, then email and messengers), turn every conversation into a trackable **ticket**, **classify** it, route it to the right **team**, **assign** it to the right **agent**, and measure the quality of service with **SLA** and **CSAT**.

Reference products: Tawk.to (free live chat), Chatwoot (open-source omnichannel inbox), Zendesk / Freshdesk (ticketing and SLA). KConnect borrows the simplicity of Tawk.to for the visitor and the routing/SLA depth of a helpdesk for the team.

## 2. Problem statement

Teams that support customers through a plain chat widget face:

1. Conversations land in one shared inbox with no ownership — customers are answered twice or not at all.
2. No classification — billing, technical and sales questions are mixed together.
3. No routing — managers assign by hand in a group chat.
4. No measurement — nobody knows first-response time, backlog or satisfaction.
5. Vendor lock-in and per-seat cost for tools that do not fit local channels and workflows.

## 3. Goals and non-goals

### Goals

- G1. Visitor starts a chat from any website with a one-line script and gets an answer in real time.
- G2. Every conversation becomes a ticket with status, priority, category, tags, owner and history.
- G3. Tickets are routed to a team by configurable rules and assigned to an agent by a pluggable strategy (manual, round-robin, least-loaded, skill-based).
- G4. Managers see workload, SLA risk and quality metrics in real time.
- G5. The system is **customizable and extensible** without rewriting the core: custom fields, rules, strategies, channel adapters.
- G6. Runs on a single small server plus managed MongoDB/Redis, with a clear path to scale out.

### Non-goals (for now)

- Voice/video calls, screen sharing, co-browsing.
- Full CRM (deals, pipelines, invoices).
- Marketplace of third-party apps (a plugin seam is designed, a marketplace is not).
- Native mobile apps (the dashboard MUST be responsive; native apps are out of scope).
- Multi-tenant SaaS billing. The data model leaves room for an `organization_id` later but MVP is **single tenant** (see [Decisions](16-decisions.md) D-004).

## 4. Personas

| Persona | Description | Key needs |
|---------|-------------|-----------|
| **Visitor / Customer** | Anonymous or logged-in user of the host website | Ask a question fast, continue later, get notified of replies, rate the service |
| **Agent** | Support/sales staff answering tickets | Clear queue, fast replies (canned responses), context about the customer, internal notes, no duplicate work |
| **Team Lead / Manager** | Supervises one or more teams | See backlog and SLA risk, reassign, monitor live chats, view reports |
| **Admin** | Configures the system | Users, teams, roles, channels, routing rules, SLA, business hours, custom fields, integrations |
| **Integrator / Developer** | Embeds the widget, calls the API | Stable JS API, webhooks, REST API with tokens |

## 5. Glossary

| Term | Definition |
|------|------------|
| **Channel** | An inbound/outbound conversation source, e.g. `web_chat`, `email`, `contact_form`, later `zalo`, `facebook`. Equivalent to an "inbox". |
| **Contact** | A person we talk to. Created from a visitor (anonymous) and enriched when identified (email, external user id). |
| **Visitor ID** | Random identifier stored in the browser to recognize an anonymous contact across visits. |
| **Ticket** | The unit of work: one support case with a thread of messages, status, priority, owner. |
| **Message** | One entry in a ticket: customer text, agent reply, internal note, bot reply, or system event. |
| **Team** | A group of agents with a shared queue, assignment strategy and business hours. |
| **Assignee** | The agent currently responsible for a ticket (may be empty while in queue). |
| **Category** | Hierarchical classification of the topic (e.g. Billing › Refund). One per ticket. |
| **Tag** | Free-form label; many per ticket. |
| **Routing rule** | Condition → target team (and optionally agent). Decides *where* a ticket goes. |
| **Assignment strategy** | Algorithm that picks *who* in the team gets the ticket. |
| **SLA policy** | Targets for first response and resolution by priority. |
| **Business hours** | Weekly schedule + holidays + time zone used for SLA and availability. |
| **Automation rule** | Event + conditions → actions, configured by admins without code. |
| **Canned response** | Reusable reply template triggered by a shortcut like `/refund`. |
| **CSAT** | Customer satisfaction score (1–5) collected after resolution. |
| **Presence** | Agent availability: `online`, `busy`, `offline`. |
| **Domain event** | Immutable fact published inside the backend (e.g. `ticket.assigned`). |

## 6. Core user journeys

### J1 — Visitor chats during business hours
1. Visitor opens the site; widget loads and shows greeting (optional pre-chat form: name, email, topic).
2. Visitor sends a message → a **ticket** is created (`status=new`, channel `web_chat`).
3. **Routing rules** pick a team (e.g. page `/billing` → Billing team).
4. **Assignment strategy** of that team picks an online agent; the agent gets a real-time notification. *(MVP: routing is by channel default team and the ticket waits in the team queue for an agent to claim it; rules and automatic strategies arrive in V2.)*
5. Agent replies; first-response time is recorded; ticket moves to `open`.
6. Agent sets category/tags/priority, resolves the ticket; visitor receives a CSAT prompt.

### J2 — Visitor writes outside business hours
1. Widget shows "We are offline" and an offline form (name, email, message).
2. A ticket is created with `status=new`, queued in the team's backlog (unassigned or assigned by strategy per config).
3. The visitor gets an email confirmation; agents see it first thing next day with SLA clock respecting business hours.

### J3 — Customer emails support (V2)
1. Email arrives at the support mailbox → `email` channel adapter parses it.
2. If the sender/thread matches an existing ticket, the message is appended; otherwise a new ticket is created.
3. Agent replies in the dashboard; reply is sent by SMTP with threading headers.

### J4 — Transfer between agents/teams
1. Agent A clicks **Transfer**, picks team/agent, writes a handover note.
2. Ticket owner changes, an activity entry and a system message are recorded, SLA continues (not reset).

### J5 — SLA risk and escalation
1. SLA job detects first-response due in < 20 % of the allowed time → `sla_status=at_risk`, lead is notified.
2. On breach → `sla_status=breached`, automation rule may raise priority, reassign, or notify the manager.

### J6 — Manager monitors
1. Manager opens the live board: queue length, agents by presence and load, tickets at risk.
2. Manager can open any ticket read-only or take it over (reassign).

## 7. Scope by phase

| Phase | Theme | Highlights |
|-------|-------|------------|
| **MVP** | Chat + inbox + ownership | Web chat widget, agent inbox (real time), contacts, tickets, statuses/priorities, internal notes, canned responses, teams & roles, manual assignment and claim, attachments, email notifications, basic business hours |
| **V2** | Routing + SLA + insight | Auto-assignment (round-robin, least-loaded), routing rules, categories/tags, SLA policies and timers, automation rules v1, email channel, CSAT, basic reports, custom fields |
| **V3** | Intelligence + omnichannel | AI-assisted classification and replies, knowledge base, Zalo/Facebook adapters, skill-based routing, escalation policies, live supervision, public API tokens + outbound webhooks |

Exact requirement-to-phase mapping is in [02-requirements.md](02-requirements.md).

## 8. Success metrics

| Metric | Target (initial) |
|--------|------------------|
| First response time (median, business hours) | ≤ 2 minutes for chat, ≤ 4 hours for email |
| Resolution rate within SLA | ≥ 90 % |
| Unassigned tickets older than 5 minutes (chat) | < 2 % |
| CSAT (4–5 stars share) | ≥ 85 % |
| Widget load impact on host page | < 50 KB gzipped, no layout shift |
| Message delivery latency (p95, same region) | < 500 ms |

## 9. Assumptions and constraints

- Single organization (tenant), one instance of the API process in production.
- MongoDB and Redis are managed services provided by the team; MongoDB is a replica set (verify before relying on transactions — see [05-data-model.md §9](05-data-model.md)).
- Uploaded files are stored on the application server disk behind a storage abstraction.
- Initial UI languages: Vietnamese and English.
- Data protection obligations: Vietnam Decree 13/2023/ND-CP; GDPR if EU visitors are served. See [11-security.md](11-security.md).
