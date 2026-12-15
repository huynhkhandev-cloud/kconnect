import { Controller, Get, Inject, Query } from '@nestjs/common';
import {
  listAuditLogsQuerySchema,
  type AuditLogResponse,
  type ListAuditLogsQuery,
} from '@kconnect/shared';
import { RequirePermissions } from '../../../common/auth/auth.decorator';
import { withCursorMeta, type PaginatedResult } from '../../../common/http/envelope.decorator';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { AUDIT_LOG_REPOSITORY, type AuditLogRepository } from '../domain/audit-log.repository';

@Controller('audit-logs')
export class AuditLogsController {
  constructor(
    @Inject(AUDIT_LOG_REPOSITORY)
    private readonly repo: AuditLogRepository,
  ) {}

  @Get()
  @RequirePermissions('audit:read')
  async list(
    @Query(new ZodValidationPipe(listAuditLogsQuerySchema))
    query: ListAuditLogsQuery,
  ): Promise<
    PaginatedResult<
      AuditLogResponse,
      { limit: number; next_cursor: string | null; has_more: boolean }
    >
  > {
    const page = await this.repo.listCursor({
      actorId: query.actor_id,
      entityType: query.entity_type,
      entityId: query.entity_id,
      action: query.action,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
      cursor: query.cursor,
      limit: query.limit,
    });

    const data: AuditLogResponse[] = page.items.map((item) => ({
      id: item.id,
      actor_type: item.actorType,
      actor_id: item.actorId,
      action: item.action,
      entity_type: item.entityType,
      entity_id: item.entityId,
      changes: item.changes,
      ip: item.ip,
      user_agent: item.userAgent,
      request_id: item.requestId,
      created_at: item.createdAt.toISOString(),
    }));

    return withCursorMeta(data, {
      limit: query.limit,
      next_cursor: page.nextCursor,
      has_more: page.hasMore,
    });
  }
}
