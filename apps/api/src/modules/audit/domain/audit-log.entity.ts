import type { AuditActorType } from '../../../common/events/domain-events.constants';

export interface AuditLogChanges {
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

export interface AuditLogRecord {
  id: string;
  actorType: AuditActorType;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  changes: AuditLogChanges;
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  createdAt: Date;
}

export interface CreateAuditLogInput {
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
