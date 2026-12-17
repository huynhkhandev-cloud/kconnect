# KConnect CDP & Medallion Pipeline Runbook (EPIC-9)

## Medallion Layers
- **Bronze (`raw_records`):** Append-only raw rows exactly as uploaded; never mutated during cleaning.
- **Silver (`clean_records`):** Typed, normalised values with per-cell quality (`valid`, `fixed_rule`, `fixed_ai`, `needs_review`, `invalid`), confidence, and fixer attribution.
- **Gold (`customers`, `customer_identities`, `consents`):** Unified profiles promoted only when identifier fields meet the confidence gate (≥ 0.9) or after human review resolution.

## AI Repair Safeguards
- Data minimisation: `CdpAiRepairAdapter` sends ONLY `{ field_type, locale, raw_value }` — never full customer rows.
- Every AI output is re-validated by stage-4 deterministic normalisers; ambiguous/short phones (e.g. `0chin,.214bốn`) return `null` and enter the Human Review Queue (`GET /api/v1/cdp/imports/:id/issues`).
- Responses are cached by `(field_type, locale, sha256(raw_value))` and metered against `ai_credits`.

## Incident & Privacy Playbooks
- **Batch Rollback:** `POST /api/v1/cdp/imports/:id/rollback` removes Gold customers attributed to that batch without losing Bronze audit history.
- **30-Day Reversible Merge:** `POST /api/v1/customers/:id/unmerge` restores a merged customer and its identities from the saved snapshot within 30 days.
- **Nghị định 13/2023 Data Subject Erasure:** `DELETE /api/v1/customers/:id/dsr-erase` scrubs Gold attributes, identities, consents, Silver `clean_records`, and linked Bronze `raw_records`.
