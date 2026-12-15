# 24 — Marketing Campaigns (Email, Zalo, Facebook)

Create a campaign, design the email, pick recipients from CDP segments ([23](23-cdp-data-pipeline.md)), and send through email, Zalo and Facebook with full consent, window and cost enforcement. Channels from [22](22-social-channels.md); billing from [18](18-billing-plans-quotas.md).

## 1. Channel capabilities (what a campaign may do)

| Channel | Recipients | Content | Constraints |
|---------|-----------|---------|-------------|
| **Email** | Any customer with a valid email and consent | Fully custom HTML | Needs a bulk-capable provider and an authenticated sending domain (SPF, DKIM, DMARC); unsubscribe link mandatory |
| **Zalo ZNS/ZBS** | By phone number (any Zalo user) | Approved template with fixed variables | Template approval (~1–2 working days), per-template cost, daily quota, 06:00–22:00 sending hours (OTP excepted), promotional tag may be locked on new OAs. Unverified figures, see [22 §1](22-social-channels.md) |
| **Zalo OA broadcast / consultation** | OA followers only | Text/media/list | Free-form only within 48 h of user interaction; otherwise paid/limited |
| **Facebook Messenger** | Only people who already messaged the Page | Marketing Messages (paid) or in-window messages | Cannot message an imported list; window rules; opt-in required |
| **Personal channels** | — | — | **Not available for campaigns** ([22 §4](22-social-channels.md)) |

Consequence: the audience step must show, per customer, **which channels they are eligible for** and why others are not (no consent, no identifier, window closed, not a follower).

## 2. Email provider decision

Research (Cloudflare docs, 2026-12-15): Cloudflare Email Service states it is intended for **transactional** email, plans to support marketing/bulk tooling later, and starts new accounts with conservative daily limits that grow with sending reputation. Therefore D-025: campaign email goes through a separate `CampaignMailProvider` port; transactional mail (notifications, invites, reset) stays on Cloudflare ([12](12-development.md)). Candidate providers to evaluate (Q28): Amazon SES, SendGrid, Mailgun, Postmark (transactional-only), Resend; criteria: price per 1,000, per-tenant sending domains and subaccounts, bounce/complaint webhooks, IP warm-up, dedicated IPs, API for domain verification. Each workspace verifies its own sending domain; a shared fallback domain with stricter limits can serve Free/low plans.

## 3. Domain model (workspace-scoped)

- `campaigns`: name, objective, status (`draft`, `scheduled`, `sending`, `paused`, `completed`, `cancelled`, `failed`), steps, audience (segment id or snapshot), schedule, timezone, created_by, approval state, totals.
- `campaign_steps`: one per channel message: `channel`, `content_ref`, `fallback_of` (e.g. ZNS first, email if undeliverable), delay, send window.
- `message_templates`: `channel`, `name`, `subject`, `design` (blocks JSON), `html`, `text`, `variables`, `external_template_id` (ZNS), `approval_status`, versions.
- `campaign_recipients`: `campaign_id`, `customer_id`, `channel`, `address`, `status` (`queued`, `skipped_<reason>`, `sent`, `delivered`, `opened`, `clicked`, `replied`, `bounced`, `complained`, `failed`, `unsubscribed`), `provider_message_id`, `cost`, timestamps. Unique on `(campaign_id, customer_id, step)` for idempotency.
- `suppression_list`: per workspace and channel, from unsubscribe, hard bounce, complaint, manual.
- `sending_domains`: domain, DNS records, verification state, reputation notes.

## 4. Email design

- **Editor:** block-based drag-and-drop (text, image, button, columns, divider, social, footer) producing MJML (or equivalent) compiled to table-based, client-safe HTML plus a plain-text part; **HTML import/edit** mode for advanced users with sanitisation (no scripts, no external forms).
- **Brand kit** per workspace: logo, colours, fonts (web-safe fallbacks), default footer with legal address.
- **Personalisation:** `{{customer.first_name}}`, any dynamic field, default values, conditional blocks; unknown variables fail validation before send.
- **Quality checks:** subject/preheader length, missing alt text, broken links, image weight, spam-word hints, dark-mode preview, desktop/mobile preview, **test send**.
- **Compliance:** unsubscribe link and `List-Unsubscribe` one-click headers injected automatically; physical sender identity from workspace settings; tracking pixel and link wrapping optional per workspace (privacy).
- **Images/assets:** uploaded through the storage port with size caps; served from a tenant-safe CDN path.

## 5. Sending engine

1. **Resolve audience** at start (or frozen snapshot), de-duplicate by customer and address, then apply filters in order: consent → suppression → identifier validity → channel eligibility → quota/cost check → frequency cap (max N campaign messages per customer per period).
2. **Preflight report:** counts per outcome and per channel, estimated cost, quota impact, warnings (new domain volume, template pending approval). Sending requires the user to confirm the report; optional approval step for managers.
3. **Queue:** jobs per recipient batch with per-channel, per-account and per-workspace rate limits; ZNS respects 06:00–22:00 and daily quota; email respects provider and warm-up caps; Facebook respects window and Marketing Messages rules.
4. **Delivery tracking:** provider webhooks (email events), Zalo and Meta delivery/read callbacks; status updates are idempotent; bounce/complaint/unsubscribe feed suppression and consent immediately.
5. **Control:** pause/resume/cancel at any time, automatic pause when bounce or complaint rates cross thresholds, retries with backoff, fallback step on failure.
6. **Replies:** customer replies to Zalo/Facebook land in the inbox as conversations linked to the campaign (and AI/auto-reply rules from [21](21-ai-knowledge-contexthub.md) apply).

## 6. Cost, quota and billing

- Meters: `campaign_emails_per_month` (bucket `campaign_emails`), `campaign_zalo_per_month`, `campaign_facebook_per_month`; gauges: `campaigns_active`, `templates`, `segments_in_campaign_audience_max`.
- Pass-through cost (ZNS fee per template, Meta Marketing Messages, extra OA messages): either **customer-funded wallet** (prepaid balance via SePay, [19](19-sepay-payments.md)) or customer's own platform billing; the preflight shows the estimate and blocks when the wallet is insufficient. Decision pending Q22.
- Free plan: no campaigns. Plans differ by monthly sends, channels and domain count.

## 7. Analytics

Per campaign and step: targeted, skipped (by reason), sent, delivered, opened (email, approximate), clicked, replied, unsubscribed, bounced, complained, failed, cost; timeline chart; per-link clicks; comparisons between campaigns; export CSV. Only report what each platform actually returns (e.g. no read receipts where unavailable).

## 8. API summary

`/campaigns` CRUD, `POST /campaigns/{id}/preflight`, `/schedule`, `/pause`, `/resume`, `/cancel`, `GET /campaigns/{id}/recipients`, `/stats`; `/templates` CRUD with `POST /templates/{id}/preview` and `/test-send`; `/sending-domains` create/verify; `/suppressions`; public `GET/POST /u/{token}` unsubscribe endpoints (no auth, signed token, rate limited).

## 9. Security and compliance

Signed unsubscribe tokens, per-workspace sender verification (no spoofing of other tenants' domains), HTML sanitisation, link-redirect allow rules against phishing abuse, abuse monitoring (sudden volume, complaint spikes) with platform-level suspension controls ([20](20-platform-admin.md)), audit of sends, approval workflow, consent evidence retained. Vietnamese rules on personal data and advertising messages apply; legal review before launch (Q29).

## 10. Testing

Template compiler tests (client-safe HTML snapshots), variable validation, audience filter matrix (consent/suppression/window/eligibility), idempotent resend after crash, rate limit and quiet-hour tests, webhook replay, unsubscribe flow, quota/wallet enforcement, load test 100k recipients with a fake provider. E2E-15: build email → pick segment → preflight → send to fake provider → events update stats → unsubscribe suppresses next campaign.

## 11. Requirements and open questions

IDs `FR-CMP-001…` in [02 §1.17](02-requirements.md). Open: Q28 email provider, Q29 legal review of marketing messaging and consent, Q30 wallet vs customer's own billing for pass-through costs (with Q22), Q31 frequency-cap defaults, Q32 whether SMS joins as a fallback channel.
