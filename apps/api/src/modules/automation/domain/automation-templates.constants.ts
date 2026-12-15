import type { AutomationTemplateResponse } from '@kconnect/shared';

/**
 * Predefined, ready-to-enable automation templates (docs/08-routing-sla-automation.md §13).
 */
export const AUTOMATION_RULE_TEMPLATES: readonly AutomationTemplateResponse[] = [
  {
    key: 'auto_close_resolved',
    name: 'Auto-close resolved tickets after 3 days',
    description: 'Automatically closes tickets that remain in resolved state for 3 days.',
    trigger: 'ticket.idle',
    idle_minutes: 4320,
    conditions: {
      match: 'all',
      items: [{ field: 'ticket.status', operator: 'eq', value: 'resolved' }],
    },
    actions: [
      {
        type: 'close_ticket',
        params: { reason: 'Auto-closed after 3 days of inactivity in resolved state' },
        on_error: 'continue',
      },
    ],
  },
  {
    key: 'reopen_on_customer_reply',
    name: 'Reopen on customer reply',
    description: 'Reopens resolved tickets when the customer sends a new message.',
    trigger: 'ticket.message_received',
    idle_minutes: null,
    conditions: {
      match: 'all',
      items: [{ field: 'ticket.status', operator: 'eq', value: 'resolved' }],
    },
    actions: [
      {
        type: 'change_status',
        params: { status: 'open', reason: 'Customer replied on resolved ticket' },
        on_error: 'continue',
      },
    ],
  },
  {
    key: 'vip_priority',
    name: 'VIP contact priority escalation',
    description:
      'Raises priority to high and notifies team leads when a VIP contact opens a ticket.',
    trigger: 'ticket.created',
    idle_minutes: null,
    conditions: {
      match: 'any',
      items: [
        { field: 'contact.custom_fields.tier', operator: 'eq', value: 'vip' },
        { field: 'contact.custom_fields.plan', operator: 'eq', value: 'enterprise' },
      ],
    },
    actions: [
      {
        type: 'set_field',
        params: { field: 'priority', value: 'high' },
        on_error: 'continue',
      },
      {
        type: 'notify',
        params: {
          target: 'team_leads',
          template: 'vip_ticket',
          message: 'VIP customer ticket opened',
        },
        on_error: 'continue',
      },
    ],
  },
  {
    key: 'keyword_triage',
    name: 'Urgent keyword triage',
    description: 'Detects refund, chargeback, or outage keywords and elevates priority to high.',
    trigger: 'ticket.created',
    idle_minutes: null,
    conditions: {
      match: 'any',
      items: [
        {
          field: 'message.content',
          operator: 'matches',
          value: 'refund|chargeback|double charge|outage',
        },
      ],
    },
    actions: [
      {
        type: 'set_field',
        params: { field: 'priority', value: 'high' },
        on_error: 'continue',
      },
      {
        type: 'add_note',
        params: { content: 'Auto-triaged as high priority based on urgent keyword match.' },
        on_error: 'continue',
      },
    ],
  },
  {
    key: 'sla_at_risk_escalation',
    name: 'SLA at-risk escalation (Level 1)',
    description:
      'Bumps ticket priority by one level, notifies team leads and ticket watchers, and records an escalation event in the timeline.',
    trigger: 'sla.at_risk',
    idle_minutes: null,
    conditions: { match: 'all', items: [] },
    actions: [
      {
        type: 'escalate',
        params: {
          level: 1,
          bump_priority: true,
          reassign_strategy: false,
          notify_targets: ['assignee', 'team_leads', 'followers'],
          reason: 'SLA at-risk threshold reached (Level 1 escalation)',
        },
        on_error: 'continue',
      },
    ],
  },
  {
    key: 'sla_breach_escalation_l2',
    name: 'SLA breach escalation (Level 2)',
    description:
      'Escalates breached tickets, bumps priority, reassigns via team strategy if available, notifies leads, managers and watchers, and logs escalation history.',
    trigger: 'sla.breached',
    idle_minutes: null,
    conditions: { match: 'all', items: [] },
    actions: [
      {
        type: 'escalate',
        params: {
          level: 2,
          bump_priority: true,
          reassign_strategy: true,
          notify_targets: ['team_leads', 'managers', 'followers'],
          reason: 'SLA breached (Level 2 escalation)',
        },
        on_error: 'continue',
      },
    ],
  },
  {
    key: 'breach_escalation',
    name: 'SLA breach escalation',
    description: 'Escalates breached tickets to urgent priority and notifies managers.',
    trigger: 'sla.breached',
    idle_minutes: null,
    conditions: { match: 'all', items: [] },
    actions: [
      {
        type: 'set_field',
        params: { field: 'priority', value: 'urgent' },
        on_error: 'continue',
      },
      {
        type: 'notify',
        params: {
          target: 'managers',
          template: 'sla_breach_escalation',
          message: 'Ticket SLA breached',
        },
        on_error: 'continue',
      },
    ],
  },
  {
    key: 'offline_acknowledgement',
    name: 'After-hours acknowledgement',
    description: 'Sends an automatic acknowledgement when a ticket arrives outside business hours.',
    trigger: 'ticket.created',
    idle_minutes: null,
    conditions: {
      match: 'all',
      items: [{ field: 'time.is_within_business_hours', operator: 'is_false' }],
    },
    actions: [
      {
        type: 'send_canned',
        params: {
          content:
            'Thank you for reaching out! Our team is currently outside business hours and will reply on the next business day.',
        },
        on_error: 'continue',
      },
    ],
  },
];
