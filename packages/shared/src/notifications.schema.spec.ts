import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  listNotificationsQuerySchema,
  markNotificationsReadRequestSchema,
  updateNotificationPreferencesRequestSchema,
} from './notifications.schema';

describe('FR-NTF-001 notifications shared schemas', () => {
  const idA = '6571a1f2c3d4e5f607182930';

  it('parses list queries and read requests strictly', () => {
    expect(listNotificationsQuerySchema.parse({ is_read: 'false', limit: '20' })).toEqual({
      is_read: false,
      limit: 20,
    });
    expect(markNotificationsReadRequestSchema.parse({ all: true })).toEqual({ all: true });
    expect(markNotificationsReadRequestSchema.parse({ ids: [idA] })).toEqual({ ids: [idA] });
    expect(markNotificationsReadRequestSchema.safeParse({}).success).toBe(false);
    expect(markNotificationsReadRequestSchema.safeParse({ ids: [] }).success).toBe(false);
  });

  it('validates per-type per-channel notification preferences strictly (FR-NTF-004)', () => {
    expect(DEFAULT_NOTIFICATION_PREFERENCES.ticket_assigned.email).toBe(true);
    expect(
      updateNotificationPreferencesRequestSchema.safeParse({
        preferences: {
          new_message: { email: false, in_app: true },
        },
      }).success,
    ).toBe(true);
    expect(
      updateNotificationPreferencesRequestSchema.safeParse({
        preferences: {
          unknown_type: { email: false },
        },
      }).success,
    ).toBe(false);
  });
});
