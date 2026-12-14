# 08 — Routing, Assignment, SLA & Automation

This document specifies the algorithms behind the three configurable engines. All three are **data-driven** (admins edit rules in the UI) and **pluggable** (new strategies, conditions and actions are code extensions registered in a registry, see [03 §6](03-architecture.md)).

---

## Part A — Routing and assignment

### 1. Two-step model

```
ticket.created ─► [1] Routing rules → which TEAM?   ─► [2] Assignment strategy → which AGENT?
```

Both steps are separate use cases in the `routing` module and communicate with `tickets` only through events (`routing.team_selected`, `routing.agent_selected`, `routing.no_agent_available`).

### 2. Step 1 — Team selection (routing rules)

Evaluation order (first decisive result wins):

1. **Explicit team** in the request (agent-created ticket or `transfer`) → use it.
2. **Routing rules** (`routing_rules`) sorted by `position` ascending; the first active rule whose conditions match applies. With `stop_on_match=false` the rule only contributes optional overrides (`priority`, `category_id`) and evaluation continues.
3. **Category default team** (`categories.default_team_id`) if a category is already set.
4. **Channel default team** (`channels.default_team_id`).
5. **Global default team** (`app_settings` key `routing.default_team_id`). If none exists → ticket stays unassigned with `team_id = null` and a warning is logged.

#### Condition model

```json
{ "match": "all",
  "items": [
    { "field": "channel.type",  "operator": "eq",       "value": "web_chat" },
    { "field": "source.page_url", "operator": "contains", "value": "/billing" },
    { "field": "contact.custom_fields.plan", "operator": "in", "value": ["pro", "enterprise"] },
    { "field": "time.is_within_business_hours", "operator": "is_false" }
  ] }
```

Supported fields (extendable via `ConditionEvaluator`):

| Namespace | Fields |
|-----------|--------|
| `ticket` | `priority`, `category_id`, `tag_ids`, `subject`, `status`, `custom_fields.*`, `language` |
| `message` | `content` (first message), `has_attachments` |
| `channel` | `id`, `type` |
| `source` | `page_url`, `referrer`, `country`, `device_type` |
| `contact` | `email`, `email_domain`, `is_identity_verified`, `tag_ids`, `custom_fields.*`, `ticket_count`, `is_returning` |
| `time` | `is_within_business_hours`, `weekday`, `hour` (in the channel's time zone) |

Operators: `eq`, `neq`, `in`, `not_in`, `contains`, `not_contains`, `starts_with`, `ends_with`, `matches` (safe regex, length-limited, timeout guarded), `gt`, `gte`, `lt`, `lte`, `exists`, `is_true`, `is_false`. String comparisons are case-insensitive by default.

Safety: regexes are compiled once, limited to 200 chars, and rejected if they contain nested quantifiers (ReDoS guard).

### 3. Step 2 — Agent selection (strategies)

#### 3.1 Eligibility

An agent is **eligible** for a team's ticket if all hold:

- `users.status = 'active'` and `users.availability = 'online'`
- member of the team (`team_members`)
- `open_ticket_count < max_concurrent_tickets` (and `max_concurrent_tickets > 0`)
- not excluded by the request (e.g. the agent who just transferred the ticket away)

Business hours: if the team's `business_hours_id` says "closed", the ticket is queued without trying to assign (unless the team allows after-hours assignment).

#### 3.2 Strategy interface

```ts
export interface AssignmentStrategy {
  readonly key: 'manual' | 'round_robin' | 'least_loaded' | 'skill_based' | string;
  /** Atomically reserve one agent for the ticket and return their id, or null if none. */
  reserve(ctx: AssignmentContext): Promise<string | null>;
}

interface AssignmentContext {
  ticketId: string;
  team: TeamSnapshot;
  contact: ContactSnapshot;
  requiredSkills: string[];
  requiredLanguage: string | null;
  excludeUserIds: string[];
}
```

`reserve` performs the capacity increment as part of selection so two tickets arriving simultaneously cannot over-allocate an agent.

#### 3.3 Built-in strategies

**`manual`** — no auto-assignment. Ticket goes to the team queue; agents claim it. `reserve` returns `null`.

**`least_loaded`** — pick the eligible agent with the smallest `open_ticket_count` (ties: the one idle longest, i.e. oldest `last_assigned_at`). Atomic reservation:

```js
db.users.findOneAndUpdate(
  { _id: { $in: eligibleUserIds }, status: 'active', availability: 'online',
    $expr: { $lt: ['$open_ticket_count', '$max_concurrent_tickets'] } },
  { $inc: { open_ticket_count: 1 }, $set: { last_assigned_at: now } },
  { sort: { open_ticket_count: 1, last_assigned_at: 1 }, returnDocument: 'after' }
)
```

**`round_robin`** — cycle through eligible agents ordered by `_id`, starting after `teams.round_robin_cursor.last_user_id`. To stay atomic:
1. Read the cursor; compute the ordered eligible list; choose the next candidate `c`.
2. Reserve capacity with the same `findOneAndUpdate` but filtered to `_id = c` (and eligible conditions). If it fails (agent became full/offline), try the next candidate (max N = list size).
3. Advance the cursor with a conditional update `{_id: team, 'round_robin_cursor.last_user_id': <previous>}`; if another request already advanced it, skip the update (the order is fair enough) — never block.

**`skill_based`** (V3) — filter eligible agents by `skills ⊇ requiredSkills` and `languages ∋ requiredLanguage`, then apply `least_loaded` among them; if none matches, fall back per team setting (`no_agent_behavior`).

**Sticky assignment** (if `teams.is_sticky_assignment`): before the strategy runs, if `contacts.last_agent_id` is eligible, reserve that agent first.

#### 3.4 Applying the reservation (ticket side)

After `reserve` returns agent `A`:

```js
// conditional update – only succeeds if the ticket is still unassigned
db.tickets.updateOne(
  { _id: ticketId, assignee_id: null, status: { $in: ['new','open'] } },
  { $set: { assignee_id: A, assigned_at: now, team_id: teamId, queued_at: null },
    $inc: { version: 1 } }
)
```

If `matchedCount = 0` (someone claimed it manually in the meantime) → **release** the reservation (`$inc: {open_ticket_count: -1}` on `A`) and stop. This reserve → apply → release pattern keeps counters correct without transactions.

#### 3.5 Load counter maintenance

`users.open_ticket_count` is incremented on assignment and decremented when:
- the ticket becomes `resolved`/`closed`;
- the assignee changes (decrement previous, increment new);
- the ticket is merged/deleted.

The `load-reconciler` job recomputes the counter from `tickets` (`assignee_id` with status in `new, open, pending`) every 10 minutes and logs drift > 0 as a warning (a signal of a bug).

#### 3.6 Queue behaviour (no eligible agent)

1. Ticket gets `queued_at = now`, `assignee_id = null`, and `routing.no_agent_available` is emitted (`ticket.queue_changed` to the team room).
2. Team `no_agent_behavior`:
   - `queue` (default): wait.
   - `assign_anyway`: pick `least_loaded` ignoring presence/capacity (for after-hours handling).
   - `fallback_team`: re-run routing with `fallback_team_id` after `fallback_after_minutes`.
3. The **queue drainer** (job every 15 s + immediate trigger on `user.presence_changed`→online, `ticket.status_changed`→resolved/closed, capacity edits) iterates queued tickets FIFO per team and calls `reserve` until it returns `null`.
4. The widget shows "You are in line, an agent will join soon" and, after `queue_notify_after_minutes`, offers to leave an email.

#### 3.7 Reassignment and transfer

- **Transfer** (`POST /tickets/{id}/transfer`): release the previous agent's capacity, set new team and/or assignee (explicit assignee skips the strategy; team-only re-runs the strategy). Writes `ticket_activities(type='transferred')` and a system message.
- **Agent goes offline/disabled** (`routing.agent_unavailable_policy` per team): `keep` (ticket stays, flagged), `return_to_queue` (unassign, enqueue), `redistribute` (run the strategy again with `excludeUserIds=[agent]`). Executed after the 60 s presence grace period.
- Managers/leads can drag-and-drop reassignment in the dashboard (uses the same `assign` use case).

#### 3.8 Observability

Every decision writes a `ticket_activities` entry with `type='rule_applied'` or `assigned` and a `payload.reason` (e.g. `{"rule_id": "…", "strategy": "least_loaded", "candidates": 4}`) so admins can answer "why did this ticket go to X?". `POST /routing-rules/simulate` runs the same pipeline in dry-run mode.

---

## Part B — SLA

### 4. Model

An SLA policy defines, per priority, a **first response target** and a **resolution target** (minutes). A ticket gets one policy at creation (first match among active policies by `conditions`, else `is_default`) and recalculates on priority change.

| Term | Meaning |
|------|---------|
| First response | Time from ticket creation to the first **public agent message** (bot messages don't count) |
| Resolution | Time from creation to `resolved` |
| Business-hours clock | If `business_hours_only`, only minutes inside the schedule count; holidays excluded |
| Pause | While `status = pending`, the clock is paused; resumed on `open` |

### 5. Due-date computation

`due_at = addBusinessMinutes(start, target_minutes, business_hours)` (or `start + target` in 24/7 mode), then `+ paused_total_ms` while the ticket is running. Implementation lives in a pure, heavily tested function in `sla/domain/sla-clock.ts` (inputs: start, minutes, schedule, holidays, time zone). Required test cases: crossing a night, weekend, holiday, DST-free zone (Vietnam) and a DST zone, zero-length intervals, target exactly at closing time.

On each relevant change the use case recomputes and stores `sla.first_response_due_at`, `sla.resolution_due_at`, and `sla.next_check_at = min(next unmet due_at, at-risk instant)`.

### 6. Status machine

```
ok ──► at_risk ──► breached
 │        │            │
 └────────┴──► met ◄───┘   (met is set when the target is reached; a breached target stays "breached" for reporting)
```

- `at_risk` when elapsed ≥ `at_risk_threshold_percent` of the target.
- `breached` when `now > due_at` and the target is unmet.
- Each target (`first_response`, `resolution`) is tracked; `sla.status` is the worst of the two.
- State changes emit `sla.at_risk`, `sla.breached`, `sla.met`; the SLA module writes the denormalized `tickets.sla.*` through a ticket-module use case (`UpdateTicketSlaUseCase`), not by touching the collection directly.

### 7. Evaluator job

Every 60 s (single-runner lock `job_locks`):

```js
tickets.find({ 'sla.next_check_at': { $lte: now },
               status: { $in: ['new','open'] }, deleted_at: null }).limit(500)
```

For each ticket: recompute state, emit events, set the next `next_check_at`. Re-running is harmless (idempotent). Backlog beyond 500 is processed in the next tick; log when the batch is saturated.

### 8. Notifications and escalation

| Trigger | Default action |
|---------|----------------|
| `sla.at_risk` | In-app + email to assignee (or team leads if unassigned) |
| `sla.breached` | In-app + email to assignee, team lead and managers; add activity entry |
| Escalation (V3) | Automation rules reacting to `sla.breached`: bump priority, reassign, notify a team |

---

## Part C — Automation (rule engine)

### 9. Rule structure

```json
{
  "name": "Urgent billing keywords",
  "trigger": "ticket.created",
  "conditions": { "match": "any", "items": [
      { "field": "message.content", "operator": "matches", "value": "refund|chargeback|double charge" } ] },
  "actions": [
    { "type": "set_field",   "params": { "field": "priority", "value": "high" } },
    { "type": "add_tag",     "params": { "tag_id": "…" } },
    { "type": "set_team",    "params": { "team_id": "…" } },
    { "type": "notify",      "params": { "target": "team_leads", "team_id": "…", "template": "urgent_ticket" } }
  ],
  "is_active": true, "position": 10
}
```

### 10. Triggers

| Trigger | Event source | Notes |
|---------|--------------|-------|
| `ticket.created` | tickets | Classification rules run **before** routing so routing can use the result; see §12 |
| `ticket.message_received` | tickets | Customer messages only |
| `ticket.status_changed`, `ticket.priority_changed`, `ticket.assigned` | tickets | `from`/`to` available to conditions as `event.from`, `event.to` |
| `sla.at_risk`, `sla.breached` | sla | |
| `ticket.idle` | job | No activity for N minutes (scheduler derives the event) |
| `time.scheduled` | job | Cron-like, V3 |

### 11. Actions (extendable)

`set_field` (priority, category, custom_fields), `add_tag`, `remove_tag`, `set_team`, `assign` (to agent or "run strategy"), `change_status`, `add_note` (internal), `send_canned` (public reply), `notify` (user/team/role), `webhook` (outbound call with HMAC, V3), `close_ticket`. Each action is an `ActionExecutor` with a Zod schema for `params`, registered by `type`. Executors call the **same use cases** as the UI (never write to collections directly), so permissions, events and invariants stay identical.

### 12. Execution semantics

1. Handlers subscribe to domain events; rules for a trigger are loaded (cached with invalidation on `settings.changed`) and evaluated in `position` order.
2. **Ordering with routing**: classification rules (set category/priority/tags) run first on `ticket.created`; routing runs after them so routing conditions can use the new category. Implement by making `routing`'s `ticket.created` listener run at a lower priority (or by the `tickets` module emitting `ticket.created` then `ticket.classified`).
3. **Actor**: executed changes carry `actor = {type: 'automation', id: rule_id}`.
4. **Loop protection**: each execution carries `depth` and a `chain_id`; events produced by automation actions inherit `depth+1`; processing stops at depth 5. Additionally a rule runs at most once per ticket per event instance (`automation_runs` dedupe key = `rule_id + ticket_id + event_id`) and at most `max_runs_per_ticket` (default 10) in total.
5. **Errors**: a failing action is recorded in `automation_runs.actions_result`; with `on_error='continue'` (default) later actions still run; with `'stop'` the chain stops. Failures never break the originating use case.
6. **Idempotency**: actions are written to be idempotent (e.g. `add_tag` ignores duplicates).
7. **Testing aids**: `POST /automation-rules/{id}/test` evaluates against a given ticket id and returns "would match / actions that would run" without side effects.

### 13. Predefined, ready-to-enable rules (templates)

| Template | Trigger | Summary |
|----------|---------|---------|
| Auto-close resolved | `ticket.idle` (resolved, 3 days) | `change_status → closed` |
| Reopen on customer reply | `ticket.message_received` (status resolved) | `change_status → open` |
| VIP priority | `ticket.created` (contact tag = vip) | priority `high` + notify lead |
| Keyword triage | `ticket.created` | keyword → category/priority/tag |
| Breach escalation | `sla.breached` | priority `urgent` + notify managers |
| Offline acknowledgement | `ticket.created` (outside business hours) | send canned "we will reply on the next business day" |

---

## Part D — Test scenarios (must be automated)

| ID | Scenario | Expected |
|----|----------|----------|
| T-RTE-01 | Two tickets arrive simultaneously, one eligible agent with capacity 1 | Exactly one assigned, the other queued; counter never exceeds capacity |
| T-RTE-02 | Manual claim races auto-assignment | One wins; the loser releases its reservation; counters correct |
| T-RTE-03 | Round-robin with 3 agents, 6 tickets | Each gets 2; skipping offline/full agents preserves fairness |
| T-RTE-04 | Agent goes offline with policy `redistribute` | Tickets reassigned excluding that agent after the grace period |
| T-RTE-05 | Routing rule order and `stop_on_match` | First match wins; non-stop rules compose |
| T-SLA-01 | Ticket created Friday 17:50, target 30 min, hours 08–18 Mon–Fri | Due Monday 08:20 |
| T-SLA-02 | Status `pending` for 2 h | `paused_total_ms` ≈ 2 h and due date shifted |
| T-SLA-03 | Priority raised mid-flight | Due dates recomputed from the creation time with the new target |
| T-SLA-04 | Evaluator re-run twice for the same tick | Events emitted once |
| T-AUT-01 | Rule A triggers rule B triggers rule A | Stops at depth 5, no infinite loop |
| T-AUT-02 | Action fails with `on_error=continue` | Remaining actions run; failure logged in `automation_runs` |
