# 12 — Development Guide

How to set up, run and work on KConnect locally. **No Docker is required**: MongoDB and Redis are managed cloud services owned by the team.

## 1. Prerequisites

| Tool | Version | Notes |
|------|---------|-------|
| Node.js | Current LTS (see `.nvmrc`) | Use `nvm`/`fnm`: `nvm use` |
| npm | Bundled with Node (≥ 10) | **Only npm** — do not use pnpm/yarn |
| Git | ≥ 2.40 | |
| MongoDB | Cloud replica set (managed) | A dedicated **dev database** per developer or shared `kconnect_dev` |
| Redis | Cloud (managed), optional in MVP | Needed only for BullMQ/Socket.IO adapter later |
| Cloudflare Email Service | Account id + API token ("Email Sending Write"), sender domain onboarded | Leave empty locally to skip sending; never commit the token |

Network: add your IP to the MongoDB/Redis allow-lists, and use TLS connection strings.

## 2. Getting started

```bash
git clone <repo-url> kconnect
cd kconnect
nvm use
npm ci
cp apps/api/.env.example apps/api/.env.local
cp apps/dashboard/.env.example apps/dashboard/.env.local
# edit the .env.local files with your connection strings
npm run db:migrate -w apps/api     # create indexes and baseline data
npm run seed -w apps/api           # optional: demo team, agents, channel
npm run dev                        # api + dashboard + widget in watch mode
```

Default local URLs:

| App | URL |
|-----|-----|
| API | http://localhost:4000/api/v1 (docs at `/api/docs` in dev) |
| Dashboard | http://localhost:3000 |
| Widget dev page | http://localhost:5173 (sample host page that embeds the widget) |

The seed script prints generated demo credentials to the console once; do not commit them. Test accounts and secrets for local use are created by the seed and stored in your untracked `.env.local`/seed output only.

## 3. Repository scripts

Root `package.json` (workspaces `apps/*`, `packages/*`):

| Script | Description |
|--------|-------------|
| `npm run dev` | Run api, dashboard, widget concurrently (watch) |
| `npm run build` | Build all workspaces (shared first) |
| `npm run lint` / `lint:fix` | ESLint across workspaces |
| `npm run format` / `format:check` | Prettier |
| `npm run typecheck` | `tsc --noEmit` everywhere |
| `npm test` | Unit + integration tests (all workspaces) |
| `npm run test:e2e` | API e2e + Playwright |
| `npm run test:cov` | Coverage report with 80 % threshold |
| `npm run db:migrate -w apps/api` | Apply pending migrations |
| `npm run db:migrate:create -w apps/api -- <name>` | New migration file |
| `npm run seed -w apps/api` | Demo data (dev/staging only; refuses to run in production) |

Per-workspace: `npm run <script> -w apps/api`.

## 4. Environment variables

All variables are validated at boot by a Zod schema in `apps/api/src/common/config/env.config.ts`. Never read `process.env` elsewhere. `.env.example` files contain placeholders only.

### SaaS variables (M5, API)

| Variable | Example / default | Description |
|----------|-------------------|-------------|
| `FEATURE_MULTI_TENANT` | `true` | Enables tenant context enforcement; `false` = implicit default workspace (migration period only) |
| `DEFAULT_WORKSPACE_SLUG` | `default` | Slug of the workspace created from the single-tenant data |
| `SEPAY_ENABLED` | `true` | Enables SePay checkout |
| `SEPAY_BANK_CODE`, `SEPAY_ACCOUNT_NUMBER`, `SEPAY_ACCOUNT_NAME` | placeholders | Receiving account shown on QR/payment page |
| `SEPAY_WEBHOOK_API_KEY` | placeholder (≥ 32 chars) | Expected `Authorization: Apikey …` value |
| `SEPAY_WEBHOOK_SECRET` | placeholder | Optional HMAC secret |
| `SEPAY_API_TOKEN` | placeholder | Poller/reconciliation API token |
| `SEPAY_QR_BASE_URL` | `https://qr.sepay.vn/img` | QR image base |
| `PAYMENT_CODE_PREFIX` | `KC` | Payment code prefix configured in SePay |
| `INVOICE_EXPIRY_HOURS` | `72` | Invoice validity |
| `META_APP_ID`, `META_APP_SECRET` | empty | Meta app for Facebook Page channels (OAuth + webhook signature); empty = channel disabled |
| `META_WEBHOOK_VERIFY_TOKEN` | empty | Webhook subscription verification |
| `ZALO_APP_ID`, `ZALO_APP_SECRET` | empty | Zalo app for OA OAuth; empty = channel disabled |
| `ZALO_WEBHOOK_SECRET` | empty | Zalo webhook signature secret |
| `CAMPAIGN_MAIL_PROVIDER` | `none` | Bulk email provider key (Q28); `none` disables campaigns |
| `CAMPAIGN_MAIL_API_KEY` | empty | Provider credential (never commit) |
| `PERSONAL_CHANNELS_ENABLED` | `false` | Global kill switch for unofficial personal channels (D-024) |
| `CDP_IMPORT_MAX_MB` | `25` | Upload cap per import file (plan limits apply on top) |
| `CDP_AI_CLEANING_ENABLED` | `false` | Global switch for AI repair of invalid values |
| `PLATFORM_ADMIN_IP_ALLOWLIST` | empty | Optional CIDR list for `/admin/*` |

Local payments without SePay: `npm run sepay:simulate -- --code <PAYMENT_CODE> --amount <VND>` ([19 §9](19-sepay-payments.md)).

### API (`apps/api`)

| Variable | Example / default | Description |
|----------|-------------------|-------------|
| `NODE_ENV` | `development` | `development` \| `test` \| `production` |
| `PORT` | `4000` | HTTP + WebSocket port |
| `API_PUBLIC_URL` | `http://localhost:4000` | Used in emails and widget config |
| `DASHBOARD_URL` | `http://localhost:3000` | CORS allow-list + links in emails |
| `MONGODB_URI` | `mongodb+srv://…` | Connection string (TLS) |
| `MONGODB_DB_NAME` | `kconnect_dev` | **Different per environment** |
| `REDIS_URL` | `rediss://…` | Optional in MVP |
| `REDIS_KEY_PREFIX` | `kconnect:dev:` | Required when Redis is enabled |
| `JWT_ACCESS_SECRET` | 32+ random bytes | Access token signing |
| `JWT_ACCESS_TTL_SECONDS` | `900` | 15 min |
| `REFRESH_TOKEN_TTL_DAYS` | `7` | |
| `APP_ENCRYPTION_KEY` | base64 32 bytes | Encrypt secrets stored in DB |
| `CLOUDFLARE_ACCOUNT_ID` `CLOUDFLARE_EMAIL_API_TOKEN` `MAIL_FROM` | — | Outbound mail through the Cloudflare Email Service REST API; both Cloudflare values empty = mail is logged and skipped |
| `STORAGE_DRIVER` | `local_disk` | `local_disk` \| `s3` (later) |
| `UPLOAD_DIR` | `./var/uploads` | Absolute path in production, outside the repo |
| `MAX_UPLOAD_BYTES` | `10485760` | 10 MB |
| `RATE_LIMIT_GENERAL_PER_MIN` | `600` | General API requests per minute |
| `RATE_LIMIT_LOGIN_PER_MIN` | `10` | Per-IP login & forgot-password requests per minute |
| `TRUST_PROXY` | `false` | Set `true` behind reverse proxy (Nginx/Cloudflare) |
| `LOG_LEVEL` | `info` | `debug` in dev |
| `FEATURE_EMAIL_CHANNEL` | `false` | Feature flags |
| `ENABLE_SCHEDULED_JOBS` | `true` | Set `false` on secondary processes |

### Dashboard (`apps/dashboard`)

| Variable | Description |
|----------|-------------|
| `NEXT_PUBLIC_API_URL` | Public API base URL |
| `NEXT_PUBLIC_SOCKET_URL` | Socket.IO origin |
| `NEXT_PUBLIC_DEFAULT_LOCALE` | `vi` or `en` |
| `API_INTERNAL_URL` | Optional server-only API base URL for Next.js BFF routes (defaults to `NEXT_PUBLIC_API_URL`) |
| `SESSION_COOKIE_SECRET` | Used by the BFF routes (server only) |

### Widget (`apps/widget`)

Build-time & dev (`apps/widget/.env.example`): `WIDGET_API_URL`, `WIDGET_CDN_BASE`, `WIDGET_DEV_PORT`.

## 5. Daily workflow

1. Pick a task from [15-roadmap.md](15-roadmap.md); note the requirement IDs.
2. Create a branch: `feat/FR-TKT-005-internal-notes` ([04 §7](04-conventions.md)).
3. **Test first** for domain/application logic (RED → GREEN → refactor), see [13-testing.md](13-testing.md).
4. Implement following the layering rules; add Zod schemas to `packages/shared` first so API and clients stay in sync.
5. Run `npm run lint && npm run typecheck && npm test` before pushing.
6. Update docs (API reference, data model) in the same PR.
7. Open a PR with the checklist from §8 of [04-conventions.md](04-conventions.md).

## 6. Creating a new module (recipe)

1. `apps/api/src/modules/<name>/` with `domain/ application/ infrastructure/ presentation/` (thin modules: `service`, `repository`, `schema`, `controller`).
2. Define entity + repository **port** in `domain/`.
3. Write use cases in `application/` against the port (unit tests with an in-memory fake repository).
4. Implement the Mongoose schema (`snake_case` fields, `timestamps` mapping, indexes) and `*.mongo-repository.ts` + `*.mapper.ts` in `infrastructure/`.
5. Add controller/gateway + Zod DTOs from `packages/shared` in `presentation/`.
6. Wire providers in `<name>.module.ts`; export only the public API from `index.ts`.
7. Emit/listen to domain events instead of importing other modules.
8. Add migration for indexes, update [05-data-model.md](05-data-model.md) and [06-api-reference.md](06-api-reference.md).

## 7. Adding an extension (strategy, channel adapter, rule action)

1. Implement the interface (`AssignmentStrategy`, `ChannelAdapter`, `ActionExecutor`, …).
2. Register it as a provider with the module's multi-token (e.g. `ASSIGNMENT_STRATEGIES`).
3. Add its `key` to the shared enum/schema so the UI can offer it.
4. Unit-test the implementation and an integration test through the registry.

## 8. Debugging and troubleshooting

| Symptom | Check |
|---------|-------|
| API fails at boot with env error | Compare `.env.local` with `.env.example`; the message names the invalid variable |
| `MongoServerSelectionError` | IP not in allow-list, wrong TLS/URI, VPN |
| Transactions fail (`Transaction numbers are only allowed on a replica set`) | Database is standalone — see [05 §9](05-data-model.md) |
| Socket cannot connect | Origin not allowed, expired token (`token_expired` → refresh), proxy not forwarding upgrade headers |
| Widget says "origin not allowed" | Add the exact origin (scheme + host + port) to the channel's `allowed_origins` |
| Duplicate ticket codes | `counters` document missing/reset — never delete it; run the migration |
| Stuck queue | Check job lock (`job_locks`) and `ENABLE_SCHEDULED_JOBS`; look at `queue-drainer` logs |

Useful tooling: MongoDB Compass or the DBeaver MongoDB connection for inspection, Postman/Bruno for API calls, `LOG_LEVEL=debug` for verbose logs (never in production).

## 9. Editor and Git hooks

- Recommended VS Code extensions: ESLint, Prettier, Mongo, Playwright.
- Husky + lint-staged: on commit run Prettier + ESLint on staged files; on push run `typecheck` and affected tests; secret scanning on commit.
- Commit messages follow Conventional Commits (`commitlint`).

## 10. Where to put what

| Item | Location |
|------|----------|
| Contracts shared by api/dashboard/widget | `packages/shared` |
| Business rules | `apps/api/src/modules/<m>/domain` and `application` |
| HTTP/socket glue | `…/presentation` |
| Cross-cutting infra (mail, storage, db) | `apps/api/src/infrastructure` |
| Migrations | `apps/api/migrations` |
| Documentation | `docs/` |
