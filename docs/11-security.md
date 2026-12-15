# 11 — Security

Target baseline: **OWASP ASVS Level 2** for the API and dashboard, plus widget-specific controls. This document is a checklist for design, implementation and review. Mandatory pre-commit checks are repeated in §10.

## 1. Threat model summary

| Asset | Threats | Main controls |
|-------|---------|---------------|
| Agent/admin accounts | Credential stuffing, phishing, token theft | argon2id, lockout, rate limits, 2FA (V2), short-lived tokens, refresh rotation, httpOnly cookie |
| Customer conversations (PII) | Unauthorized read, IDOR, leaks through logs | Row-level access checks, 404 on unauthorized, PII-free logs, retention |
| Widget channel | Spam/flooding, impersonation, XSS from messages, hijacked origin | Origin allow-list, rate limits, identity HMAC, output encoding, session tokens |
| File uploads | Malware, stored XSS, path traversal, disk exhaustion | Allowlist + magic bytes, random names, no execution, size/quota, scan hook, forced download |
| Admin configuration | Privilege escalation, malicious rules/webhooks (SSRF) | RBAC, audit log, outbound URL allow-list, regex guard |
| Database | NoSQL injection, over-fetching | Schema validation, no raw objects into queries, projections, least-privilege DB user |
| Infrastructure | Secret leakage, exposed Mongo/Redis | Env secrets, network allow-lists, TLS, separate credentials per environment |

## 1b. Multi-tenant and billing security (SaaS, M5)

- Tenant isolation is a security control: repositories enforce `workspace_id`, cross-tenant access returns `404`, and the isolation suite ([17 §9](17-saas-multitenancy.md)) blocks releases.
- Billing endpoints are owner/admin only; payment amounts and status are never accepted from clients; plan changes happen only through verified invoices or audited admin actions.
- The SePay webhook is authenticated (API key, optional HMAC + timestamp), size-limited, rate-limited, idempotent and never logs credentials ([19 §5](19-sepay-payments.md)).
- Platform staff: mandatory 2FA, step-up auth for destructive actions, support mode audited in both logs, secrets never serialized ([20 §2, §4](20-platform-admin.md)).
- Social, CDP and campaign security (M7, [22](22-social-channels.md), [23](23-cdp-data-pipeline.md), [24](24-marketing-campaigns.md)): webhook signatures and replay protection; platform tokens and personal-channel sessions encrypted and never visible to staff or in support mode; personal channels behind a kill switch with versioned risk acceptance; import files scanned (magic bytes, no formula evaluation); LLM calls for data repair send only failing cells; consent evidence retained; unsubscribe tokens signed; sending domains verified per tenant; abuse monitoring with platform suspension.
- Access tokens add `wid` (workspace), `wrole`, and `pr` (platform role) only when applicable; platform role is re-read from the database on each admin request.

## 2. Authentication

- **Passwords**: argon2id (`memoryCost ≥ 19 MiB`, `timeCost ≥ 2`, `parallelism 1` as a minimum, tuned on the production host). Min length 10, check against a breached-password list when feasible; no composition rules that reduce entropy; no password hints.
- **Login**: constant-time compare; generic failure message; lock for 15 min after 5 failures per account (and rate limit per IP); log `auth.login_failed` (without the password).
- **Access token**: JWT (HS256 with a ≥ 32-byte secret, or RS256/EdDSA when keys are rotated), 15 min, claims `sub`, `role`, `sid`, `iat`, `exp`; no PII beyond ids. Validate `alg`, `exp`, `iss`, `aud`.
- **Refresh token**: random 256-bit opaque value, stored hashed (SHA-256), rotating, reuse detection revokes the family (FR-AUTH-002). Delivered to the dashboard as `httpOnly; Secure; SameSite=Lax; Path=/api/auth` cookie via the BFF route; never in `localStorage`.
- **Invites / resets**: single-use, hashed at rest, 48 h / 30 min expiry, invalidated on use or when a newer one is issued.
- **2FA (V2)**: TOTP (RFC 6238), secrets encrypted at rest (AES-256-GCM with a key from env/KMS), recovery codes hashed.
- **Sessions**: `sid` ties access tokens to a refresh family; revoke on password change, role change, disable, "log out everywhere"; sockets receive `session.revoked`.
- **Widget sessions**: signed token bound to `contact_id` + `channel_id`, 24 h, no agent privileges; every endpoint re-checks ownership of the ticket.

## 3. Authorization (RBAC + resource scoping)

Roles: `admin` ⊃ `manager` ⊃ `agent`. Team role `lead` adds team-scoped rights.

| Permission | agent | team lead | manager | admin |
|------------|:-----:|:---------:|:-------:|:-----:|
| `tickets:read` own/team | ✔ | ✔ | ✔ (all) | ✔ (all) |
| `tickets:reply`, `tickets:note` | ✔ | ✔ | ✔ | ✔ |
| `tickets:claim` | ✔ | ✔ | ✔ | ✔ |
| `tickets:assign` others | ✖ | ✔ (team) | ✔ | ✔ |
| `tickets:merge`, `tickets:bulk` | ✖ | ✔ | ✔ | ✔ |
| `contacts:read/write` | ✔ | ✔ | ✔ | ✔ |
| `contacts:export/delete` | ✖ | ✖ | ✖ | ✔ |
| `reports:read` | ✖ | team | ✔ | ✔ |
| `settings:read` | ✖ | ✖ | ✔ | ✔ |
| `settings:write` (teams, channels, rules, SLA…) | ✖ | ✖ | ✖ | ✔ |
| `users:manage` | ✖ | ✖ | ✖ | ✔ |
| `audit:read` | ✖ | ✖ | ✖ | ✔ |

Implementation rules:

1. Authorization is enforced **in the backend** by guards + use-case-level policies (`TicketPolicy.canView(user, ticket)`), never only in the UI.
2. Every query that returns tickets/messages/contacts is scoped by the caller's visibility (own assignments + teams they belong to, unless the role grants all). Scoping lives in the repository/query layer so no endpoint can forget it.
3. **IDOR defence**: unauthorized access to an existing resource returns `404 not_found`, not `403`, for ticket/contact/file ids.
4. Role/permission changes take effect immediately (checked per request; sockets recheck per command).
5. Every permission has a test for *allowed* and *denied* ([13-testing.md](13-testing.md)).

## 4. Input validation and injection

- Validate every boundary with Zod `.strict()` schemas: HTTP, socket payloads, env, webhook bodies, file metadata.
- **NoSQL injection**: never pass request objects into Mongo filters. Build filters from validated, typed fields; reject keys starting with `$` or containing `.` in user-supplied maps (`custom_fields`, `metadata`); keep Mongoose `sanitizeFilter: true`; type-check ids with `ObjectId.isValid` and cast explicitly.
- **Regex from users** (rule conditions): length-limit, forbid nested quantifiers, run with a timeout/`safe-regex`-style check; search endpoints escape user input before building `$regex` or use text search.
- **Mass assignment**: DTOs list allowed fields; no `Object.assign(entity, body)`.
- **Prototype pollution**: reject `__proto__`, `constructor`, `prototype` keys in maps.
- **SSRF** (webhooks, avatar fetch, email images): allow only `https`, resolve DNS and block private/link-local/loopback ranges, limit redirects/timeouts/size, optional host allow-list.
- **Email header injection**: sanitize subject/recipients, use library APIs, never concatenate headers.
- **Template variables** in canned responses: whitelisted placeholders only; values escaped for the target format.

## 5. Output encoding and XSS

- Messages are stored as plain text (limited Markdown). Dashboard and widget render with React's escaping / `textContent`; **never** `dangerouslySetInnerHTML` / `innerHTML` for user content. If rich HTML is required (inbound email), sanitize server-side with a vetted allowlist sanitizer (e.g. DOMPurify on a JSDOM, `sanitize-html`) and render inside a sandboxed iframe with CSP.
- Auto-linking happens after escaping; links open with `rel="noopener noreferrer nofollow"`; block `javascript:`/`data:` schemes.
- Dashboard CSP (nonce-based) — adapt origins to the deployment:

```text
Content-Security-Policy:
  default-src 'self';
  script-src 'self' 'nonce-{RANDOM}';
  style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob: https:;
  font-src 'self';
  connect-src 'self' https://api.example.com wss://api.example.com;
  frame-src 'none'; object-src 'none'; base-uri 'self'; frame-ancestors 'none';
```

- API/security headers (via `helmet`): `Strict-Transport-Security` (1 year, includeSubDomains), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `X-Frame-Options: DENY` (dashboard) — the widget runs on the host site, so it needs no framing permission.

## 6. CSRF, CORS, WebSocket origin

- Bearer-token APIs are not CSRF-prone; the BFF cookie routes use `SameSite=Lax` + a CSRF token (double-submit) for state-changing requests.
- **CORS**: dashboard origin(s) from env; widget endpoints (`/widget/*`, `/widget` namespace) allow exactly the channel's `allowed_origins` (looked up per request); credentials only where needed; no `*` with credentials.
- Socket.IO: verify `Origin` during the handshake (same rules), authenticate in the handshake, disable `allowEIO3`, cap `maxHttpBufferSize` (100 KB).

## 7. File uploads and downloads

| Control | Rule |
|---------|------|
| Allowlist | Extensions `jpg jpeg png gif webp pdf txt csv doc docx xls xlsx ppt pptx zip` (configurable); **SVG and HTML are rejected** |
| Content check | Detect MIME from magic bytes (`file-type`), must match the extension class; reject mismatches |
| Size/quantity | ≤ 10 MB per file, ≤ 5 per message, per-contact daily quota (e.g. 50 MB), server disk quota alert at 80 % |
| Storage | Outside the web root, e.g. `UPLOAD_DIR=/var/lib/kconnect/uploads`; path = `yyyy/mm/<uuid><ext>`; the original name is metadata only and sanitized for display |
| Serving | Only via `GET /files/{id}` after authorization; `Content-Disposition: attachment` for non-images, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox`; images served with detected MIME |
| Malware | Hook for ClamAV (`is_scanned`); until scanned, files from visitors are downloadable by agents only with a warning banner |
| Cleanup | Unattached uploads deleted after 24 h; deletion job tolerates missing files |
| Path traversal | Never build paths from user input; resolve and assert the final path stays inside `UPLOAD_DIR` |

## 8. Privacy and data protection

- **Legal frame**: Vietnam Decree 13/2023/ND-CP on personal data protection; GDPR where EU visitors are served. Confirm requirements with legal counsel before launch.
- **Data minimization**: collect only what the channel configuration needs; IP addresses stored hashed or truncated (`ip_hash`), user agent summarized.
- **Consent**: widget can delay session creation until the host signals consent (`requires_consent`); the privacy notice link is configurable in the pre-chat form.
- **Subject rights**: export (`POST /contacts/{id}/export`) and erasure (`DELETE /contacts/{id}/personal-data` — anonymizes contact fields and message content, keeps aggregate stats) available to admins; every request logged in `audit_logs`.
- **Retention** (defaults, configurable): tickets/messages 24 months after close; anonymous visitors without tickets 90 days; `notifications` 90 days; `automation_runs` 30 days; `audit_logs` 24 months; backups ≤ 35 days.
- **Logs**: never log passwords, tokens, full message bodies, attachment content, or full IPs; redact via pino `redact` paths (`req.headers.authorization`, `*.password`, `*.token`, `*.refresh_token`, `*.secret`).
- **Encryption**: TLS everywhere (HTTPS/WSS; MongoDB/Redis connections with TLS); secrets inside the database (`channels.config`, 2FA secrets) encrypted with AES-256-GCM using an app key (`APP_ENCRYPTION_KEY`) supporting key rotation (`key_id` prefix on ciphertext); disk encryption on the server and backups.

## 9. Abuse prevention and availability

- Rate limiting via `@nestjs/throttler` (storage in memory for one instance, Redis later); stricter limits on login, password reset, widget session creation, message send, upload.
- Widget flood: per-session and per-IP limits, max message length (10 000), max 3 new tickets per visitor per hour, optional honeypot field in the pre-chat form, optional CAPTCHA toggle when abuse is detected (not default).
- Contact `is_blocked` rejects messages silently with a generic response.
- Request body limits (JSON 1 MB, uploads per rules), timeouts, pagination caps (`limit ≤ 100`), query cost guards (no unbounded regex/aggregations from user input).
- Graceful degradation: when Redis is unavailable, rate limiting falls back to in-memory limits; sockets keep working (single instance).

## 10. Secrets, configuration and dependencies

- No secrets in git (use `.env.local`, ignored; commit only `.env.example` with placeholders). A pre-commit secret scanner (e.g. gitleaks) runs locally and in CI.
- Separate credentials and databases per environment (`kconnect_dev`, `kconnect_staging`, `kconnect_prod`); Redis key prefix `kconnect:<env>:`.
- MongoDB user for the app has only the roles it needs (`readWrite` on its database), network allow-list restricted to the app server IP, TLS on.
- Env validation at boot; the app refuses to start in production with default/short secrets.
- Dependencies: `npm audit` and an update bot in CI; lockfile committed; avoid abandoned packages; review new dependencies (license, maintenance, install scripts); `npm ci --ignore-scripts` in CI where possible.
- Dashboard/widget third-party scripts: none by default; if added, use SRI and CSP allow-listing.

## 11. Audit logging

Log (immutable, append-only) at least: login success/failure/lockout, token reuse, password reset, role/permission changes, user create/disable, channel/token/identity-secret rotation, team membership changes, routing/SLA/automation rule changes, contact export/erasure, ticket merge/delete, settings changes, failed authorization on sensitive resources. Each entry: actor, action, entity, before/after (secrets redacted), IP, user agent, `request_id`. Agents MUST NOT be able to disable or edit audit logs.

## 12. Security checklist (PR / release)

Before **every** commit/PR touching these areas:

- [ ] No hardcoded secrets, tokens, or real credentials (including tests and fixtures)
- [ ] All inputs validated with strict schemas; no raw user objects in DB queries
- [ ] Authorization enforced server-side with tests for allowed/denied; unauthorized resources return 404
- [ ] Output encoded; no `innerHTML`/`dangerouslySetInnerHTML` with user content
- [ ] Rate limiting considered for new public/expensive endpoints
- [ ] File handling follows §7
- [ ] Errors do not leak internals or sensitive data; logs contain no PII/secrets
- [ ] New collections/fields classified (PII?) and covered by retention/erasure
- [ ] Dependencies reviewed and audited

Release checklist additionally: CSP/headers verified, CORS origins correct, production secrets rotated/set, DB/Redis network rules reviewed, backups and restore tested, dependency audit clean of high/critical issues, pen-test or ASVS review for auth, uploads and widget before the first public launch.

## 13. Incident response (minimum)

1. Contain: revoke sessions (`logout-all`), rotate secrets (`JWT`, `APP_ENCRYPTION_KEY`, DB/Redis passwords, channel tokens and identity secrets), block offending IPs/contacts.
2. Investigate using `audit_logs` and structured logs by `request_id`.
3. Notify affected parties and authorities as required (Decree 13/2023 requires notification of personal-data violations to the competent authority within 72 hours — confirm with counsel).
4. Post-mortem recorded in [16-decisions.md](16-decisions.md) if it changes a rule.
