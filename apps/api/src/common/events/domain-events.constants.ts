import type { UserAvailability } from '@kconnect/shared';

export const DOMAIN_EVENTS = {
  SUPPORT_SESSION_CHANGED: 'support.session_changed',
  AUDIT_RECORD: 'audit.record',
  USER_SESSIONS_REVOKED: 'user.sessions_revoked',
  USER_INVITED: 'user.invited',
  USER_PRESENCE_CHANGED: 'user.presence_changed',
  USER_DISABLED: 'user.disabled',
  USER_CAPACITY_CHANGED: 'user.capacity_changed',
  CONTACT_IDENTIFIED: 'contact.identified',
  CONTACT_UPDATED: 'contact.updated',
  TICKET_CREATED: 'ticket.created',
  TICKET_CLASSIFIED: 'ticket.classified',
  TICKET_IDLE: 'ticket.idle',
  TICKET_UPDATED: 'ticket.updated',
  TICKET_STATUS_CHANGED: 'ticket.status_changed',
  TICKET_PRIORITY_CHANGED: 'ticket.priority_changed',
  TICKET_ASSIGNED: 'ticket.assigned',
  TICKET_TRANSFERRED: 'ticket.transferred',
  ROUTING_TEAM_SELECTED: 'routing.team_selected',
  ROUTING_AGENT_SELECTED: 'routing.agent_selected',
  ROUTING_NO_AGENT_AVAILABLE: 'routing.no_agent_available',
  SLA_AT_RISK: 'sla.at_risk',
  SLA_BREACHED: 'sla.breached',
  SLA_MET: 'sla.met',
  MESSAGE_CREATED: 'message.created',
  MESSAGE_UPDATED: 'message.updated',
  SUBSCRIPTION_TRIAL_STARTED: 'subscription.trial_started',
  SUBSCRIPTION_ACTIVATED: 'subscription.activated',
  SUBSCRIPTION_RENEWED: 'subscription.renewed',
  SUBSCRIPTION_UPGRADED: 'subscription.upgraded',
  SUBSCRIPTION_DOWNGRADE_SCHEDULED: 'subscription.downgrade_scheduled',
  SUBSCRIPTION_PAST_DUE: 'subscription.past_due',
  SUBSCRIPTION_CANCEL_SCHEDULED: 'subscription.cancel_scheduled',
  SUBSCRIPTION_CANCELLED: 'subscription.cancelled',
  WORKSPACE_SUSPENDED: 'workspace.suspended',
  WORKSPACE_REACTIVATED: 'workspace.reactivated',
  QUOTA_WARNING: 'quota.warning',
  QUOTA_EXHAUSTED: 'quota.exhausted',
  INVOICE_CREATED: 'invoice.created',
  INVOICE_PAID: 'invoice.paid',
  INVOICE_OVERDUE: 'invoice.overdue',
  ENTITLEMENTS_CHANGED: 'entitlements.changed',
  AI_ANSWER_SENT: 'ai.answer.sent',
  AI_ANSWER_SUGGESTED: 'ai.answer.suggested',
  AI_HANDOFF_REQUESTED: 'ai.handoff.requested',
  AI_KNOWLEDGE_SYNC_FAILED: 'ai.knowledge.sync_failed',
} as const;

export const MAX_AUTOMATION_DEPTH = 5;

export interface AutomationEventMeta {
  automationDepth?: number;
  automationChainId?: string;
  eventId?: string;
}

export type AuditActorType = 'user' | 'system' | 'contact' | 'platform';

export interface AuditRecordEvent {
  actorType: AuditActorType;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  changes?: {
    before?: Record<string, unknown> | null;
    after?: Record<string, unknown> | null;
  };
  ip?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
}

export interface UserSessionsRevokedEvent {
  userId: string;
  reason: 'disabled' | 'role_changed' | 'password_reset' | 'logout_all' | 'token_reuse';
}

export interface UserInvitedEvent {
  userId: string;
  email: string;
  fullName: string;
  invitedByUserId: string;
  requestId?: string | null;
}

export interface UserPresenceChangedEvent {
  userId: string;
  previousAvailability: UserAvailability;
  availability: UserAvailability;
  changedAt: Date;
}

export interface UserDisabledEvent {
  userId: string;
  disabledByUserId: string;
}

export interface UserCapacityChangedEvent {
  userId: string;
  previousMaxConcurrentTickets: number;
  maxConcurrentTickets: number;
}

export interface ContactIdentifiedEvent {
  contactId: string;
  previousContactId: string | null;
  externalId: string | null;
  email: string | null;
  isIdentityVerified: boolean;
  merged: boolean;
}

export interface ContactUpdatedEvent {
  contactId: string;
  changes: Record<string, unknown>;
}

export interface TicketCreatedEvent extends AutomationEventMeta {
  ticketId: string;
  code: string;
  teamId: string | null;
  explicitTeamId?: string | null;
  assigneeId: string | null;
  contactId: string;
  channelId: string;
  firstMessageContent?: string;
  hasAttachments?: boolean;
  actorType: 'user' | 'contact' | 'system';
  actorId: string | null;
}

export interface TicketIdleEvent extends AutomationEventMeta {
  ticketId: string;
  idleMinutes: number;
  evaluatedAt: Date;
}

export interface RoutingTeamSelectedEvent {
  ticketId: string;
  teamId: string | null;
  ruleId: string | null;
  selectionSource: string;
  priority: string | null;
  categoryId: string | null;
  preferredAssigneeId: string | null;
}

export interface RoutingAgentSelectedEvent {
  ticketId: string;
  teamId: string;
  assigneeId: string;
  strategy: string;
  isSticky: boolean;
}

export interface RoutingNoAgentAvailableEvent {
  ticketId: string;
  teamId: string;
  queuedAt: Date;
  reason: string;
}

export interface SlaStatusTransitionEvent extends AutomationEventMeta {
  ticketId: string;
  ticketCode: string;
  teamId: string | null;
  assigneeId: string | null;
  policyId: string;
  status: 'at_risk' | 'breached' | 'met';
  target: 'first_response' | 'resolution';
  dueAt: Date | null;
}

export interface TicketUpdatedEvent {
  ticketId: string;
  teamId: string | null;
  assigneeId: string | null;
  changes: Record<string, unknown>;
  version: number;
}

export interface TicketStatusChangedEvent extends AutomationEventMeta {
  ticketId: string;
  teamId: string | null;
  assigneeId: string | null;
  contactId: string;
  from: string;
  to: string;
  isReopen: boolean;
  reason?: string | null;
  actorType: 'user' | 'contact' | 'system' | 'automation';
  actorId: string | null;
}

export interface TicketPriorityChangedEvent extends AutomationEventMeta {
  ticketId: string;
  teamId: string | null;
  assigneeId: string | null;
  from: string;
  to: string;
  actorType?: 'user' | 'system' | 'automation';
  actorId: string | null;
}

export interface TicketAssignedEvent extends AutomationEventMeta {
  ticketId: string;
  teamId: string | null;
  assigneeId: string | null;
  previousAssigneeId: string | null;
  actorType?: 'user' | 'system' | 'automation';
  actorId: string | null;
}

export interface TicketTransferredEvent {
  ticketId: string;
  fromTeamId: string | null;
  toTeamId: string | null;
  fromAssigneeId: string | null;
  toAssigneeId: string | null;
  note: string;
  actorId: string | null;
}

export interface MessageCreatedEvent extends AutomationEventMeta {
  ticketId: string;
  teamId: string | null;
  assigneeId: string | null;
  contactId: string;
  messageId: string;
  senderType: 'contact' | 'agent' | 'bot' | 'system';
  senderId: string | null;
  type: 'text' | 'file' | 'note' | 'event';
  content: string;
  isInternal: boolean;
  mentionUserIds: string[];
  attachmentIds: string[];
  clientMessageId: string | null;
  deliveryStatus: 'sent' | 'delivered' | 'read' | 'failed';
  createdAt: Date;
}

export interface MessageUpdatedEvent {
  ticketId: string;
  contactId: string;
  messageIds: string[];
  deliveryStatus: 'delivered' | 'read';
  deliveredAt?: Date | null;
  readAt?: Date | null;
}

export interface EntitlementsChangedEvent {
  workspaceId: string;
  reason: string;
}

export interface QuotaThresholdEvent {
  workspaceId: string;
  featureKey: string;
  bucketKey: string;
  level: 'warning_80' | 'exhausted_100';
  used: number;
  granted: number;
  percent: number;
  periodKey: string;
  resetsAt: Date | null;
}

export interface InvoiceEventPayload {
  workspaceId: string;
  invoiceId: string;
  invoiceNumber: string;
  amount: number;
  status: string;
}

export interface SubscriptionLifecycleEvent {
  workspaceId: string;
  subscriptionId: string;
  planId: string;
  planCode: string;
  status: string;
  reason?: string;
}

export interface AiAnswerEventPayload {
  workspaceId: string;
  ticketId: string;
  messageId: string;
  outcome: 'sent' | 'suggested' | 'handoff' | 'blocked';
  hubAuditId: string | null;
  credits: number;
  reason?: string | null;
}

export interface AiKnowledgeSyncFailedEvent {
  workspaceId: string;
  documentId: string;
  title: string;
  error: string;
}
