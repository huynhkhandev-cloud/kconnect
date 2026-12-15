import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type {
  ListNotificationsQuery,
  MarkNotificationsReadRequest,
  NotificationType,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import type { CursorNotificationsPage, NotificationEntity } from '../domain/notification.entity';
import {
  NOTIFICATION_REPOSITORY,
  type NotificationRepository,
} from '../domain/notification.repository';

@Injectable()
export class NotificationsService {
  constructor(
    @Inject(NOTIFICATION_REPOSITORY)
    private readonly repo: NotificationRepository,
    private readonly events: EventEmitter2,
  ) {}

  async createForUser(input: {
    userId: string;
    type: NotificationType;
    ticketId: string | null;
    payload: Record<string, unknown>;
  }): Promise<NotificationEntity> {
    const created = await this.repo.create(input);
    this.events.emit('notification.created', {
      userId: created.userId,
      notification: {
        id: created.id,
        user_id: created.userId,
        type: created.type,
        ticket_id: created.ticketId,
        payload: created.payload,
        is_read: created.isRead,
        read_at: created.readAt ? created.readAt.toISOString() : null,
        created_at: created.createdAt.toISOString(),
      },
    });
    return created;
  }

  async listForUser(
    actor: AuthenticatedUser,
    query: ListNotificationsQuery,
  ): Promise<CursorNotificationsPage> {
    return this.repo.listByUser({
      userId: actor.id,
      isRead: query.is_read,
      cursor: query.cursor,
      limit: query.limit,
    });
  }

  async markRead(
    actor: AuthenticatedUser,
    input: MarkNotificationsReadRequest,
  ): Promise<{ marked_count: number; unread_count: number }> {
    const markedCount = await this.repo.markRead(
      actor.id,
      { ids: input.ids, all: input.all },
      new Date(),
    );
    const unreadCount = await this.repo.countUnread(actor.id);
    return { marked_count: markedCount, unread_count: unreadCount };
  }

  async getUnreadCount(actor: AuthenticatedUser): Promise<{ unread_count: number }> {
    const unreadCount = await this.repo.countUnread(actor.id);
    return { unread_count: unreadCount };
  }
}
