# OWASP ASVS Level 2 Security Review & Pre-Launch Sign-off (S5.4)

Date: 2026-12-15  
Baseline: [docs/11-security.md](11-security.md) §12 (OWASP ASVS Level 2)  
Scope: Authentication, RBAC/IDOR, File Uploads, Embeddable Widget, Integrations/Webhooks, Dashboard CSP & Headers

## 1. Security Checklist Sign-off (`docs/11-security.md §12`)

| Control Area | Verification Evidence | Status |
|---|---|---|
| No hardcoded secrets / credentials | `scripts/secret-scan.mjs` (pre-commit + CI) + Gitleaks CI job | PASS |
| Strict input validation & NoSQL injection | Zod `.strict()` on all DTOs + `sanitizeFilter: true` + `security-hardening.spec.ts` | PASS |
| Mass assignment & prototype pollution | Zod `.strict()` rejects extra keys & `__proto__`/`constructor` (`security-hardening.spec.ts`) | PASS |
| Server-side RBAC & IDOR (`404` on unauthorized) | `AuthGuard` + `RolesGuard` + repository visibility scoping + `permission-matrix.policy.spec.ts` + `security-hardening.spec.ts` | PASS |
| Output encoding & XSS protection | Zero `dangerouslySetInnerHTML`/`innerHTML` on user content; server-side HTML/Markdown sanitizers (`kb-sanitizer.util.ts`, `email-parser.util.ts`) + safe widget DOM linking (`dom.util.ts`) | PASS |
| CSP, HSTS, Helmet & CORS headers | `security.config.ts`, `security-headers.util.ts`, `proxy.ts`, `ops/nginx/kconnect.conf` verified by automated tests | PASS |
| Rate limiting & abuse prevention | `@nestjs/throttler` (`HttpThrottlerGuard` per-IP & per-API-token) + per-socket rate limit (30 msg/10s) + widget honeypot | PASS |
| File upload security | Extension allowlist (SVG/HTML blocked), magic-byte MIME verification, 10 MB limit, path traversal guard, `Content-Disposition: attachment`, `CSP: sandbox` | PASS |
| SSRF & ReDoS protection | `validateSsrfSafeWebhookUrl` (HTTPS-only, blocks RFC1918/loopback/metadata) + `safe-regex.util.ts` | PASS |
| Privacy & encryption at rest | AES-256-GCM with key-version prefix for channel secrets/2FA/webhook secrets; PII redaction before LLM calls & Sentry; subject export/erasure & retention jobs | PASS |
| Dependency audit | `npm audit --audit-level=high` reports **0 high / 0 critical** vulnerabilities | PASS |

## 2. ASVS L2 Review Findings & Remediations

1. **Finding (Low): Missing `Permissions-Policy` header on NestJS API responses** — Fixed in `apps/api/src/common/security/security.config.ts` (`camera=(), microphone=(), geolocation=()`).
2. **Finding (Medium): Dashboard responses lacked nonce-based CSP and hardened headers in Next.js proxy** — Fixed in `apps/dashboard/src/proxy.ts` + `apps/dashboard/src/lib/security/security-headers.util.ts` emitting per-request cryptographic nonce CSP, HSTS, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy`.
3. **Finding (Low): Prometheus `/api/v1/metrics` needed authentication gate** — Protected via constant-time `METRICS_BEARER_TOKEN` or admin JWT in `apps/api/src/common/observability/metrics.controller.ts`.

All critical, high, and medium findings resolved and covered by automated regression tests running in CI.
