import { Body, Controller, Get, HttpCode, HttpStatus, Post, Put, Query } from '@nestjs/common';
import {
  listNotificationsQuerySchema,
  markNotificationsReadRequestSchema,
  updateNotificationPreferencesRequestSchema,
  type ListNotificationsQuery,
  type MarkNotificationsReadRequest,
  type NotificationPreferencesResponse,
  type NotificationResponse,
  type UnreadCountResponse,
  type UpdateNotificationPreferencesRequest,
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

  @Get('preferences')
  getPreferences(
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<NotificationPreferencesResponse> {
    return this.service.getPreferencesForUser(actor);
  }

  @Put('preferences')
  @HttpCode(HttpStatus.OK)
  updatePreferences(
    @CurrentUser() actor: AuthenticatedUser,
    @Body(new ZodValidationPipe(updateNotificationPreferencesRequestSchema))
    body: UpdateNotificationPreferencesRequest,
  ): Promise<NotificationPreferencesResponse> {
    return this.service.updatePreferencesForUser(actor, body);
  }
}
