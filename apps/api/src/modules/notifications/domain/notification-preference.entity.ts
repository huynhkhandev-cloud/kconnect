import type { NotificationPreferencesMap } from '@kconnect/shared';

export interface NotificationPreferenceEntity {
  id: string;
  userId: string;
  preferences: NotificationPreferencesMap;
  createdAt: Date;
  updatedAt: Date;
}
