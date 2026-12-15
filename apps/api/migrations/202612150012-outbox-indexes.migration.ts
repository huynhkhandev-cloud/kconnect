import type { Db } from 'mongodb';

export async function up(db: Db): Promise<void> {
  const col = db.collection('domain_event_outbox');
  await col.createIndex({ event_id: 1 }, { name: 'uq_domain_event_outbox_event_id', unique: true });
  await col.createIndex(
    { status: 1, next_attempt_at: 1 },
    { name: 'idx_domain_event_outbox_pending_due' },
  );
  await col.createIndex(
    { published_at: 1 },
    { name: 'ttl_domain_event_outbox_published_14d', expireAfterSeconds: 14 * 86_400 },
  );
}

export async function down(db: Db): Promise<void> {
  const col = db.collection('domain_event_outbox');
  for (const name of [
    'uq_domain_event_outbox_event_id',
    'idx_domain_event_outbox_pending_due',
    'ttl_domain_event_outbox_published_14d',
  ]) {
    try {
      await col.dropIndex(name);
    } catch {
      // ignore missing index
    }
  }
}
