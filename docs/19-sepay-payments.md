# 19 — Payments with SePay (VietQR bank transfer)

KConnect collects subscription payments by **bank transfer confirmed through SePay**: the customer scans a VietQR (or types the transfer details), SePay watches our receiving bank account and calls our webhook, and we match the transfer to an invoice. There is no card vault and no stored payment method; recurring charges are **not automatic**: every renewal is a new invoice the customer pays ([18 §4](18-billing-plans-quotas.md)).

> **Verified against `docs.sepay.vn` (T6.8.1, 2026-12-15):** Webhook authentication uses `Authorization: Apikey <key>`, payload keys (`id`, `gateway`, `transactionDate`, `accountNumber`, `subAccount`, `code`, `content`, `transferType`, `description`, `transferAmount`, `accumulated`, `referenceCode`), expected HTTP response is `200` (or `201`) with `{"success": true}` within 30 s, VietQR image URL is `https://qr.sepay.vn/img?acc={acc}&bank={bank}&amount={amount}&des={des}&template=compact`, and the reconciliation REST endpoint is `GET https://my.sepay.vn/userapi/transactions/list` with `Authorization: Bearer <token>` and `account_number`, `transaction_date_min`, `transaction_date_max`, `since_id`, `limit`.

## 1. Flow overview

```mermaid
sequenceDiagram
    autonumber
    participant O as Owner (dashboard)
    participant API as KConnect API
    participant B as Customer bank app
    participant S as SePay
    participant Bank as Our bank account
    O->>API: POST /billing/checkout {plan, interval}
    API->>API: Create invoice (open), payment_code KC7F3K9QXA
    API-->>O: invoice + QR URL + bank details + expires_at
    O->>B: Scan QR (amount + content prefilled)
    B->>Bank: Transfer
    Bank-->>S: Transaction detected
    S->>API: POST /webhooks/sepay (Apikey auth)
    API->>API: Verify, store, match code, mark paid (atomic)
    API->>API: Activate/renew subscription, grant buckets
    API-->>S: 200 {"success": true}
    API-->>O: Realtime billing.invoice_paid + email receipt
```

## 2. Configuration (environment)

| Variable | Purpose |
|----------|---------|
| `SEPAY_ENABLED` | Feature flag (`true`/`false`); when false checkout shows "contact sales" |
| `SEPAY_BANK_CODE` | Bank short name/alias/BIN used by QR image (verified: e.g. `Vietcombank`, `VCB`, `MB`) |
| `SEPAY_ACCOUNT_NUMBER` | Receiving account number (can be a comma-separated list for several accounts) |
| `SEPAY_ACCOUNT_NAME` | Account holder name shown to payers |
| `SEPAY_WEBHOOK_API_KEY` | Secret that SePay sends as `Authorization: Apikey <key>` (min 32 random chars) |
| `SEPAY_WEBHOOK_SECRET` | Optional HMAC secret for `X-SePay-Signature` / `X-SePay-Timestamp` defense-in-depth |
| `SEPAY_API_TOKEN` | Bearer token for SePay's User API `GET https://my.sepay.vn/userapi/transactions/list` (reconciliation poller) |
| `SEPAY_QR_BASE_URL` | Default `https://qr.sepay.vn/img` (verified) |
| `PAYMENT_CODE_PREFIX` | Prefix configured in SePay's "payment code" option, default `KC` |
| `INVOICE_EXPIRY_HOURS` | Default `72` |
| `SEPAY_IP_ALLOWLIST` | Optional comma-separated list of [SePay source IPs](https://developer.sepay.vn/vi/dia-chi-ip), including IPv6 |

Secrets live in env files only ([12-development.md](12-development.md)); `.env.example` has placeholders. A separate sandbox account/webhook is used for staging; production keys never reach staging.

SePay offers separate [authentication methods](https://developer.sepay.vn/vi/sepay-webhooks/xac-thuc). Select API Key for a direct webhook. If the sender also signs requests, configure `SEPAY_WEBHOOK_SECRET` and supply `X-SePay-Timestamp` in seconds and `X-SePay-Signature` as `sha256=<hex>`. Both checks must then pass.

SePay dashboard setup (documented step list in the runbook): link the bank account → create a webhook → URL `https://<api-domain>/api/v1/webhooks/sepay`, event "money in", auth type **API Key**, "only send when content contains a payment code" ON, payment-code prefix `KC` → test with SePay's "send sample" tool.

## 3. Payment code

- Format: `KC` + 8 characters from `23456789ABCDEFGHJKLMNPQRSTUVWXYZ` (no `0/O/1/I`), uppercase, generated with a CSPRNG; unique across the platform (`invoices.payment_code` unique index). 32⁸ ≈ 10¹² combinations.
- Printed in the QR "content" (`des`) field and shown as a copy-able string. Banks may strip spaces/dashes or add text, so matching is by **substring** after normalization (uppercase, remove spaces, hyphens, dots, Vietnamese diacritics).
- A code belongs to exactly one invoice; regenerating an invoice voids the old code (kept for audit and late-payment handling).

## 4. Data model

### `invoices` (tenant)
```ts
{ _id, workspace_id, number: 'INV-202612-000123' (unique, platform sequence),
  kind: 'subscription'|'upgrade'|'addon'|'credit_note',
  subscription_id, plan_id, price_id, interval, period_start, period_end,
  lines: [{ description, quantity, unit_amount, amount, ref_type, ref_id }],
  subtotal, discount_total, tax_total, total, currency: 'VND',
  amount_paid, amount_remaining, overpaid_amount,
  status: 'open'|'paid'|'expired'|'void'|'refunded',
  payment_code (unique), payment_method: 'sepay_bank_transfer'|'manual'|'credit',
  due_at, expires_at, paid_at?, voided_at?, void_reason?,
  billing_snapshot: { company_name, tax_code, address, invoice_email },
  created_by, created_at, updated_at, version }
```
Indexes: `{payment_code:1}` unique; `{number:1}` unique; `{workspace_id:1, created_at:-1}`; `{status:1, expires_at:1}`.

### `payment_transactions` (platform — every webhook/API-fetched bank transaction)
```ts
{ _id, sepay_id: number (unique), gateway, account_number, sub_account?, transaction_date,
  transfer_type: 'in'|'out', transfer_amount: number, accumulated?, code?, content, reference_code?, description?,
  source: 'webhook'|'poller'|'manual_import',
  auth_ok: boolean,
  status: 'received'|'matched'|'partially_matched'|'unmatched'|'ignored'|'duplicate'|'error',
  invoice_id?, workspace_id?, matched_by: 'auto'|'admin', matched_at?, credited_amount?, note?,
  raw: object (sanitized, ≤16 KB), received_at, created_at, version }
```
Indexes: `{sepay_id:1}` unique; `{status:1, received_at:-1}`; `{invoice_id:1}`; `{transfer_amount:1, transaction_date:-1}`. Retention: 24 months; payer account numbers inside `content` are masked in the admin UI.

### `payments` (tenant)
`{ workspace_id, invoice_id, transaction_id?, amount, direction: 'in'|'out', method, paid_at, recorded_by?, note? }` — an invoice may have several payments (partial payments).

### `workspaces.credit_balance` (integer VND)
Overpayments and admin credits; applied automatically to the next invoice before QR generation (invoice shows `credit_applied`).

## 5. Webhook endpoint

`POST /webhooks/sepay` — public route (no JWT, no CSRF), excluded from the response envelope's pagination but returns SePay's expected body `{"success": true}` on every **accepted** call with HTTP 200 within 30 seconds. SePay also accepts 201. See [webhook delivery](https://developer.sepay.vn/vi/sepay-webhooks/tich-hop-webhook).

### 5.1 Security checks (in order)

1. Body-size limit 64 KB; request must be `application/json`; keep the raw body for HMAC.
2. Rate limit per IP (generous: 120/min) and optional IP allow-list.
3. Authenticate: header `Authorization: Apikey <SEPAY_WEBHOOK_API_KEY>` compared with `crypto.timingSafeEqual`. If HMAC headers are enabled also verify `HMAC-SHA256(secret, timestamp + "." + rawBody)` and reject timestamps older than 5 minutes (replay). Failure → `401`, log (no body), increment alert counter.
4. Validate payload with Zod (`transferType`, `transferAmount` as positive **integer**, `accountNumber`, `id`, `content`, `transactionDate`). Invalid → `400`.
5. `accountNumber` MUST equal a configured receiving account; otherwise store as `ignored` and return `200`.

### 5.2 Processing pipeline (`HandleSepayTransactionUseCase`)

1. **Idempotent insert**: `insertOne` into `payment_transactions` with `sepay_id` unique. Duplicate key → return `200` immediately (SePay retries are safe). The insert happens before any business logic so nothing is lost.
2. If `transfer_type !== 'in'` → `ignored`.
3. **Extract code**: SePay `code` field if non-empty, else regex `PAYMENT_CODE_PREFIX + [A-Z2-9]{8}` over the normalized `content`. None → `unmatched` + admin queue + alert.
4. **Find invoice** by `payment_code` (any status except `void` older than 30 days). Not found → `unmatched`.
5. **Apply payment atomically**:
   - `findOneAndUpdate({_id, status: {$in: ['open','expired']}}, {$inc: {amount_paid: amt}, $set: {...}})` computing the new `amount_remaining`;
   - `amount_paid ≥ total` → status `paid` (`paid_at`), `overpaid_amount = amount_paid − total` credited to `workspaces.credit_balance`;
   - `amount_paid < total` → stays `open`, tx `partially_matched`, owner notified "short by X VND, transfer the remainder with the same content";
   - invoice `paid`/`void` already → tx `duplicate`/`unmatched` (money received twice → credit to balance + admin flag).
6. Insert `payments` row; emit `invoice.paid`.
7. `ApplySubscriptionPaymentUseCase` (idempotent, key = `invoice_id`) activates/renews/upgrades, creates buckets ([18 §4–5](18-billing-plans-quotas.md)), lifts suspension. If this step fails after the invoice is marked paid, the transaction is flagged `error` and the **PaymentReconcileJob** retries it (the job also fixes `paid` invoices whose subscription was not updated).
8. Respond `200 {"success": true}`. Typical latency target < 300 ms; heavy side effects (emails, realtime) run after the response via events.

### 5.3 Late and odd payments

| Case | Behaviour |
|------|-----------|
| Paid after `expires_at`, invoice still `expired` ≤ 30 days, price unchanged | Accept and apply, flag `late`. |
| Paid after void/regeneration (old code) | Record `unmatched`; admin can reassign to the new invoice. |
| Wrong amount, correct code | Under: partial (above). Over: credit balance. |
| Correct amount, no/garbled code | `unmatched`; owner can submit "I paid" with the SePay reference → creates an admin task; admin matches manually (§7). |
| Transfer to a different workspace's code | Applies to that invoice (code is the identity); no cross-checks possible with bank data. |
| Refund requested | Manual bank transfer by finance; admin records `payments.direction='out'` and a credit-note invoice; subscription effects handled via admin action. |

## 6. Fallback reconciliation (poller)

Webhooks can be missed (downtime, SePay retries exhausted). `SepayPollerJob` (every 10 min, single-runner lock) calls SePay's transactions API with `SEPAY_API_TOKEN` for the window `[last_cursor − 1 h, now]` using `account_number`, `transaction_date_min`, `transaction_date_max` and `limit` on the [SePay v1 list endpoint](https://developer.sepay.vn/vi/sepay-api/v1/api-giao-dich) and feeds each item through the same pipeline (`source='poller'`); the unique `sepay_id` makes it idempotent. A cursor is stored in `platform_settings`. Alert if the poller finds transactions that the webhook never delivered (indicates webhook trouble).

## 7. Admin tooling (see [20](20-platform-admin.md) §3)

- **Transactions inbox** with filters (status, date, amount, code, workspace) and CSV export.
- **Unmatched queue**: assign a transaction to an invoice (reason required, audited), mark ignored, or credit to a workspace balance.
- **Invoice actions**: void, extend expiry, regenerate code, mark paid manually (cash/other bank, requires reference + reason), issue credit note.
- **Daily reconciliation report**: sum of bank transactions vs sum of paid invoices vs credit balance changes; mismatch alert.

## 8. QR and payment page

QR image URL (built server-side, never from client input) uses the [VietQR image parameters](https://developer.sepay.vn/vi/tien-ich-khac/tao-qr-code).

```
https://qr.sepay.vn/img?acc={SEPAY_ACCOUNT_NUMBER}&bank={SEPAY_BANK_CODE}&amount={total_remaining}&des={payment_code}
```

Payment page (`/settings/billing/invoices/:id/pay`) shows: QR, bank name, account number and holder, exact amount, transfer content (copy buttons), countdown to expiry, status that updates in real time (socket `billing.invoice_paid`) with a polling fallback every 5 s via `GET /billing/invoices/:id/status`. After paid: success state, receipt download, next-step link. Accessible (text alternative to QR; high-contrast copy fields).

## 9. Test strategy

| Test | Detail |
|------|--------|
| Unit | Code generation (charset, uniqueness), normalization (spaces, diacritics, lowercase), code extraction, amount parsing |
| Webhook auth | Missing/invalid key → 401; replayed timestamp → 401; valid → 200 (T-PAY-01) |
| Idempotency | Same `id` posted 10× concurrently → one payment, one activation (T-PAY-02) |
| Matching | Exact, over, under + remainder, expired-late, wrong account, `out` transfer, unknown code (T-PAY-03…07) |
| Atomicity | Crash between "invoice paid" and "subscription applied" → reconcile job completes it (T-PAY-08) |
| Poller | Missing webhook recovered; duplicates ignored (T-PAY-09) |
| E2E | Simulated SePay sender script posts to staging; dashboard QR page turns green (E2E-09) |
| Security | No secrets in logs; timing-safe compare; oversized body; malformed JSON |

[SePay Test Mode](https://developer.sepay.vn/vi/sepay-webhooks/test-mode/so-sanh-voi-live) uses isolated sample transactions. Configure its own webhook, account and API credentials in staging, create a simulated incoming transfer for the invoice code, and check the delivery history, invoice, subscription and daily reconciliation. The local simulator exercises KConnect independently of that provider test.

A development helper `npm run sepay:simulate -- --code KCXXXXXXXX --amount 299000` posts a signed fake webhook to the local API.

## 10. Operations

- Alerts: webhook 401 spike, unmatched transaction older than 1 h, invoice `paid` without subscription update, poller delta > 0, SePay not reachable.
- Runbook: rotate webhook key (two-key overlap window), recover missed payments (run poller manually), handle disputes (transaction + invoice + audit trail export).
- Privacy: payer names/account numbers appear only inside the bank's `content`; masked in UI, raw payload purged at 24 months.

## 11. Requirement IDs

`FR-PAY-*` in [02-requirements.md](02-requirements.md) §1.13; tasks in [15-roadmap.md](15-roadmap.md) M5 (S6.8).
