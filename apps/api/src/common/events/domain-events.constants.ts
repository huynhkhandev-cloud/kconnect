import type { UserAvailability } from '@kconnect/shared';

export const DOMAIN_EVENTS = {
  AUDIT_RECORD: 'audit.record',
  USER_SESSIONS_REVOKED: 'user.sessions_revoked',
  USER_INVITED: 'user.invited',
  USER_PRESENCE_CHANGED: 'user.presence_changed',
  USER_DISABLED: 'user.disabled',
  CONTACT_IDENTIFIED: 'contact.identified',
  CONTACT_UPDATED: 'contact.updated',
  TICKET_CREATED: 'ticket.created',
  TICKET_UPDATED: 'ticket.updated',
  TICKET_STATUS_CHANGED: 'ticket.status_changed',
  TICKET_PRIORITY_CHANGED: 'ticket.priority_changed',
  TICKET_ASSIGNED: 'ticket.assigned',
  TICKET_TRANSFERRED: 'ticket.transferred',
  MESSAGE_CREATED: 'message.created',
  MESSAGE_UPDATED: 'message.updated',
} as const;

export type AuditActorType = 'user' | 'system' | 'contact';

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

export interface TicketCreatedEvent {
  ticketId: string;
  code: string;
  teamId: string | null;
  assigneeId: string | null;
  contactId: string;
  channelId: string;
  actorType: 'user' | 'contact' | 'system';
  actorId: string | null;
}

export interface TicketUpdatedEvent {
  ticketId: string;
  teamId: string | null;
  assigneeId: string | null;
  changes: Record<string, unknown>;
  version: number;
}

export interface TicketStatusChangedEvent {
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

export interface TicketPriorityChangedEvent {
  ticketId: string;
  teamId: string | null;
  assigneeId: string | null;
  from: string;
  to: string;
  actorId: string | null;
}

export interface TicketAssignedEvent {
  ticketId: string;
  teamId: string | null;
  assigneeId: string | null;
  previousAssigneeId: string | null;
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

export interface MessageCreatedEvent {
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
