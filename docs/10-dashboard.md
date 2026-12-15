# 10 — Dashboard (Agent & Admin App)

`apps/dashboard` is the Next.js application used by agents, managers and admins. It consumes the REST API ([06](06-api-reference.md)) and the `/agent` socket namespace ([07](07-realtime-events.md)).

## 1. Information architecture

| Area | Route | Roles | Contents |
|------|-------|-------|----------|
| Login | `/login`, `/forgot-password`, `/reset-password`, `/accept-invite` | public | Auth flows |
| Inbox | `/inbox` (`?view=mine|unassigned|team|all&status=…`) | G | Three-pane layout: views & filters · ticket list · conversation + contact sidebar |
| Ticket | `/inbox/[ticketId]` | G | Deep link into the inbox pane |
| Contacts | `/contacts`, `/contacts/[id]` | G | Directory, profile, history |
| Reports | `/reports/*` (overview, response-times, sla, agents, csat) | M | Charts + tables + export |
| Live board | `/live` | M (V3) | Queue, presence, at-risk |
| Knowledge base | `/kb/*` | G/A (V3) | Articles |
| Settings | `/settings/*` | A (some M) | Profile, notifications, teams, users, channels, categories & tags, custom fields, canned responses, business hours, SLA, routing, automation, audit log |

SaaS additions (M5): a **workspace switcher** in the top-left of the rail; `Settings → Billing` (`/settings/billing`: plan, usage meters, plans/checkout, invoices, pay page with SePay QR, billing profile, add-on packs; owner/admin only); upgrade prompts when a `402` limit or feature error is returned; a read-only/suspended banner; platform staff use `/admin/*` ([20](20-platform-admin.md) §6) and the support-mode banner.

Navigation: a left rail (Inbox, Contacts, Reports, Settings), a command palette (`⌘K`) for jump-to-ticket/contact/setting, and a global notification bell.

## 2. Key screens and behaviours

### 2.1 Inbox (core of MVP)

- **Left**: saved/system views (Mine, Unassigned, My team, All, Mentions) with live counts (`GET /tickets/counts`, updated by socket).
- **Middle**: virtualized ticket list (cursor pagination, infinite scroll). Row: contact avatar/name, subject/preview, channel icon, priority marker, SLA chip (color + countdown), assignee avatar, unread badge, relative time. Keyboard: `j/k` move, `Enter` open, `e` resolve, `a` assign, `p` priority, `/` focus search.
- **Right (conversation)**: header (code, subject, status/priority/assignee/team/category/tags editors, transfer, resolve), message thread (customer left, agent right, internal notes tinted + lock icon, system events inline), composer with tabs **Reply** / **Internal note**, canned-responses popup on `/`, attachment drop zone, `@mention` autocomplete, typing indicators.
- **Contact sidebar**: profile, custom fields, tags, page URL/device/country, previous tickets, notes.
- Claim banner for unassigned tickets ("Take this conversation"); race loser sees a toast "already taken by X".
- Real-time: new tickets/messages animate in without moving the user's selection; sound/browser notification per preferences; presence selector (Online/Busy/Offline) in the top bar.

### 2.2 Settings

CRUD tables with inline forms, validation messages from the API `details`, optimistic UI with rollback. Routing/automation builders:

- **Condition builder**: rows of `field | operator | value` with AND/OR toggle, value input adapts to field type (select options from the API).
- **Action builder**: ordered list with drag handles, per-action parameter forms from Zod-derived metadata.
- **Simulator panel** next to routing rules (`POST /routing-rules/simulate`).

### 2.3 Reports

Date range picker with presets, team/channel filters, KPI cards, trend chart, breakdown tables, CSV export. Charts use one consistent palette and are accessible (labels/tooltips, not color-only).

## 3. Technical design

### 3.1 Stack

Next.js (App Router) · TypeScript · TanStack Query · Zustand · `socket.io-client` · Zod (from `packages/shared`) · React Hook Form + Zod resolver · Tailwind CSS with design tokens (CSS custom properties) · Radix UI primitives (accessible headless components) · `@tanstack/react-virtual` for long lists · i18n via `next-intl` (`vi`, `en`).

### 3.2 Folder structure

```
apps/dashboard/src/
├── app/                              # routes only (thin): layouts, pages, loading/error boundaries
│   ├── (auth)/login/page.tsx
│   └── (app)/
│       ├── layout.tsx                # shell: nav, socket provider, notification bell
│       ├── inbox/…
│       ├── contacts/…
│       ├── reports/…
│       └── settings/…
├── features/                         # business UI by domain
│   ├── tickets/
│   │   ├── components/               # TicketList.tsx, TicketRow.tsx, Conversation.tsx, Composer.tsx …
│   │   ├── hooks/                    # useTickets.ts, useTicketMessages.ts, useSendMessage.ts
│   │   ├── api/                      # tickets.api.ts (typed client using shared Zod schemas)
│   │   ├── store/                    # tickets.store.ts (UI state: selection, drafts)
│   │   └── realtime/                 # tickets.realtime.ts (socket → query cache bridge)
│   ├── contacts/ · teams/ · routing/ · sla/ · automation/ · reports/ · notifications/ · auth/
├── components/ui/                    # design-system primitives: Button, Input, Dialog, Tooltip, Badge …
├── lib/
│   ├── http/api-client.ts            # fetch wrapper: envelope parsing, auth refresh, error mapping
│   ├── socket/socket.client.ts       # singleton socket + reconnect + gap recovery
│   ├── query/query-client.ts
│   └── i18n/ · utils/
├── styles/ (tokens.css, global.css)
└── middleware.ts                     # auth redirect, locale
```

### 3.3 State and data rules

| Concern | Tool | Rule |
|---------|------|------|
| Server data | TanStack Query | Never copy server data into Zustand; query keys centralized (`['tickets', filters]`) |
| Realtime | socket → `queryClient.setQueryData` / `invalidateQueries` | One bridge per feature (`*.realtime.ts`); events are idempotent |
| UI state | Zustand (selected ticket, drafts, panel layout) | Persist drafts per ticket in `sessionStorage` |
| Filters/sort/page | URL search params | Shareable links; parsed with Zod |
| Forms | React Hook Form + Zod | Same schemas as the API |

### 3.4 Auth in the dashboard

- Access token in memory; refresh token in an `httpOnly`, `Secure`, `SameSite=Lax` cookie set by a Next.js route handler/BFF endpoint that proxies `/auth/refresh` (keeps the refresh token away from JavaScript).
- `api-client` retries once after a `401 token_expired` by refreshing, queues concurrent requests during refresh, logs out on `refresh_token_reused`.
- Route protection in `middleware.ts` and server components; role checks via a `<Can permission="tickets:assign">` component and server-side guards (UI hiding is a convenience, never the security boundary).

### 3.5 Performance targets

- LCP < 2.5 s, INP < 200 ms, CLS < 0.1 on the inbox with 100 tickets loaded.
- Virtualized lists, memoized rows, debounced search (250 ms), prefetch next page near the end of scroll, split code by route, dynamic import for heavy parts (charts, rich editors).
- Avoid animating layout properties; use `transform`/`opacity`. Respect `prefers-reduced-motion`.

### 3.6 UI/UX principles (design quality)

- The product must not look like a default template: pick a deliberate visual direction (suggested: calm, dense, "workbench" aesthetic — clear hierarchy through type scale, restrained palette with semantic status colors, subtle depth between the list and conversation panes).
- Define design tokens (color, type scale, spacing, radius, motion) as CSS variables; light and dark themes both designed intentionally.
- Typography: at most two families, `font-display: swap`, tabular numbers for counters/SLA timers.
- States are first-class: loading skeletons, empty states with next actions, error states with retry, focus/hover/active/disabled states.
- Status semantics: priority and SLA colors are never the only signal (add icon/label).
- Accessibility: keyboard parity for every action, focus management when panes change, ARIA live region for new incoming tickets, contrast AA.
- Responsive: single-pane navigation on mobile (list → conversation), tested at 320, 768, 1024, 1440.

## 4. Permissions in the UI

| Capability | agent | manager | admin |
|------------|:-----:|:-------:|:-----:|
| See own + team tickets | ✔ | ✔ | ✔ |
| See all tickets | ✖ (unless granted) | ✔ | ✔ |
| Assign to others / drag reassign | lead only | ✔ | ✔ |
| Reports | ✖ | ✔ | ✔ |
| Settings (teams, channels, rules, SLA) | ✖ | read | ✔ |
| Users and roles | ✖ | read | ✔ |
| Audit log | ✖ | ✖ | ✔ |

The authoritative matrix is in [11-security.md](11-security.md) §3.

## 5. Frontend testing

- Unit: pure utilities, hooks, Zod schemas, query-key factories.
- Component: Testing Library for forms, composer (slash commands, mentions), filter bar.
- Integration: MSW-mocked API + fake socket server for inbox flows.
- E2E (Playwright): login, receive a widget message, claim, reply, transfer, resolve; visual screenshots at 320/768/1024/1440; axe accessibility checks; keyboard-only run. See [13-testing.md](13-testing.md).
