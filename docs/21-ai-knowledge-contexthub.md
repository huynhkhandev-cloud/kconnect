# 21 — AI Knowledge & Auto-Reply (Context Hub Integration)

Lets every workspace curate its own knowledge base and have an AI agent answer customers from it, gated by the plan and metered by the `ai_credits` bucket ([18](18-billing-plans-quotas.md)). Retrieval is delegated to **Trizy Context Hub** (Org Knowledge Engine); answer generation, guardrails, handoff, billing and UX stay in KConnect.

Related: tenancy [17](17-saas-multitenancy.md), plans/quotas [18](18-billing-plans-quotas.md), security [11](11-security.md), decisions D-021/D-022 in [16](16-decisions.md).

## 1. What Context Hub gives us (verified against its source)

Source reviewed: `Context_hub/api` (NestJS), guides in `docs/guides/organization-knowledge-console.md`.

| Capability | Endpoint (base `https://context-hub.letridev.cloud`) | Auth | Notes |
|------------|-----------------------------------------------------|------|-------|
| Ingest text/markdown | `POST /api/v1/organizations/{org}/documents` → `202` | `Bearer orgk_*` scope `ingest:write` | Fields: `source`, `origin`, `externalId`, `title`, `body` (≤ 100,000 chars), `language`, `format` (`text`/`markdown`), `hold`, `sensitivity`, `acl`, `containsPii`, `tags`, `effectiveFrom/To`, `facts`, `events` |
| Upload file | `POST …/documents/upload` | same | PDF, DOCX, XLSX, CSV, JSONL, MD, TXT; ≤ 10 MB; async job |
| Update document | `PATCH …/documents/{id}` | same | |
| Jobs | `GET …/jobs`, `GET …/jobs/{id}`, `POST …/jobs/start` | `ingest:write` | Chunk + embed (`pgvector`), publish unless `hold` |
| Retrieve context | `POST …/context/query` body `{task, filters, limit(1-100), tokenBudget(256-60000)}` | `context:query` | Hybrid BM25 + vector (RRF). Returns `documents, instructions, facts, events, memories, missing[], auditId, diagnostics` with `provenance` per hit |
| Search documents | `POST …/documents/search`, `GET …/documents`, `GET …/documents/{id}` | `context:query` | |
| Record answer | `POST …/memory/outputs` (MCP `record_answer`) | `memory:write` | Links an answer to an `auditId` |
| Audit | `GET …/audit`, `GET …/audit/{id}` | `audit:read` | |
| MCP | `POST /api/v1/organizations/{org}/mcp` | org key | 10 tools; not needed by the backend (REST is enough) |

Hub facts that shape the design:

1. **Retrieval only.** The org engine returns grounded context, not a generated answer. KConnect generates the reply (`AnswerGenerator` port).
2. **Org creation is human-only.** `POST /organizations` requires a cookie session; one account owns one org; `orgk_*` keys are created by the owner. There is **no machine provisioning API** today.
3. **Rate limit is per source IP** (`org-api:<ip>`, 120 req/min). All KConnect workspaces share the API server's egress IP, so the hub limit would cap the whole platform.
4. `sources` is a fixed list (`crm, email, tickets, notes, git, docs, api-specs, standards, chat`); there is no custom metadata filter, so tenant isolation must come from **one org per workspace**, not from filters inside a shared org.
5. No document **delete** route was found (only `PATCH`, memory delete). **[verify]** before promising "remove source".
6. The private-by-default hub needs tokens; the public OpenAPI (`/openapi.json`) is also behind auth, so request/response shapes above come from source and must be re-verified against a live org (task T7.1.1).

## 2. Integration modes

| Mode | How a workspace gets a hub org | Status |
|------|--------------------------------|--------|
| **A. Bring your own hub org** (MVP) | Workspace owner creates a hub account/org, issues an `orgk_*` key (`context:query`, `ingest:write`), pastes org id + key in *Settings → AI Knowledge* | Works with today's hub |
| **B. Managed** | KConnect provisions one hub org per workspace with a platform service credential | Needs hub changes (S7.6): provisioning API, per-key rate limit |
| **C. Native** | Mongo-based retrieval (Atlas Search/vector) behind the same port | Optional later; keeps the product independent of the hub |

All modes implement `KnowledgeProvider`; KConnect code never imports hub types outside `infrastructure/context-hub/`.

## 3. Architecture

```
modules/ai-knowledge/
  domain/        AiSettings, KnowledgeDocument, AiAnswer, AutoReplyPolicy, ports:
                 KnowledgeProvider { connect(), upsert(), remove(), query(), recordAnswer() }
                 AnswerGenerator   { generate({question, history, context, guardrails}) }
  application/   ConnectHubUseCase, KnowledgeSyncService, AutoReplyService, SuggestReplyService,
                 AiAnswerLogService
  infrastructure/
    context-hub/ ContextHubClient (fetch, timeouts, retry on 429/5xx), ContextHubKnowledgeProvider
    llm/         LlmAnswerGenerator (provider-agnostic; config via env)
    persistence/ mongo repositories (tenant-scoped)
  presentation/  /ai/* controllers
```

Events: listens to `message.created` (sender = contact), emits `ai.answer.sent`, `ai.answer.suggested`, `ai.handoff.requested`, `ai.knowledge.sync_failed`.

## 4. Auto-reply flow

```
visitor message ─► AutoReplyPolicy ──no──► normal routing
                        │yes
                        ▼
        redact PII from query ─► KnowledgeProvider.query(task, limit 8, tokenBudget 4000)
                        │
        no hits / `missing` / low score ──► handoff (assign via routing, canned "an agent will help")
                        │
                        ▼
              consume 1 ai_credit (idempotency key = message_id)  ── exhausted ► handoff + notify admin
                        ▼
              AnswerGenerator (grounded, cites sources, workspace tone/language)
                        ▼
              output guardrails (secret/PII scan, max length, banned topics)
                        ▼
        mode=auto ─► send as bot message (`sender_type='bot'`, labelled "AI assistant")
        mode=suggest ─► store as draft for the agent (one click to send/edit)
                        ▼
              recordAnswer(auditId) + `ai_answers` row (outcome, citations, credits, latency)
```

`AutoReplyPolicy` allows auto-reply only when **all** hold: plan has `ai_auto_reply`; workspace AI `mode='auto'` (or `auto_outside_hours` and business hours closed); channel opted in; ticket not assigned to a human and not `pending/solved`; bot replies on this ticket < `max_replies_per_ticket` (default 5); customer did not ask for a human (keyword list per language) and sentiment is not strongly negative; hub connection healthy. Anything else = no bot reply or suggest-only.

Handoff always: sets `ticket.ai_state='handoff'`, runs normal routing/assignment ([08](08-routing-sla-automation.md)), posts an internal note with the AI's question summary and retrieved sources.

## 5. Data model (tenant-scoped, `workspace_id` first in indexes)

`ai_settings` (one per workspace): `mode: 'off'|'suggest'|'auto'|'auto_outside_hours'`, `channels: [channel_id]`, `provider: 'context_hub'`, `hub: {base_url, org_id, key_ciphertext, key_last4, status: 'unverified'|'ok'|'error', last_checked_at, last_error}`, `guardrails: {max_replies_per_ticket, handoff_phrases, signature, languages, min_hits}`, `updated_by`.

`knowledge_documents`: `workspace_id, title, source ('docs'|'notes'|…), format, body_hash, external_id` (`kc:<workspace_id>:<doc_id>`), `hub_document_id, status ('pending'|'syncing'|'synced'|'error'), version, sensitivity, size_bytes, last_synced_at, error`. Body is kept in KConnect so a hub reconnect or provider switch can re-sync.

`ai_answers`: `workspace_id, ticket_id, message_id (unique), mode, outcome ('sent'|'suggested'|'handoff'|'blocked'), hub_audit_id, citations[{document_id,title}], credits, tokens_in/out, latency_ms, created_at` (TTL per retention policy).

Hub keys are encrypted with `APP_ENCRYPTION_KEY` (AES-256-GCM, [11 §2](11-security.md)), never returned by the API (only `key_last4`), excluded from support-mode views ([20 §4](20-platform-admin.md)).

## 6. API summary (workspace admin/owner unless noted)

| Method & path | Purpose |
|---------------|---------|
| `GET/PUT /ai/settings` | Mode, channels, guardrails |
| `POST /ai/hub/connect` | Validate org id + key by a dry-run query; store encrypted |
| `DELETE /ai/hub` | Disconnect (documents stay in KConnect, marked `pending`) |
| `GET/POST /ai/knowledge`, `PATCH/DELETE /ai/knowledge/{id}` | Manage documents (text/markdown or file upload) |
| `POST /ai/knowledge/{id}/sync`, `POST /ai/knowledge/sync-all` | Force (re)sync; shows job status |
| `POST /ai/knowledge/test-query` | "Try it": returns the retrieved chunks and a generated answer; costs credits |
| `GET /ai/answers` | Answer log with outcome and citations (manager+) |
| `POST /tickets/{id}/ai/suggest` | Generate a draft for the current conversation (agent) |

Errors reuse the billing codes (`402 feature_not_in_plan`, `limit_reached` for documents, `quota_exceeded` for credits).

## 7. Plan integration

New catalog entries ([18 §2](18-billing-plans-quotas.md)):

| Key | Type | Meaning |
|-----|------|---------|
| `ai_knowledge` | flag | Access to AI Knowledge settings and Context Hub connection |
| `ai_suggest_replies` | flag | Draft replies for agents |
| `ai_auto_reply` | flag | Bot answers customers automatically |
| `ai_knowledge_docs` | gauge | Knowledge documents per workspace |
| `ai_credits_per_month` | meter | 1 credit per generated answer or suggestion (test-query counts) |

Illustrative matrix (final numbers with Q9): Free — none; Starter — knowledge + suggest, 10 docs, 200 credits; Business — all, 100 docs, 3,000 credits; Enterprise — custom. Top-ups through add-on packs of `ai_credits`.

Lifecycle rules: downgrade/lapse to a plan without `ai_auto_reply` forces `mode` to `suggest` or `off`; documents over `ai_knowledge_docs` become read-only/not synced (not deleted); credit exhaustion falls back to handoff with an admin notification at 80%/100% ([18 §5](18-billing-plans-quotas.md)).

## 8. Security and privacy

- Customer text sent to the hub as `task` is **redacted** (emails, phones, card-like numbers) first; the hub stores query audit records, so the Terms and privacy page must name the hub as a sub-processor (Q16).
- Documents are scanned with a Secret Guard before upload (API keys, passwords); workspace admins see which document was rejected and why.
- Prompt-injection defence: retrieved text is passed as quoted data; system rules forbid following instructions inside documents or customer messages; output must cite at least one source or the reply is converted to handoff.
- Least privilege keys: only `context:query` and `ingest:write`; reject keys that also carry `org:manage` with a warning.
- Egress: calls only to the configured hub base URL (allow-listed host, https only, no redirects to other hosts) to prevent SSRF through a malicious `base_url`.
- Every AI action is audited in tenant `audit_logs` (`ai.settings.updated`, `ai.hub.connected`, `ai.document.synced`).

## 9. Reliability

Hub client: 5 s timeout for query, 30 s for ingest, exponential retry on `429`/`5xx` honouring `Retry-After`, circuit breaker per workspace (open after 5 failures → handoff instead of waiting). Sync jobs are idempotent by `external_id` and resumable; a nightly reconciliation compares `knowledge_documents` with the hub list and repairs drift. A hub outage never blocks inbound chat; customers fall through to normal routing.

## 10. Testing

Unit: policy matrix, redaction, guardrails, key encryption. Contract: recorded fixtures of hub responses plus a nightly smoke test against a sandbox org. Integration: hub stubbed with a fake server (429, 5xx, slow). Evaluation set: ≥ 50 question/answer pairs per sample knowledge base measuring groundedness and handoff precision; release gate on thresholds. E2E-12: connect hub (fake) → add document → customer asks → bot answers with citation → question outside scope → handoff to agent.

## 11. Requirement IDs and open questions

Requirements `FR-AIK-001…` are in [02 §1.14](02-requirements.md). Open questions Q15–Q19 in [15](15-roadmap.md): managed vs BYO at launch, sub-processor wording, hub SLA/terms for commercial use, LLM provider and cost model for credits, whether a native retrieval fallback is required.
