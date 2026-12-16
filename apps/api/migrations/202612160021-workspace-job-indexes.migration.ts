import type { Db } from 'mongodb';

export async function up(db: Db): Promise<void> {
  // Legacy email threading still looks up ticket codes without a workspace.
  await db
    .collection('tickets')
    .createIndex({ code: 1, deleted_at: 1 }, { name: 'idx_tickets_code_deleted_at' });
  await db
    .collection('notification_preferences')
    .createIndex(
      { workspace_id: 1, user_id: 1 },
      { unique: true, name: 'uq_ws_notification_preferences_user_id' },
    );
  await db
    .collection('business_hours')
    .createIndex(
      { workspace_id: 1, name: 1 },
      { unique: true, name: 'uq_ws_business_hours_name', collation: { locale: 'en', strength: 2 } },
    );
  await db
    .collection('app_settings')
    .createIndex({ workspace_id: 1, key: 1 }, { unique: true, name: 'uq_ws_app_settings_key' });
  await db
    .collection('domain_event_outbox')
    .createIndex(
      { workspace_id: 1, event_id: 1 },
      { unique: true, name: 'uq_ws_domain_event_outbox_event_id' },
    );
  for (const [name, index] of [
    ['notification_preferences', 'uq_notification_preferences_user_id'],
    ['business_hours', 'uq_business_hours_name'],
    ['app_settings', 'uq_app_settings_key'],
    ['domain_event_outbox', 'uq_domain_event_outbox_event_id'],
  ] as const) {
    const collection = db.collection(name);
    if (await collection.indexExists(index)) await collection.dropIndex(index);
  }
}

export async function down(_db: Db): Promise<void> {
  // Different workspaces can now share a key. Keep the scoped constraints on rollback.
}
