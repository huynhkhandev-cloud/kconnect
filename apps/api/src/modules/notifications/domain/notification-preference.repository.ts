import type { NotificationPreferencesMap } from '@kconnect/shared';
import type { NotificationPreferenceEntity } from './notification-preference.entity';

export const NOTIFICATION_PREFERENCE_REPOSITORY = Symbol('NOTIFICATION_PREFERENCE_REPOSITORY');

export interface NotificationPreferenceRepository {
  findByUserId(userId: string): Promise<NotificationPreferenceEntity | null>;
  upsertForUser(
    userId: string,
    preferences: NotificationPreferencesMap,
  ): Promise<NotificationPreferenceEntity>;
}
