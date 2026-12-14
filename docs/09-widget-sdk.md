# 09 — Widget SDK

The widget (`apps/widget`) is an embeddable chat client for visitors. It is a framework-free TypeScript bundle rendered inside a **Shadow DOM** so it cannot clash with host-page CSS/JS.

## 1. Installation

```html
<script>
  window.kconnectSettings = {
    channel_token: "ch_pub_xxxxxxxx",      // channels.public_token
    // optional, can also be set later with KConnect('identify', …)
    identity: { external_id: "u_123", email: "a@b.com", name: "An", hash: "<hmac>" },
    locale: "vi",
    position: "right"                       // "left" | "right"
  };
</script>
<script async src="https://chat.example.com/widget/v1/loader.js"></script>
```

- `loader.js` (< 10 KB gzipped) defines `window.KConnect` immediately (queueing calls made before load), then lazy-loads the main bundle (`widget.<hash>.js`) after `requestIdleCallback`/`load`.
- Files are served with `Cache-Control: public, max-age=31536000, immutable` for hashed bundles and short cache for `loader.js`.
- `GET /api/v1/channels/{id}/embed-snippet` returns this snippet pre-filled for the admin.

## 2. Public JavaScript API

All calls are safe before initialization (queued). Signature: `KConnect(command, ...args)`.

| Command | Arguments | Description |
|---------|-----------|-------------|
| `init` | `{channel_token, locale?, position?, ...}` | Programmatic init (alternative to `kconnectSettings`) |
| `identify` | `{external_id?, email?, name?, phone?, hash?, attributes?}` | Link the visitor to a known user. `hash` = `HMAC_SHA256(identity_secret, external_id or email)` computed **on the host server**, never in the browser |
| `setAttributes` | `{plan: "pro", ...}` | Custom attributes; unknown keys are ignored unless defined in `custom_field_definitions` |
| `open` / `close` / `toggle` | — | Control the panel |
| `show` / `hide` | — | Show/hide the launcher bubble |
| `sendMessage` | `text` | Programmatically send a message (e.g. from a "Contact us" button) |
| `setPrefill` | `text` | Prefill the composer |
| `on` | `event, handler` | Subscribe: `ready`, `open`, `close`, `message_received`, `message_sent`, `unread_count_changed`, `ticket_created`, `ticket_resolved`, `availability_changed`, `error` |
| `off` | `event, handler` | Unsubscribe |
| `logout` / `shutdown` | — | Clear the session (call on user logout on the host site) |
| `getState` | — | `{is_open, unread_count, is_online, ticket_id}` |

Events are also dispatched as DOM `CustomEvent`s on `window` (`kconnect:message_received`, …).

## 3. Session and identity

1. On load the widget reads (or creates) `visitor_id` (random UUID v4) in `localStorage` (`kconnect_visitor_id`) with a first-party cookie fallback.
2. `POST /widget/sessions` with `channel_token`, `visitor_id`, page info and optional `identity`.
3. The server validates the `Origin` against `allowed_origins`, resolves/creates the `contact`, and returns a short-lived `session_token` (JWT, 24 h, bound to contact + channel) plus channel settings and availability. The token is kept in `sessionStorage`; on expiry the widget silently renews it.
4. **Identity verification** (FR-CON-003): if the channel requires it (`identity_verification_required`), an `identify` without a valid `hash` is treated as an *unverified* contact — it can chat, but cannot see history belonging to a verified contact with the same email/external id.
5. `logout` deletes `session_token` and rotates `visitor_id` so the next visitor on the same browser does not inherit history.

## 4. UX specification

| Area | Behaviour |
|------|-----------|
| Launcher | Bubble with unread badge; keyboard focusable; configurable color/position; offset from screen edges so it never covers host-page safe areas; can be hidden with `KConnect('hide')` |
| Panel | 380×600 px desktop, full-screen sheet on mobile; header shows team/agent avatars and online state |
| Pre-chat form | Optional fields (name, email, topic, custom) configured per channel; topic → category mapping (FR-CLS-003); skipped for identified visitors |
| Composer | Multi-line, Enter to send, Shift+Enter newline, emoji, file attach (limits per FR-TKT-006), paste image |
| Message states | Sending → sent → delivered → read; failed shows retry; optimistic rendering with `client_message_id` |
| Typing | Agent typing indicator; own typing events throttled |
| Offline mode | When `is_online=false` (no agent online or outside hours): show the offline message + form (name, email, message) → `POST /widget/offline-messages` |
| Queue state | "You are number N in line" is **not** shown (privacy); show generic "An agent will join soon" |
| Resolved | System message + CSAT card (1–5 stars + optional comment) |
| Returning visitor | Restores the last ticket (or shows "Start a new conversation" if closed) |
| Notifications | Title blink + optional sound on new message when the panel is closed; respects `prefers-reduced-motion` |
| Errors | Inline, non-blocking banner with retry; never use `alert()` |
| i18n | `vi` and `en` bundled; locale from settings → `navigator.language`; all strings in a dictionary |
| Accessibility | Panel is a `role="dialog"` with focus trap while open, `aria-live="polite"` message list, visible focus rings, contrast AA, labelled controls, ESC closes |
| Theming | CSS custom properties inside the shadow root (`--kc-primary`, `--kc-radius`, …) fed from channel `widget_settings` |

## 5. Technical design

```
apps/widget/src/
├── loader/loader.entry.ts          # tiny stub: queue + lazy load
├── core/
│   ├── widget.controller.ts        # state machine (closed/open/offline/error)
│   ├── session.service.ts          # visitor_id, session token, renewal
│   ├── api.client.ts               # REST (fetch) with retries, timeouts
│   ├── socket.client.ts            # Socket.IO client, reconnect, gap recovery
│   ├── message-queue.service.ts    # offline outbox (localStorage, max 20)
│   ├── i18n.service.ts
│   └── events.emitter.ts
├── ui/                             # vanilla DOM components (or Preact ≤ 4 KB if needed)
│   ├── launcher.component.ts
│   ├── panel.component.ts
│   ├── message-list.component.ts
│   ├── composer.component.ts
│   ├── prechat-form.component.ts
│   ├── csat.component.ts
│   └── styles.css                  # injected into the shadow root
└── index.ts
```

- **Build**: esbuild or Vite library mode → `loader.js` and `widget.[hash].js`; target ES2019; no polyfills for unsupported browsers.
- **Budget**: main bundle < 50 KB gzipped (NFR-PERF-003), including Socket.IO client (use the slim build or a minimal WebSocket client with the same protocol only if size demands it).
- **State**: a small reducer-style store; the UI renders from state (no direct DOM mutation from network handlers).
- **Network**: WebSocket primary; REST fallback for send if the socket is down; exponential backoff reconnect; on reconnect fetch messages after `last_message_id`.
- **Privacy**: no third-party calls; no fingerprinting; cookies/localStorage keys documented; honors the host's consent signal (`kconnectSettings.requires_consent=true` delays session creation until `KConnect('consent', true)`).
- **Security**: all message text rendered with `textContent` (never `innerHTML`); links auto-linked after escaping with `rel="noopener noreferrer nofollow" target="_blank"`; attachment URLs are fetched through the authenticated `/files/{id}` endpoint; strict origin check on `postMessage` if an iframe fallback is added later.

## 6. Versioning and rollout

- Public URL path carries the major version (`/widget/v1/…`). Backward-incompatible API changes require `/v2`.
- `loader.js` fetches `manifest.json` (hashed bundle name + min supported API version). The API exposes `X-Widget-Min-Version`; an outdated cached bundle shows a "refresh" prompt rather than failing silently.
- Release checklist: bundle size report, Playwright smoke (open, send, receive, offline form) on Chrome, Firefox, WebKit; manual test inside a sample host page with aggressive CSS (`* { all: unset }`) and with a strict CSP.

## 7. Host-site integration notes (for integrators)

- CSP: allow `script-src` for the widget host, `connect-src` for the API (HTTPS + WSS), `img-src` for avatars.
- Single-page apps: call `KConnect('identify', …)` after login and `KConnect('logout')` on logout; the widget survives route changes.
- Server-side identity hash example (Node):

```js
import { createHmac } from 'node:crypto';
const hash = createHmac('sha256', process.env.KCONNECT_IDENTITY_SECRET)
  .update(String(user.id)).digest('hex');
```
