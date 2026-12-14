import type { UserAvailability } from '@kconnect/shared';

export const DOMAIN_EVENTS = {
  AUDIT_RECORD: 'audit.record',
  USER_SESSIONS_REVOKED: 'user.sessions_revoked',
  USER_INVITED: 'user.invited',
  USER_PRESENCE_CHANGED: 'user.presence_changed',
  USER_DISABLED: 'user.disabled',
  CONTACT_IDENTIFIED: 'contact.identified',
  CONTACT_UPDATED: 'contact.updated',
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
