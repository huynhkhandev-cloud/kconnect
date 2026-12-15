import type { Db } from 'mongodb';

export async function up(db: Db): Promise<void> {
  await db
    .collection('notification_preferences')
    .createIndex({ user_id: 1 }, { name: 'uq_notification_preferences_user_id', unique: true });
}

export async function down(db: Db): Promise<void> {
  try {
    await db
      .collection('notification_preferences')
      .dropIndex('uq_notification_preferences_user_id');
  } catch {
    // ignore missing index
  }
}
