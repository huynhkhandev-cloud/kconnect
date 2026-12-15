import type { AuditLogRecord, CreateAuditLogInput } from './audit-log.entity';

export const AUDIT_LOG_REPOSITORY = Symbol('AUDIT_LOG_REPOSITORY');

export interface ListAuditLogsFilter {
  actorId?: string;
  entityType?: string;
  entityId?: string;
  action?: string;
  from?: Date;
  to?: Date;
  cursor?: string;
  limit: number;
}

export interface CursorAuditLogsPage {
  items: AuditLogRecord[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface AuditLogRepository {
  create(input: CreateAuditLogInput): Promise<AuditLogRecord>;
  findRecentByAction(action: string, limit?: number): Promise<AuditLogRecord[]>;
  listCursor(filter: ListAuditLogsFilter): Promise<CursorAuditLogsPage>;
}
