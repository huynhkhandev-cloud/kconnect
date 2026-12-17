# SaaS billing and retention operations

Use the affected environment's platform console with MFA. The administrative paths below are relative to `/api/v1/admin`. Record the environment, incident ID, timestamps in UTC and request IDs. Use one `Idempotency-Key` per administrative write and reuse it for an identical retry. Keep credentials, raw bank content and unmasked account numbers out of incident reports.

## Monitoring

Scrape each API worker directly at `GET /api/v1/metrics` every 30 seconds with the dedicated `METRICS_BEARER_TOKEN`. The billing series require this token. Enable scheduled jobs on at least one scraped worker and check time synchronization. Load [Prometheus rules](observability/prometheus-alerts.yml) in each environment and import the [Grafana dashboard](observability/billing-dashboard.json) with that environment's Prometheus datasource. Run `promtool check rules ops/observability/prometheus-alerts.yml` before reloading. Confirm the target is up, all event counters are present and the rollover timestamp advances after a five-minute tick.

Route critical alerts to the on-call engineer and warnings to the billing queue. Include finance on payment discrepancies. Counters report events on each worker. A scan can observe the same unresolved transfer more than once. Use transaction and invoice IDs to establish the number of affected customers.

| Signal | Response |
| --- | --- |
| Five webhook 401s in five minutes | Compare the provider delivery history with the API rejection reason. Check the source IP, proxy, key, HMAC and clock. Follow key rotation below. |
| Poll failed or recovered a transaction | Check provider connectivity, token and delivery history. Compare newly ingested rows with expected inbound transfers and the webhook filter. Run recovery if deliveries are missing. |
| Unmatched for over one hour, paid awaiting application, or reconciliation failed | Inspect the finance queue and the next two-minute scan. Follow recovery below if unresolved. |
| Daily mismatch or report failure | Compare the daily report for the prior Vietnam business date with the bank statement. Follow the dispute procedure. The worker checks hourly. |
| Subscription lifecycle failure | Check the hourly worker, database and renewal events. Verify the next run processed the affected invoices and grace periods. |
| Rollover missing or older than 15 minutes, quota failure or drift | Check scheduled jobs, locks and MongoDB. Verify current plan periods and the daily reconciliation of usage events against buckets. Investigate drift before issuing any adjustment. |
| Purge failure | Identify the workspace in the worker log. Check storage and database access and verify the retry below. |

## SePay setup and key rotation

1. In SePay Test Mode, link the staging bank account. Add a money-in webhook for `https://<api-domain>/api/v1/webhooks/sepay`, select API Key and enable the payment-code filter with the configured `PAYMENT_CODE_PREFIX` (default `KC`). Use separate credentials per environment. Verify a sample and a test invoice through delivery history, invoice state and activation.
2. For planned rotation, store the new value as `SEPAY_WEBHOOK_API_KEY`, the current value as `SEPAY_PREVIOUS_WEBHOOK_API_KEY` and a short future ISO 8601 timestamp with timezone as `SEPAY_PREVIOUS_KEY_EXPIRES_AT`. Set both previous-key variables together. Keep the HMAC secret and IP policy in effect during rotation. For suspected compromise, revoke the exposed key immediately and omit the overlap.
3. Reload all receiving workers through the normal release procedure. Confirm readiness before switching SePay to the new key. Check a delivery for HTTP 200, exactly one transaction ID and the expected invoice state. Watch 401s and the next poll.
4. Remove both previous-key variables and reload after verification. The previous key expires automatically at the configured instant. Verify rejection in staging. For rollback within the window, switch SePay back to the known safe previous key, restore it as primary on all workers and clear the overlap pair. Recover missed deliveries.

## Missed transfers

1. Finance checks `GET /payment-transactions` by date, amount or code, then `GET /invoices/:id` and provider history. Compare account, direction, currency, workspace, amount and bank reference. A partial payment may still need the balance with the original code.
2. The poller runs every ten minutes from the last cursor minus one hour, or the previous 24 hours on its first run. For immediate recovery, run `node ops/sepay-recover.mjs --apply` at the release root with the built API and its environment loaded. Explicitly set `MONGODB_URI`, `MONGODB_DB_NAME`, `SEPAY_ENABLED=true`, `SEPAY_ACCOUNT_NUMBER` and `SEPAY_API_TOKEN`. Verify the target database and provider endpoint first. This writes payments and can activate subscriptions and send receipts across all configured accounts.
3. Record fetched, new, duplicate, scanned and recovered counts. Exit 2 reports a skipped step. Wait for the lock holder or check the client configuration before retrying. For exit 1 check provider availability, build and database access. A failed fetch preserves the cursor. Retry through the same command so `sepay_id` deduplicates prior work. The command's counters are local to its process.
4. Verify one payment, applied subscription or add-on, and the next reconciliation. For older transactions outside the window, request a provider redelivery using the original transaction ID. For unresolved inbound payments use `POST /payment-transactions/:id/assign` with `invoice_id`, `/credit` with `workspace_id`, or `/ignore` for confirmed irrelevant transfers. Document the reason and verify the audit entry. Escalate ambiguous ownership to finance.

## Disputes and refunds

1. Finance reconciles the masked transaction, invoice, payments, credits, plan changes and bank evidence against `GET /reconciliation/daily?date=YYYY-MM-DD` (Vietnam date). Capture the discrepancy and request IDs. A super admin exports the relevant CSV via `GET /audit-logs/export` filtered by workspace, actor or action. Review pagination and include unmatched events that predate assignment. Restrict the evidence bundle to the case team.
2. Obtain the finance decision and verify the remaining refundable amount. A workspace credit uses `POST /invoices/:id/credit-note`. For an approved bank refund, confirm the external transfer once, complete `POST /step-up` with password and authenticator code, then record it via `POST /invoices/:id/refund` with integer VND `amount`, bank `reference` and `reason`. Check previous references before retrying.
3. Verify the invoice, credit note, payment ledger, audit entry and recalculated report. Document any remaining variance with its owner before closing the incident.

## Workspace purge

A super admin confirms the workspace ID, typed slug, authorized deletion and any required export before step-up and `POST /workspaces/:id/schedule-deletion` with `confirm_slug` and `reason`. Check `purge_after` and the 30-day grace period. To reverse during grace, use `POST /workspaces/:id/cancel-deletion` with a reason and verify restored access.

The lifecycle worker checks every 15 seconds under a shared lock. After the deadline it removes exports and stored files, then tenant records in batches of up to 250, clears default workspace references and finalizes deletion. On error, restore access to the affected storage or database and let the worker retry. Preserve the job state until the retry succeeds. Confirm the `workspaces.purge` audit entry, workspace removal and resolution of the alert. Escalate any partial deletion to operations.

## Quarterly restore drill

1. Record backup time, newest recoverable snapshot and expected counts. The recovery point target is at most 24 hours. Use provider snapshots for that target alongside the weekly encrypted logical export from `ops/backup/backup-mongodb.sh`.
2. Copy the encrypted archive and adjacent `.sha256` file to an isolated restore host. Load the passphrase as `BACKUP_ENCRYPTION_PASSPHRASE`, set `SOURCE_DB_NAME` to the original namespace, and set `MONGODB_URI` to an isolated MongoDB instance with scratch database permissions. Run `ops/backup/restore-drill.sh /path/to/backup.archive.gz.enc`.
3. Compare all eight collection counts with the backup inventory and check the sampled message, invoice and bank references. Record elapsed time, exit status and removal of the random scratch database. For failure or a restore taking 15 minutes or longer, retain the archive, test a known good copy and escalate the recovery gap.

On 2026-12-17 two isolated MongoDB 8 fixture restores completed in 0–1 seconds at whole-second resolution. Ten documents covered eight collections including one invoice, two payments (one manual refund) and two bank transactions. Wrong passphrase, altered checksum, incorrect namespace, missing bank collection and broken transaction reference each failed the drill. Source payments remained intact and scratch databases were removed. Production-scale timing and actual snapshot age require separate evidence.

## M5 launch checklist

Record each decision with the approver, date and evidence in KCON-350. The [roadmap](../docs/15-roadmap.md) tracks the open questions.

- [ ] Q9 · Product and finance approve the [catalog and limits](../apps/api/src/modules/billing/domain/billing-catalog.constants.ts) and compare the published versions. Seed monthly/yearly VND prices are Free 0/0, Starter 299,000/2,990,000, Business 899,000/8,990,000 and Enterprise 2,990,000/29,900,000.
- [ ] Q10 · Finance confirms VAT mode, applicable rate and external e-invoice owner. Current platform defaults are inclusive with a zero rate. Check a generated invoice against the approved configuration.
- [ ] Q11 · Operations records the SePay Test Mode run, API key and optional HMAC configuration, source IP policy, QR parameters, API polling and a recovered delivery.
- [ ] Q12 · Finance and legal verify the receiving account owner, refund rules, evidence requirements and publication of the approved service, billing and privacy policies.
- [x] Q13 · [D-017](../docs/16-decisions.md) defines a bucket as a metered quota allowance. The usage ledger and rollover implement that decision.
- [ ] Q14 · Product approves the default maximum of three Free workspaces per user, twelve months of inactivity and two weekly warnings before reversible archival.
- [ ] Engineering records the isolation and billing security review, passing CI for SaaS E2E-09 through E2E-11 and the [tenant load results](perf/tenant-load-report.md).
- [ ] Operations verifies live alert delivery, dashboard data, snapshot age and a representative restore within target.
- [ ] Release owner records the approved version, date and sign-off after the preceding items are complete.
