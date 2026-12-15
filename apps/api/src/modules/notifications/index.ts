export { NotificationsModule } from './notifications.module';
export { NotificationsService } from './application/notifications.service';
export {
  EMAIL_DEBOUNCE_WINDOW_MS,
  EmailDebounceService,
} from './application/email-debounce.service';
export {
  NOTIFICATION_REPOSITORY,
  type NotificationRepository,
} from './domain/notification.repository';
export type { CursorNotificationsPage, NotificationEntity } from './domain/notification.entity';
export { presentNotification } from './presentation/notifications.presenter';
