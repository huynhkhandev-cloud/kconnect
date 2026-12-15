import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import {
  listNotificationsQuerySchema,
  markNotificationsReadRequestSchema,
  type ListNotificationsQuery,
  type MarkNotificationsReadRequest,
  type NotificationResponse,
  type UnreadCountResponse,
} from '@kconnect/shared';
import { CurrentUser } from '../../../common/auth/auth.decorator';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import { withCursorMeta, type PaginatedResult } from '../../../common/http/envelope.decorator';
import { ZodValidationPipe } from '../../../common/http/zod-validation.pipe';
import { NotificationsService } from '../application/notifications.service';
import { presentNotification } from './notifications.presenter';

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly service: NotificationsService) {}

  @Get()
  async list(
    @CurrentUser() actor: AuthenticatedUser,
    @Query(new ZodValidationPipe(listNotificationsQuerySchema))
    query: ListNotificationsQuery,
  ): Promise<
    PaginatedResult<
      NotificationResponse,
      { limit: number; next_cursor: string | null; has_more: boolean }
    >
  > {
    const page = await this.service.listForUser(actor, query);
    return withCursorMeta(page.items.map(presentNotification), {
      limit: query.limit,
      next_cursor: page.nextCursor,
      has_more: page.hasMore,
    });
  }

  @Post('read')
  @HttpCode(HttpStatus.OK)
  async markRead(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(markNotificationsReadRequestSchema))
    body: MarkNotificationsReadRequest,
  ): Promise<{ marked_count: number; unread_count: number }> {
    return this.service.markRead(actor, body);
  }

  @Get('unread-count')
  async unreadCount(@CurrentUser() actor: AuthenticatedUser): Promise<UnreadCountResponse> {
    return this.service.getUnreadCount(actor);
  }
}
