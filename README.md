<p align="center">
  <img src="docs/assets/banner.svg" alt="KConnect, a customer care platform for live chat, ticketing, routing and SLA" width="100%">
</p>

<p align="center">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-6-3178c6?logo=typescript&logoColor=white">
  <img alt="NestJS" src="https://img.shields.io/badge/NestJS-12-e0234e?logo=nestjs&logoColor=white">
  <img alt="Next.js" src="https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white">
  <img alt="React" src="https://img.shields.io/badge/React-19-61dafb?logo=react&logoColor=black">
  <img alt="MongoDB" src="https://img.shields.io/badge/MongoDB-replica%20set-47a248?logo=mongodb&logoColor=white">
  <img alt="Socket.IO" src="https://img.shields.io/badge/Socket.IO-4-010101?logo=socketdotio&logoColor=white">
</p>

<p align="center">
  <a href="#what-you-get">Features</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#security">Security</a> ·
  <a href="#roadmap">Roadmap</a> ·
  <a href="docs/README.md">Documentation</a>
</p>

---

**KConnect** is a multi-tenant customer care platform. Messages from a website widget, email, Facebook Pages and Zalo Official Accounts land in one agent inbox, become tickets, get classified and routed, and are tracked against SLA targets until the customer rates the answer.

<p align="center">
  <img src="docs/assets/flow.svg" alt="Messages from web, email, Facebook and Zalo flow into one inbox, then triage, then an agent reply" width="100%">
</p>

## What you get

<table>
<tr>
<td width="50%" valign="top">

### Conversations
- Embeddable Shadow DOM chat widget with pre-chat, proactive triggers and identity verification
- Email, Facebook Messenger and Zalo OA channels
- Real-time updates, presence, read receipts and attachments

</td>
<td width="50%" valign="top">

### Agent workspace
- Unified inbox with saved views, search, bulk actions and merge
- Contacts, canned responses, tags and custom fields
- Public help center and knowledge base

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Operations
- Atomic claim, assign and transfer
- Skill-based routing, business hours and SLA escalations
- Automation rules, CSAT surveys and reports with CSV export

</td>
<td width="50%" valign="top">

### SaaS platform
- Self-serve signup, workspaces and tenant isolation
- Plans, entitlements, quotas and SePay bank-transfer billing
- Platform admin console with audited support access

</td>
</tr>
</table>

AI-assisted ticket classification is built in, behind guardrails.

## Architecture

```mermaid
flowchart LR
    subgraph Clients
        W[Chat widget]
        D[Agent dashboard<br/>Next.js]
    end
    X[Email · Facebook · Zalo]
    A[API<br/>NestJS modules]
    M[(MongoDB)]
    R[(Redis<br/>optional)]

    W <-->|REST · Socket.IO| A
    D <-->|REST · Socket.IO| A
    X <-->|webhooks · send APIs| A
    A --> M
    A -.-> R
```

| Path | Contents |
| --- | --- |
| `apps/api` | NestJS API, realtime gateways, background jobs, migrations |
| `apps/dashboard` | Next.js agent, admin and public help pages |
| `apps/widget` | Lightweight embeddable chat widget |
| `packages/shared` | Contracts shared by all apps |
| `packages/config` | Shared tooling configuration |
| `ops` | Provisioning, deployment and operations assets |

The API is organised by domain module, with ports and adapters around external services. Details are in [Architecture](docs/03-architecture.md) and [Multi-tenancy](docs/17-saas-multitenancy.md).

## Security

- Tenant-scoped data access with an isolation test suite
- Role-based access control and optional two-factor authentication
- Content Security Policy headers and an OWASP ASVS level 2 test suite
- Audit logging, scoped and time-limited support access
- Contact export, erasure and retention controls
- Encrypted backups with restore drills, plus a repository secret scan

See [Security guidelines](docs/11-security.md).

## Roadmap

| Area | Status |
| --- | --- |
| Core chat, ticketing, inbox, routing, SLA | ![built](https://img.shields.io/badge/in_codebase-0f766e) |
| Automation, CSAT, reports, knowledge base | ![built](https://img.shields.io/badge/in_codebase-0f766e) |
| Workspaces, billing, platform admin | ![built](https://img.shields.io/badge/in_codebase-0f766e) |
| Tenant-aware jobs, storage and lifecycle | ![in progress](https://img.shields.io/badge/in_progress-b45309) |
| [AI auto-reply with Context Hub](docs/21-ai-knowledge-contexthub.md) | ![designed](https://img.shields.io/badge/designed-475569) |
| [Customer data platform](docs/23-cdp-data-pipeline.md) and [marketing campaigns](docs/24-marketing-campaigns.md) | ![designed](https://img.shields.io/badge/designed-475569) |
| [Expanded social channels](docs/22-social-channels.md) | ![designed](https://img.shields.io/badge/designed-475569) |

Milestones and open questions: [docs/15-roadmap.md](docs/15-roadmap.md).

## Documentation

| I want to | Read |
| --- | --- |
| Set up and run the project | [Development guide](docs/12-development.md) |
| Follow naming and code rules | [Conventions](docs/04-conventions.md) |
| Integrate with the API or widget | [API reference](docs/06-api-reference.md), [Widget SDK](docs/09-widget-sdk.md) |
| Test and deploy | [Testing](docs/13-testing.md), [Deployment](docs/14-deployment.md) |
| Browse everything | [Documentation index](docs/README.md) |

## License and contact

This is a private project and no open-source license is granted. For questions or bug reports, open an issue in the repository.
