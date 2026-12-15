import type { NotificationResponse } from '@kconnect/shared';
import type { NotificationEntity } from '../domain/notification.entity';

export function presentNotification(entity: NotificationEntity): NotificationResponse {
  return {
    id: entity.id,
    user_id: entity.userId,
    type: entity.type,
    ticket_id: entity.ticketId,
    payload: entity.payload,
    is_read: entity.isRead,
    read_at: entity.readAt ? entity.readAt.toISOString() : null,
    created_at: entity.createdAt.toISOString(),
  };
}
