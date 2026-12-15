# 22 — Social Messaging Channels (Facebook, Zalo)

Brings Facebook Messenger and Zalo conversations into the unified inbox, ticket model and AI flows ([21](21-ai-knowledge-contexthub.md)). Two tiers:

| Tier | Channels | Availability | Basis |
|------|----------|--------------|-------|
| **Official** | Facebook Page (Messenger Platform), Zalo Official Account (OA API, ZNS) | All plans that include the channel feature | Documented APIs |
| **Personal** | Zalo personal account, Facebook personal account | Paid add-on plans only, behind a feature flag (D-024) | Unofficial automation; **violates platform terms**; customer accepts the risk |

Related: [07 realtime](07-realtime-events.md), [09 widget](09-widget-sdk.md), [11 security](11-security.md), [17 tenancy](17-saas-multitenancy.md), [18 plans](18-billing-plans-quotas.md), [23 CDP](23-cdp-data-pipeline.md), [24 campaigns](24-marketing-campaigns.md).

## 1. Verified platform facts (research of 2026-12-15; re-check before building)

Sources: Meta developer documentation (Messenger Platform policy, marketing messages) and third-party Zalo SDK/partner docs. Zalo's own docs (developers.zalo.me) were not reachable by the search tool, so every Zalo number below is **unverified** until checked against the official site (task T8.1.1).

**Facebook Messenger (Page)**
- Standard window: a business may reply within 24 hours of the user's last message; promotional content is allowed inside the window.
- Click-to-Messenger ads can extend the window up to 7 days.
- `HUMAN_AGENT` tag: a human (not a bot) may reply up to 7 days after the last user message for support issues. A third-party source claims some other tags were retired in April 2026; unconfirmed, so never depend on tags other than `HUMAN_AGENT`.
- Outside the window, marketing needs Meta's **Marketing Messages** product (paid) or other approved formats; arbitrary blasts to an imported list are impossible. Recipients are identified by page-scoped id (PSID).
- Going live for other businesses requires App Review for messaging permissions and usually business verification.

**Zalo OA**
- Consultation messages (`/v3.0/oa/message/cs`): free inside 48 hours of the user's last interaction; beyond that, paid per message from a plan allowance (third-party figures: 500/month on one plan, 2,000 on another, about 55 VND per extra message). Unverified.
- ZNS/ZBS (template notification by phone number): templates must be approved (about 1–2 working days), the payload must match the approved variable names exactly, cost depends on the template, daily quota applies (new OAs reportedly limited to 5,000/day and without the promotional "Tag 3"), and sending is limited to 06:00–22:00 except OTP. Unverified.
- Some OA API features reportedly require a paid OA package. Unverified.
- OA access tokens expire and must be refreshed; webhook events carry the Zalo user id (scoped to the OA).

## 2. Common channel model

Every channel implements one port, so the inbox, routing, SLA and AI code stay channel-agnostic.

```
ChannelAdapter {
  kind: 'facebook_page' | 'zalo_oa' | 'zalo_personal' | 'facebook_personal' | ...
  connect(workspace, credentials) / disconnect()
  verifyAndParseWebhook(request) -> InboundEvent[]
  send(conversation, OutboundMessage) -> DeliveryReceipt
  capabilities(conversation) -> { canSendFreeform, windowEndsAt, requiresTemplate, maxAttachmentBytes, ... }
  health() -> ok | token_expiring | revoked | rate_limited
}
```

Collections (all `workspace_id`-scoped): `channel_accounts` (kind, external_id, encrypted credentials, status, token_expires_at, webhook_secret), `channel_identities` (channel_account_id, external_user_id, contact_id, profile snapshot), `outbound_deliveries` (message_id, status queued/sent/delivered/read/failed, error, attempts, cost).

Rules:
- **Inbound:** verify signature, deduplicate by external message id, map identity to a contact (create when unknown, merge later via CDP), create/continue a conversation and ticket, publish `message.created`. Webhook handlers answer fast and enqueue work.
- **Outbound:** every send goes through `capabilities()`. Outside the free window the composer is disabled and shows "template required" (Zalo ZNS) or "window closed" (Messenger). Facebook `HUMAN_AGENT` tag is applied automatically only for agent-written replies inside 7 days.
- **Routing and SLA:** conversations from every channel feed [08](08-routing-sla-automation.md) unchanged; SLA clocks consider the channel window.
- **Attachments:** images/files stored through the storage port; size and type limits per channel capability.
- **Reliability:** retry with backoff, per-account rate limiting, dead-letter list visible to admins, token-expiry alerts 7/3/1 days before and on revocation.

## 3. Official channels: connect flows

- **Facebook Page:** workspace owner uses Facebook Login (OAuth), selects Pages, grants messaging permissions; KConnect stores a long-lived Page token (encrypted), subscribes the Page to webhook fields, and shows connection health. Data deletion and deauthorize callbacks are mandatory.
- **Zalo OA:** owner authorizes the KConnect Zalo app for their OA (OAuth), KConnect stores access and refresh tokens (encrypted) and refreshes proactively. Follower sync (user id, display name, avatar, phone when permitted) feeds CDP identities.
- Multiple accounts per workspace allowed, limited by gauge `social_channel_accounts` ([18](18-billing-plans-quotas.md)).
- KConnect must own one Meta app and one Zalo app (production review, privacy policy URL, data deletion URL). This is a launch dependency tracked as Q20.

## 4. Personal channels (add-on, unofficial)

Decision D-024: offered only on paid plans that include `channel_zalo_personal` / `channel_facebook_personal`, with explicit risk acceptance. Facebook personal automation is considered much less stable than Zalo personal and is built **after** Zalo personal, only if feasibility is shown (T8.6.1).

Safeguards (mandatory):
1. **Isolation:** separate module and worker pool, separate deploy unit, global kill switch and per-workspace flag; failures never affect official channels.
2. **Informed consent:** owner must accept a versioned risk notice (account may be locked, no support guarantee, KConnect not liable); acceptance stored with user, time and version; notice repeated in the channel settings page.
3. **Conversation use only:** inbound and manual replies. **No campaign sending** through personal channels and no AI auto-reply in the first release (both raise ban risk). Any later relaxation needs a new decision.
4. **Pacing:** per-account rate limits, randomized delays, daily caps, automatic pause on anomalies (forced logout, captcha, verification prompt) with admin notification.
5. **Session protection:** credentials/session encrypted at rest, never shown to staff or platform admins (not even in support mode), wiped on disconnect, every access audited.
6. **Terms and privacy** updated; counsel review before launch (Q21).
7. **Observability:** per-account health, last activity, error rates; alerts for sudden failure spikes that suggest a protocol change.

## 5. Plan integration

New catalog entries ([18 §2](18-billing-plans-quotas.md)): `channel_facebook_page` (flag), `channel_zalo_oa` (flag), `social_channel_accounts` (gauge), `channel_zalo_personal` (flag), `channel_facebook_personal` (flag), `personal_channel_accounts` (gauge), meter `social_messages_per_month` (bucket `social_messages`) optional, and pass-through costs (ZNS, Meta marketing messages) per [24 §6](24-marketing-campaigns.md). Free plan: no social channels. Basic paid plans: official channels only. Personal channels only on higher plans or as add-on packs.

## 6. Testing

Contract tests with recorded webhook payloads and fake platform servers; signature and replay tests; window/capability matrix tests; token refresh tests; personal-channel kill-switch and pacing tests; E2E-13: connect fake Page → inbound message → ticket → agent reply inside window → reply outside window blocked with template hint.

## 7. Requirements and open questions

IDs `FR-CHN-001…` in [02 §1.15](02-requirements.md). Open: Q20 (own Meta/Zalo apps, App Review timeline), Q21 (legal review of personal channels), Q22 (Zalo package/cost model and who pays), Q23 (Facebook personal feasibility).
