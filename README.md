<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
  <img src="docs/assets/hero-light.svg" alt="KConnect: every conversation, one calm inbox. Web chat, email, Facebook and Zalo, routed to the right person and answered on time." width="100%">
</picture>

<p align="center">
  <a href="#what-it-does"><b>What it does</b></a>&nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#architecture"><b>Architecture</b></a>&nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#security"><b>Security</b></a>&nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#roadmap"><b>Roadmap</b></a>&nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="docs/README.md"><b>Docs</b></a>
</p>

<p align="center">
  <img alt="TypeScript 6" src="https://img.shields.io/badge/TypeScript_6-1f2937?style=flat-square&logo=typescript&logoColor=ff8a3d">
  <img alt="NestJS 12" src="https://img.shields.io/badge/NestJS_12-1f2937?style=flat-square&logo=nestjs&logoColor=ff8a3d">
  <img alt="Next.js 16" src="https://img.shields.io/badge/Next.js_16-1f2937?style=flat-square&logo=nextdotjs&logoColor=ff8a3d">
  <img alt="React 19" src="https://img.shields.io/badge/React_19-1f2937?style=flat-square&logo=react&logoColor=ff8a3d">
  <img alt="MongoDB" src="https://img.shields.io/badge/MongoDB-1f2937?style=flat-square&logo=mongodb&logoColor=ff8a3d">
  <img alt="Socket.IO 4" src="https://img.shields.io/badge/Socket.IO_4-1f2937?style=flat-square&logo=socketdotio&logoColor=ff8a3d">
</p>

<br>

> **Your customers write from everywhere. Your team answers from one place.**
> KConnect is a multi-tenant customer care platform: every message becomes a ticket, every ticket finds an owner, and every owner can see the clock.

<br>

## What it does

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/features-dark.svg">
  <img src="docs/assets/features-light.svg" alt="Unified channels, SLA clocks, skill-based routing, automation, SaaS billing and security" width="100%">
</picture>

<details>
<summary><b>The full feature list</b></summary>

<br>

| | |
| --- | --- |
| **Conversations** | Shadow DOM chat widget with pre-chat, proactive triggers and identity verification; email, Facebook Messenger and Zalo OA channels; presence, read receipts, attachments |
| **Agent workspace** | Unified inbox with saved views, search, bulk actions and merge; contacts, canned responses, tags, custom fields |
| **Operations** | Atomic claim, assign and transfer; skill-based routing, business hours, SLA escalations; automation rules |
| **Insight** | CSAT surveys, reports with CSV export, AI-assisted ticket classification behind guardrails |
| **Self-service** | Public help center and knowledge base |
| **SaaS** | Self-serve signup, workspaces, plans, quotas, SePay billing, platform admin console |

</details>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/journey-dark.svg">
  <img src="docs/assets/journey-light.svg" alt="Message, ticket, triage, reply inside SLA, then rating" width="100%">
</picture>

## Architecture

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#fff1eb','primaryBorderColor':'#ff4b0b','primaryTextColor':'#111827','lineColor':'#ff6a1a','clusterBkg':'transparent','clusterBorder':'#94a3b8'}}}%%
flowchart LR
    subgraph Clients
        W([Chat widget])
        D([Agent dashboard<br/>Next.js])
    end
    X([Email · Facebook · Zalo])
    A{{API<br/>NestJS modules}}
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

The API is organised by domain module, with ports and adapters around external services. See [Architecture](docs/03-architecture.md) and [Multi-tenancy](docs/17-saas-multitenancy.md).

## Security

- **Tenant isolation** enforced in repositories and covered by an isolation test suite
- **Access control** with roles, optional two-factor authentication, and scoped, time-limited support access
- **Hardening** through CSP headers and an OWASP ASVS level 2 test suite
- **Accountability** with audit logs, contact export, erasure and retention controls
- **Recovery** with encrypted backups and restore drills, plus a repository secret scan

Read the [Security guidelines](docs/11-security.md).

## Roadmap

| | Stage | Area |
| :---: | --- | --- |
| ● | In codebase | Chat, ticketing, inbox, routing, SLA |
| ● | In codebase | Automation, CSAT, reports, knowledge base |
| ● | In codebase | Workspaces, billing, platform admin |
| ◐ | In progress | Tenant-aware jobs, storage and lifecycle |
| ○ | Designed | [AI auto-reply with Context Hub](docs/21-ai-knowledge-contexthub.md) |
| ○ | Designed | [Customer data platform](docs/23-cdp-data-pipeline.md) and [marketing campaigns](docs/24-marketing-campaigns.md) |
| ○ | Designed | [Expanded social channels](docs/22-social-channels.md) |

Milestones and open questions live in [the roadmap](docs/15-roadmap.md).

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
