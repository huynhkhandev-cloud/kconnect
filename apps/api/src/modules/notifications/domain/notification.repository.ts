import type { NotificationType } from '@kconnect/shared';
import type { CursorNotificationsPage, NotificationEntity } from './notification.entity';

export const NOTIFICATION_REPOSITORY = Symbol('NOTIFICATION_REPOSITORY');

export interface CreateNotificationInput {
  userId: string;
  type: NotificationType;
  ticketId: string | null;
  payload: Record<string, unknown>;
}

export interface ListNotificationsFilter {
  userId: string;
  isRead?: boolean;
  cursor?: string;
  limit: number;
}

export interface NotificationRepository {
  create(input: CreateNotificationInput): Promise<NotificationEntity>;
  listByUser(filter: ListNotificationsFilter): Promise<CursorNotificationsPage>;
  markRead(userId: string, options: { ids?: string[]; all?: boolean }, now: Date): Promise<number>;
  countUnread(userId: string): Promise<number>;
}
