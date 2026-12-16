import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  DOMAIN_EVENTS,
  type AuditRecordEvent,
} from '../../../common/events/domain-events.constants';
import { AUDIT_LOG_REPOSITORY, type AuditLogRepository } from '../domain/audit-log.repository';

@Injectable()
export class RecordAuditListener {
  private readonly logger = new Logger(RecordAuditListener.name);

  constructor(
    @Inject(AUDIT_LOG_REPOSITORY)
    private readonly repository: AuditLogRepository,
  ) {}

  @OnEvent(DOMAIN_EVENTS.AUDIT_RECORD)
  async handleAuditRecord(event: AuditRecordEvent): Promise<void> {
    // Support requests have their own paired, redacted audit record.
    if (
      event.actorType === 'user' &&
      event.actorId &&
      event.actorId === TenantContext.get()?.impersonatedBy
    )
      return;
    try {
      await this.repository.create({
        actorType: event.actorType,
        actorId: event.actorId,
        action: event.action,
        entityType: event.entityType,
        entityId: event.entityId,
        changes: event.changes,
        ip: event.ip,
        userAgent: event.userAgent,
        requestId: event.requestId,
      });
    } catch (err) {
      this.logger.error({ err, action: event.action }, 'Failed to persist audit log entry');
    }
  }
}
