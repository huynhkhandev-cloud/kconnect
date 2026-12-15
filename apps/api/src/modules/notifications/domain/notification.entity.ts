import type { NotificationType } from '@kconnect/shared';

export interface NotificationEntity {
  id: string;
  userId: string;
  type: NotificationType;
  ticketId: string | null;
  payload: Record<string, unknown>;
  isRead: boolean;
  readAt: Date | null;
  createdAt: Date;
}

export interface CursorNotificationsPage {
  items: NotificationEntity[];
  nextCursor: string | null;
  hasMore: boolean;
}
