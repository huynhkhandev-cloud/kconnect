# KConnect AI Knowledge & Auto-Reply Runbook (Context Hub)

## Overview
KConnect integrates with **Trizy Context Hub** via `ContextHubKnowledgeProvider` (`apps/api/src/modules/ai-knowledge/`) for semantic retrieval, grounded agent reply suggestions (`POST /api/v1/tickets/:id/ai/suggest`), and automated customer replies (`AutoReplyService`).

## Key Operational Safeguards
- **SSRF & Transport:** Outbound hub requests are restricted to HTTPS and `CONTEXT_HUB_ALLOWED_HOSTS` (default `context-hub.letridev.cloud`), disallowing private IPs and cross-origin redirects.
- **Credential Storage:** `orgk_*` keys are encrypted at rest with AES-256-GCM (`APP_ENCRYPTION_KEY`) and never returned in API responses or support-mode sessions.
- **PII Redaction:** Emails, Vietnamese/international phone numbers, and 13–19 digit card numbers are stripped before sending queries to Context Hub.
- **Secret Guard:** Documents containing AWS keys, private keys, `orgk_*` keys, DB credentials, or bearer tokens are rejected with HTTP 422 prior to storage or sync.
- **Per-Workspace Circuit Breaker:** 5 consecutive upstream failures trip the circuit breaker for that workspace (cool-down 60s), causing `AutoReplyService` to skip silently and fall through to standard human routing.

## Incident Playbooks

### 1. Context Hub Circuit Breaker Open (`KConnectAiHubCircuitOpen`)
1. Check `GET /api/v1/ai/settings` for the affected workspace (`hub.status`, `hub.last_error`).
2. Verify upstream reachability to `CONTEXT_HUB_BASE_URL` and check for HTTP 429/5xx spikes.
3. Confirm inbound customer tickets are still routing normally to human queues (fail-open design).
4. If the workspace's `orgk_*` key was revoked (`401`/`403`), ask the workspace owner to rotate it in **Settings → AI Knowledge**.

### 2. Knowledge Sync Failures (`KConnectAiSyncFailureSpike`)
1. Inspect failed documents via `GET /api/v1/ai/knowledge?status=error`.
2. Verify document size (≤ 100k chars / ≤ 10 MB upload) and Secret Guard findings.
3. Trigger `POST /api/v1/ai/knowledge/sync-all` or wait for the nightly reconciliation job (`KnowledgeDocumentsService.reconcileConnectedWorkspaces()`).

### 3. AI Credits Exhausted (`ai_credits_exhausted` handoffs)
1. When a workspace exhausts `ai_credits_per_month`, `AutoReplyService` automatically hands off to human agents with an internal note (`reason: ai_credits_exhausted`).
2. Workspace owners can upgrade their plan or purchase an `ai_credits` add-on pack in **Settings → Billing**.
