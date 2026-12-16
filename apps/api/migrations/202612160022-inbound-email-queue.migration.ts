import type { Db } from 'mongodb';
export async function up(db: Db): Promise<void> {
  const rows = db.collection('inbound_email_queue');
  await rows.createIndex(
    { workspace_id: 1, message_key: 1 },
    { unique: true, name: 'uq_ws_parked_mail' },
  );
  await rows.createIndex({ expires_at: 1 }, { expireAfterSeconds: 0, name: 'ttl_parked_mail' });
  await rows.createIndex({ workspace_id: 1, expires_at: 1 }, { name: 'idx_ws_pending_mail' });
}
export async function down(db: Db): Promise<void> {
  const rows = db.collection('inbound_email_queue');
  if (await rows.indexExists('idx_ws_pending_mail')) await rows.dropIndex('idx_ws_pending_mail');
  // Keep the expiration and deduplication indexes for messages still in the queue.
}
