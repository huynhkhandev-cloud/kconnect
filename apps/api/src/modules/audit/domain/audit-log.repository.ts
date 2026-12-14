import type { AuditLogRecord, CreateAuditLogInput } from './audit-log.entity';

export const AUDIT_LOG_REPOSITORY = Symbol('AUDIT_LOG_REPOSITORY');

export interface AuditLogRepository {
  create(input: CreateAuditLogInput): Promise<AuditLogRecord>;
  findRecentByAction(action: string, limit?: number): Promise<AuditLogRecord[]>;
}
