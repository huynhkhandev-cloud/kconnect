import type { Db } from 'mongodb';

export async function up(db: Db): Promise<void> {
  await db
    .collection('api_tokens')
    .createIndex({ token_hash: 1 }, { name: 'uq_api_tokens_token_hash', unique: true });

  await db
    .collection('webhook_endpoints')
    .createIndex({ is_active: 1, events: 1 }, { name: 'idx_webhook_endpoints_active_events' });

  const deliveries = db.collection('webhook_deliveries');
  await deliveries.createIndex(
    { endpoint_id: 1, created_at: -1 },
    { name: 'idx_webhook_deliveries_endpoint_created' },
  );
  await deliveries.createIndex(
    { status: 1, next_retry_at: 1 },
    { name: 'idx_webhook_deliveries_retry_due' },
  );
  await deliveries.createIndex(
    { created_at: 1 },
    { name: 'ttl_webhook_deliveries_30d', expireAfterSeconds: 30 * 86_400 },
  );
}

export async function down(db: Db): Promise<void> {
  for (const [col, name] of [
    ['api_tokens', 'uq_api_tokens_token_hash'],
    ['webhook_endpoints', 'idx_webhook_endpoints_active_events'],
    ['webhook_deliveries', 'idx_webhook_deliveries_endpoint_created'],
    ['webhook_deliveries', 'idx_webhook_deliveries_retry_due'],
    ['webhook_deliveries', 'ttl_webhook_deliveries_30d'],
  ] as const) {
    try {
      await db.collection(col).dropIndex(name);
    } catch {
      // ignore missing index
    }
  }
}
