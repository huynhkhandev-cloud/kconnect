# 07 — Realtime Events (Socket.IO)

Realtime delivery uses Socket.IO served by the NestJS API (`@nestjs/websockets`). Payload field names are `snake_case`. Event names are `<aggregate>.<past_verb>` for server → client notifications and `<aggregate>.<verb>` for client → server commands.

## 1. Namespaces

| Namespace | Clients | Authentication |
|-----------|---------|----------------|
| `/agent` | Dashboard (agents, managers, admins) | `auth: { token: <access_token> }` in the handshake; validated by a WS guard. Expired token → `connect_error` with `token_expired`; client refreshes and reconnects |
| `/widget` | Visitor widget | `auth: { session_token }` from `POST /widget/sessions`; origin must be in `allowed_origins` |

Transport: WebSocket with long-polling fallback. Single instance in MVP uses the default in-memory adapter; add `@socket.io/redis-adapter` and sticky sessions when scaling out ([03 §8](03-architecture.md)).

## 2. Rooms

| Room | Joined by | Purpose |
|------|-----------|---------|
| `user:{user_id}` | Each agent on connect | Personal notifications, assignment events |
| `team:{team_id}` | Agent for each team they belong to (managers: all) | Team backlog updates, queue changes |
| `ticket:{ticket_id}` | Agent opening a ticket (`ticket.join`) | Live messages/typing for that ticket |
| `board` | Managers/admins | Live board (V3) |
| `contact:{contact_id}` | Widget session | Visitor's own ticket events |

Join rules are server-enforced: an agent may only join `ticket:*` rooms for tickets they are allowed to view; a widget may only be in its own `contact:*` room.

## 3. Delivery guarantees

- **Persist then ack**: every client → server command that creates data returns an **acknowledgement** with the persisted object (`ack({ok:true, data})` or `ack({ok:false, error})`). The server emits to rooms only after persistence.
- **At-least-once to clients, idempotent on the client**: clients de-duplicate by `message.id` and `client_message_id`.
- **Reconnect and gap recovery**: after reconnect the client calls REST `GET …/messages?after_id=<last_known>` (or `cursor`) to fetch what it missed; sockets are a *delta channel*, REST is the source of truth.
- **Heartbeat**: Socket.IO ping/pong (interval 25 s, timeout 20 s). Presence uses the connection state plus an explicit `presence.heartbeat` every 30 s while the dashboard tab is active.
- **Rate limits** per socket: 30 messages / 10 s, 10 typing events / 10 s; excess → `error` event `rate_limited`.
- **Payload limits**: 100 KB per event (attachments go through REST upload).

## 4. Agent namespace (`/agent`)

### 4.1 Client → server (commands)

| Event | Payload | Ack | Description |
|-------|---------|-----|-------------|
| `ticket.join` | `{ticket_id}` | `{ok, data: {last_message_id}}` | Subscribe to a ticket room; permission checked |
| `ticket.leave` | `{ticket_id}` | `{ok}` | |
| `message.send` | `{ticket_id, type: 'text'|'note', content, attachment_ids?, mention_user_ids?, client_message_id}` | `{ok, data: message}` | Same use case as REST |
| `typing.start` / `typing.stop` | `{ticket_id, is_internal?}` | — | Notes typing is not shown to the customer |
| `ticket.read` | `{ticket_id, up_to_message_id}` | `{ok}` | Resets `unread_agent_count`, informs visitor of `read` status |
| `presence.set` | `{availability: 'online'|'busy'|'offline'}` | `{ok}` | Same as REST |
| `presence.heartbeat` | `{}` | — | Keeps `online` |

### 4.2 Server → client (notifications)

| Event | Room(s) | Payload (essential fields) |
|-------|---------|----------------------------|
| `ticket.created` | `team:{id}`, `user:{assignee}` | `{ticket: TicketSummary}` |
| `ticket.updated` | `ticket:{id}`, `team:{id}`, `user:{assignee}` | `{ticket_id, changes: {status?, priority?, category_id?, tag_ids?, sla?}, version}` |
| `ticket.assigned` | `user:{new}`, `user:{previous}`, `team:{id}`, `ticket:{id}` | `{ticket_id, assignee_id, previous_assignee_id, team_id, actor}` |
| `ticket.status_changed` | `ticket:{id}`, `team:{id}` | `{ticket_id, from, to, actor}` |
| `message.created` | `ticket:{id}`; plus `user:{assignee}` if the agent has not joined | `{message: Message}` (includes `is_internal`) |
| `message.updated` | `ticket:{id}` | `{message_id, delivery_status?, read_at?, edited_at?}` |
| `typing.started` / `typing.stopped` | `ticket:{id}` | `{ticket_id, actor: {type, id, name}}` (also for the visitor) |
| `ticket.queue_changed` | `team:{id}` | `{team_id, queue_length}` |
| `sla.at_risk` / `sla.breached` | `team:{id}`, `user:{assignee}` | `{ticket_id, kind: 'first_response'|'resolution', due_at}` |
| `notification.created` | `user:{id}` | `{notification}` |
| `board.updated` | `board` | `{ticket_id: string or null}` invalidates the live snapshot and matching open conversation. Refresh on reconnect and presence changes. |
| `presence.changed` | `team:{id}`, `board` | `{user_id, availability, changed_at}` |
| `contact.updated` | `ticket:{id}` | `{contact_id, changes}` |
| `session.revoked` | `user:{id}` | `{reason}` — client must log out |
| `error` | the socket | `{code, message}` |

`TicketSummary` = `{id, code, subject, status, priority, channel_type, contact: {id, name, avatar_url}, team_id, assignee_id, last_message_at, last_message_preview, unread_agent_count, sla: {status, first_response_due_at}}`.

## 5. Widget namespace (`/widget`)

### 5.1 Client → server

| Event | Payload | Ack | Description |
|-------|---------|-----|-------------|
| `message.send` | `{content, attachment_ids?, client_message_id}` | `{ok, data: {message, ticket: {id, code, status}}}` | Creates the ticket if none is active (FR-TKT-001) |
| `typing.start` / `typing.stop` | `{}` | — | Visitor typing; may include a draft preview only if the channel enables it (off by default) |
| `message.read` | `{up_to_message_id}` | `{ok}` | |
| `page.viewed` | `{url, title}` | — | Updates context for agents (throttled, ≤ 1 per 5 s) |
| `identify` | `{external_id?, email?, name?, hash?, attributes?}` | `{ok, data: contact}` | Same rules as FR-CON-002/003 |

### 5.2 Server → client

| Event | Payload |
|-------|---------|
| `message.created` | `{message}` — **never** includes internal notes |
| `message.updated` | `{message_id, delivery_status?, read_at?}` |
| `typing.started` / `typing.stopped` | `{actor: {type: 'agent', name, avatar_url}}` |
| `ticket.updated` | `{ticket_id, status, assignee?: {name, avatar_url}}` (assignee name/avatar shown only if the channel enables it) |
| `ticket.resolved` | `{ticket_id, csat_requested: true}` |
| `channel.availability_changed` | `{is_online}` |
| `error` | `{code, message}` |

## 6. Typing and read-receipt behaviour

- `typing.start` is debounced client-side (send at most every 3 s while typing); the server auto-expires a typing state after 6 s without refresh and emits `typing.stopped`.
- `delivery_status`: `sent` (persisted) → `delivered` (reached at least one connected client of the recipient) → `read` (recipient explicitly marked read, or opened the ticket/widget panel focused).
- Agent notes never trigger typing events for the visitor.

## 7. Presence

1. On `/agent` connect: if the user's saved preference is `online`, set `availability=online`; emit `presence.changed`.
2. On disconnect: start a 60 s grace timer; if no other socket for that user connects, set `offline` and trigger the reassignment policy (FR-RTE-009).
3. `busy` is manual; routing excludes `busy` and `offline` agents.
4. Multiple tabs: presence = union of connections; typing/read events are per ticket, not per socket.

## 8. Server implementation notes

- Gateways live in each module's `presentation/` layer (`tickets.gateway.ts`, `presence.gateway.ts`) and contain no business logic: they call use cases.
- Domain events (`ticket.assigned`, …) are translated to socket emits by **listeners** in a `realtime` adapter (`ticket-realtime.listener.ts`) so use cases stay transport-agnostic.
- Emit helpers centralize room naming (`rooms.util.ts`) to avoid typos.
- All payload schemas live in `packages/shared/realtime/` as Zod schemas; gateways validate inbound payloads and (in dev/test) outbound payloads.
- Authorization is rechecked on **every** command, not only at connect time (permissions and team membership can change). `session.revoked` is emitted when a user is disabled or logs out everywhere.

## 9. Client implementation notes

- A single socket instance per tab, created after login; manage it in a Zustand store or context, not inside components.
- Reconnection: exponential backoff with jitter (1 s → 30 s); on `connect`, re-join rooms and run gap recovery.
- Apply server events to TanStack Query caches with `setQueryData` (optimistic message insert on send, confirm on ack, rollback on error).
- Show connection state in the UI (connected / reconnecting / offline) and queue outgoing messages while offline (widget keeps them in `localStorage` up to 20 items).
