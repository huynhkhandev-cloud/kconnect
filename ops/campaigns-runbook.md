# KConnect Marketing Campaigns Runbook (EPIC-10)

## Architecture & Compliance (D-025)
- **Bulk Email Separation:** Marketing campaigns dispatch through `CampaignMailProvider` (`apps/api/src/modules/campaigns/`), keeping transactional emails (password resets, invites, notifications) isolated on Cloudflare Email Service.
- **Personal Channels Excluded:** `CAMPAIGN_CHANNELS` strictly allows `email`, `zalo_zns`, `zalo_oa`, and `facebook_messenger`; personal Zalo/Facebook channels cannot be targeted by campaigns (D-024).
- **Mandatory Compliance:**
  - Every email includes an auto-injected `List-Unsubscribe` one-click header and signed HMAC-SHA256 unsubscribe link (`GET/POST /api/v1/u/:token`).
  - Unsubscribes, hard bounces, and spam complaints immediately add `(workspace_id, channel, address)` to `suppression_entries` and set CDP marketing consent to `opted_out`.
  - Custom HTML is sanitized to strip `<script>`, `<iframe>`, `<form>`, `javascript:`, and `on*` event handlers.

## Operational Playbooks
1. **Preflight Before Send:** Always run `POST /api/v1/campaigns/:id/preflight` to verify eligible count, skipped reasons (`no_consent`, `suppressed`, `no_address`), domain verification warnings, and estimated VND cost.
2. **Emergency Pause/Cancel:** Use `POST /api/v1/campaigns/:id/pause` or `/cancel` to immediately halt dispatch.
3. **Domain Reputation:** Verify per-workspace SPF, DKIM, and DMARC records via `POST /api/v1/sending-domains/:id/verify` before ramping volume.
