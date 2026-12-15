# 23 — Customer Data Platform and Import Pipeline

Extends `contacts` ([05 §4.1](05-data-model.md)) into a unified customer profile fed by channels ([22](22-social-channels.md)), forms, API and **Excel/CSV imports with dynamic schema**, cleaned through a Bronze → Silver → Gold pipeline with AI assistance for values that rules cannot repair. Consumers: segments and campaigns ([24](24-marketing-campaigns.md)), AI answers ([21](21-ai-knowledge-contexthub.md)).

## 1. Principles

1. **Schema is per workspace and dynamic.** No fixed customer columns beyond a tiny core (`id`, `workspace_id`, timestamps, `status`).
2. **Raw data is never lost.** Bronze keeps the original cell values; every change is traceable.
3. **Rules first, AI last.** Deterministic cleaning handles the bulk; AI only gets cells that rules reject, and its output is re-validated by the same rules.
4. **AI may answer "cannot fix".** Guessing a phone number is worse than leaving it empty, because campaigns would reach the wrong person.
5. **Consent is a first-class field**, per channel and purpose, with provenance.
6. **Personal data minimisation** when calling an LLM: send only the failing cell plus its field type, never the whole row.

## 2. Dynamic schema

`field_definitions` (workspace-scoped; extends `custom_field_definitions`): `key` (snake_case, unique), `label`, `type` (`text`, `number`, `boolean`, `date`, `datetime`, `select`, `multi_select`, `phone`, `email`, `url`), `options` (for selects), `is_identifier` (used for identity matching: phone, email, external id), `is_pii`, `is_filterable` (maintained index/materialised path for segments), `validation` (regex/range/required), `normalizer` (e.g. `phone_vn`, `email_lower`, `date_dmy`), `created_by`, `deleted_at`.

Rules: field count and filterable-field count are plan gauges (`cdp_custom_fields`, `cdp_filterable_fields`); renaming changes only `label`; deleting is soft (data kept for 30 days, restorable); changing type requires a migration job with a preview of rows that would fail.

Storage: `customers.attributes` map keyed by field `key`; hot filters use a dedicated indexed structure (`customer_index` documents or Atlas/OpenSearch) built only for `is_filterable` fields, so unbounded dynamic keys never create unbounded indexes.

## 3. Import wizard

1. **Upload** `.xlsx`, `.xls`, `.csv` (size/row limits per plan; magic-byte and macro checks; no formula evaluation, treat formulas as their cached value; guard against CSV/formula injection when exporting later).
2. **Choose sheet** and header row (auto-detected, editable); preview 20 rows; detect encoding and delimiter for CSV.
3. **Map columns**: for each source column choose *existing field*, *create new field* (key, type, flags) or *ignore*. Example: column A "SĐT" → create `phone_number` (`phone`, identifier). Suggested mappings from header names and sample values; saved as a reusable **mapping template**.
4. **Options**: identifier(s) for matching, duplicate policy (skip / update empty fields only / overwrite / merge), default consent status (explicit choice: unknown / opted-in with evidence note), tags/list name to attach.
5. **Dry run**: counts of valid, auto-fixed, needs-review, rejected, duplicates; sample issues.
6. **Run** as background job with progress, pause/cancel, **rollback of the whole batch** while Gold changes are still attributable.
7. **Review queue** for rows that need a human; downloadable error report.

`import_batches`: file hash, uploader, mapping snapshot, counters per layer, status, started/finished, rollback state.

## 4. Medallion layers

| Layer | Collection | Content | Mutability |
|-------|------------|---------|------------|
| Bronze | `raw_records` | Row exactly as read (`batch_id`, `sheet`, `row_no`, `cells` keyed by source column) | Append-only, retained per policy, purged with batch |
| Silver | `clean_records` | Typed and normalised values per mapped field; per-value `quality`: `valid`, `fixed_rule`, `fixed_ai`, `needs_review`, `invalid`; `original`, `reason`, `confidence`, `fixer` | Rewritten by pipeline reruns |
| Gold | `customers` (+ `customer_identities`, `customer_events`, `consents`) | Unified profile after identity resolution and merge | Updated only from Silver rows that meet the quality gate or were approved |

Quality gate to Gold: identifier fields must be `valid` or `fixed_*` with confidence ≥ threshold (default 0.9) or approved by a person; other fields may enter as `needs_review` flagged but never used for sending until resolved.

Lineage: every Gold attribute stores `source` (import batch/channel/form), `updated_at`, and a pointer to its Silver record; the profile page shows "where did this value come from".

## 5. Cleaning stages

1. **Structural:** trim, unicode normalise (NFC), collapse whitespace, strip invisible characters, split merged cells, drop empty rows.
2. **Deterministic normalisation:** phone → E.164 using a phone library with Vietnam as default region (handles `+84`, leading `0`, separators, `84` prefix, landline vs mobile); email lowercased and syntax/MX-ish checks (no probing); dates parsed with an explicit per-column format; numbers and currency with locale; Vietnamese names title-cased with diacritics preserved.
3. **Vietnamese spelled digits:** dictionary pass converts words (`không`, `chín`, `bốn`, `tư`, `mươi`...) and common OCR/typing slips into digits before giving up.
4. **Validation:** per field rules and type checks; result `valid` or `invalid`.
5. **AI repair (only for `invalid`):** batched, bounded by plan credits. Prompt contains field type, locale, the raw value and a strict output schema `{value|null, confidence, reason}`. The response is re-validated by stage 4; rejected output becomes `needs_review`. Instruct the model to return `null` when digits are missing or ambiguous.
   - Example: `0chin,.214bốn` reads as `0 9 … 2 1 4 4`, too few digits for a mobile number, so the correct outcome is `null` + `needs_review`, not an invented number.
   - Example: `O9O1 234 567` (letter O instead of zero) → `0901234567`, confidence high.
6. **Duplicate detection:** exact on identifiers; fuzzy suggestions (name + phone suffix, email local-part similarity) listed for review, never auto-merged below the merge threshold.

AI controls: data minimisation, per-workspace opt-in (`cdp_ai_cleaning` flag), credit accounting through `ai_credits_per_month` (cost estimate shown before the run), response cache keyed by (field type, raw value hash), full audit of prompts/outputs metadata (not raw PII in logs), and a global kill switch. Provider choice follows Q18.

## 6. Identity resolution and consent

- `customer_identities`: `(type, value_normalized)` where type ∈ `phone`, `email`, `external_id`, `facebook_psid`, `zalo_user_id`, `visitor_id`; unique per workspace.
- Matching: an incoming profile (import row, channel contact, form) attaches to a customer when an identifier matches. Matching on two different customers triggers a **merge proposal** instead of an automatic merge (auto-merge only for exact phone+email match, configurable). Merge is reversible for 30 days (keeps before-image).
- `consents`: `(customer_id, channel, purpose, status: opted_in|opted_out|unknown, source, evidence, at, by)`; unsubscribe events from email links, Zalo/Facebook opt-out, and manual changes update it; campaigns only target `opted_in` (policy per workspace may allow `unknown` for transactional purposes only).
- Data subject requests: export and delete a customer across layers, including Bronze rows (Nghị định 13/2023, see [11](11-security.md)).

## 7. Segments

Saved, dynamic or static (snapshot) lists built from conditions on attributes, tags, consent, channel availability (`has_email`, `has_zalo`, `has_facebook_psid_with_open_window`), activity (last message, ticket count) and imported lists. Evaluated against the filterable index; preview count and sample; size caps per plan. Segment membership is computed at send time for campaigns (plus freeze option).

## 8. API summary

`GET/POST/PATCH/DELETE /cdp/fields`; `POST /cdp/imports` (upload) → `GET /cdp/imports/{id}/preview`, `PUT .../mapping`, `POST .../dry-run`, `POST .../run`, `POST .../rollback`; `GET /cdp/imports/{id}/issues`, `POST /cdp/review/{id}/resolve`; `GET/PATCH /customers`, `GET /customers/{id}/timeline`, `POST /customers/merge`, `POST /customers/{id}/unmerge`; `GET/PUT /customers/{id}/consents`; `GET/POST /segments`, `POST /segments/{id}/preview`. All plan-gated (`cdp`, `cdp_custom_fields`, `cdp_records`, `import_rows_per_month`, `cdp_ai_cleaning`).

## 9. Plan integration

Gauges: `cdp_records` (customers stored), `cdp_custom_fields`, `cdp_filterable_fields`, `segments`; meter `import_rows_per_month` (bucket `import_rows`); AI repair cost through `ai_credits`. Existing `contacts` migrate into `customers` (same ids) with a backward-compatible API.

## 10. Reliability and performance

Import in chunks (e.g. 1,000 rows) with idempotent chunk keys; resumable after crash; worker concurrency limits per workspace to avoid noisy neighbours; streaming parse (no whole file in memory); target: 100k rows imported and cleaned (rules only) in minutes, AI repair asynchronous and rate limited. Retention: Bronze 90 days by default (configurable by plan), Silver/Gold per policy.

## 11. Testing

Table-driven normaliser tests (hundreds of real-world Vietnamese phone/email/date variants), property tests (normalisation idempotent), AI repair with a fake LLM (null answers, hallucinated numbers rejected by validation), import e2e (multi-sheet, wrong header row, encoding), rollback, merge/unmerge, consent enforcement, tenant isolation, load test with 200k rows. E2E-14: upload Excel → map columns incl. new field → dry run → run → review queue → segment → count correct.

## 12. Requirements and open questions

IDs `FR-CDP-001…` in [02 §1.16](02-requirements.md). Open: Q24 (expected rows per workspace and per plan), Q25 (default behaviour for rows AI cannot fix: queue vs skip), Q26 (legal basis and wording for importing third-party lists; who warrants consent), Q27 (storage engine for filterable index: Mongo-only vs search engine).
