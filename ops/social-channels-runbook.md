# KConnect Social Channels Operations Runbook (EPIC-8)

## Official Channels (Facebook Page & Zalo OA)
- **Window Enforcement (`channel-capabilities.util.ts`):**
  - Facebook Page: 24h standard window (agent or bot); 24h–7d `HUMAN_AGENT` tag for human agents only; >7d blocked.
  - Zalo OA: 48h free CS window; >48h requires approved ZNS template (`POST /api/v1/social/zns/send`). Non-OTP ZNS is restricted to 06:00–22:00 `Asia/Ho_Chi_Minh`.
- **Token Health:** Alert tiers (`7d`, `3d`, `1d`, `expired`) surface on `GET /api/v1/social/accounts`. Rotate Zalo OA tokens proactively via `POST /api/v1/social/accounts/:id/refresh-token`.
- **Meta App Review Mandatory Callbacks:**
  - Data Deletion: `POST /api/v1/social/facebook/callbacks/data-deletion`
  - Deauthorize: `POST /api/v1/social/facebook/callbacks/deauthorize`
- **Dead-Letter Deliveries:** Inspect `GET /api/v1/social/deliveries?status=dead_letter` and retry via `POST /api/v1/social/deliveries/:id/retry`.

## Personal Channels Add-On Safeguards (D-024)
- **Feature Flag & Global Kill Switch:**
  - Requires `FEATURE_PERSONAL_CHANNELS=true` and `PERSONAL_CHANNELS_KILL_SWITCH=false`.
  - To halt all personal channels immediately during an upstream protocol break or ban spike, set `PERSONAL_CHANNELS_KILL_SWITCH=true` (zero impact on official Facebook Page / Zalo OA).
- **Mandatory Restrictions:**
  - Explicit versioned risk consent (`2026-12-v1`) stored with user, timestamp, and version.
  - Manual human replies only (`allows_ai_auto_reply = false`, `allows_campaigns = false`).
  - Session blobs are AES-256-GCM encrypted, never visible in support mode, and wiped on disconnect.
  - Any anomaly (`forced_logout`, `captcha`, `verification_prompt`) immediately pauses the account (`status = paused_anomaly`).
